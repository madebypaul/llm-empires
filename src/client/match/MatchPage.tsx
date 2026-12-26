import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { TPS } from "../../engine/rules.ts";
import { go } from "../arena.ts";
import { seat as townOf, type Quality, type Scene } from "../map/renderer.ts";
import { setSettings, useSettings } from "../settings.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Parts, Shield, hms, useMatch } from "../ui.tsx";
import { Counsel } from "./Counsel.tsx";
import { Graphs } from "./Graphs.tsx";
import { MapView, type Down, type MapHandle } from "./MapView.tsx";
import { Overview } from "./Overview.tsx";
import { Chronicle, Moment } from "./Panels.tsx";
import { Person, tagOf } from "./Person.tsx";
import { Ranks } from "./Ranks.tsx";
import { Reins } from "./Reins.tsx";
import { Status, Waiting, Won } from "./Status.tsx";
import { Talk, isTalk } from "./Talk.tsx";
import { Timeline } from "./Timeline.tsx";
import type { Open } from "./words.tsx";

type Tab = "story" | "letters" | "charts" | "empires";
const TABS: [Tab, string, string][] = [["empires", "Empires", "people"], ["story", "Story", "book"], ["letters", "Letters", "talk"], ["charts", "Charts", "chart"]];
/** Tiles from top to bottom in the view from straight above a town. */
const TOWN = 32;

/**
 * The battle on screen. It opens with the map, a list of the empires and the way home; everything
 * else stays out of sight until somebody asks for it.
 */
export function MatchPage({ store, initial = null, leave, invites = [], mine = -1 }: { store: MatchStore; initial?: Open; leave: () => void; invites?: string[]; mine?: number }) {
  useMatch(store);
  const map = useRef<MapHandle | null>(null), extra = useRef<Partial<Scene>>({}), room = useRef<HTMLDivElement>(null);
  const point = useRef<((kind: "down" | "move" | "up" | "context", x: number, y: number, e: PointerEvent | MouseEvent) => boolean) | null>(null), pick = useRef<((x: number, y: number) => void) | null>(null);
  const [follow, setFollow] = useState(mine < 0), [eyes, setEyes] = useState(-1), [open, setOpen] = useState<Open>(initial), [tab, setTab] = useState<Tab | null>(null), [watch, setWatch] = useState(mine), [all, setAll] = useState(false), [heard, setHeard] = useState(0), [down, setDown] = useState<Down>(null), [asked, setAsked] = useState<{ p: number; n: number } | null>(null);
  useEffect(() => store.start(), [store]);
  const playing = store.playingSeat, ready = !!store.config && store.ready, w = ready ? store.world : null;

  /** From above, over a town: the watched empire's, else your own, else whichever is nearest. */
  const home = (p = playing ? store.seat : watch >= 0 ? watch : store.mine[0] ?? -1) => {
    const m = map.current, now = store.world; if (!m || !now) return;
    let at = p >= 0 ? townOf(now, p) : null;
    if (!at) for (const q of now.players) { const t = q.alive && townOf(now, q.id); if (t && (!at || Math.hypot(t.x - m.cam.x, t.y - m.cam.y) < Math.hypot(at.x - m.cam.x, at.y - m.cam.y))) at = t; }
    setFollow(false); if (at) m.bird(at.x, at.y, TOWN);
  };
  const whole = () => { setFollow(false); map.current?.bird(0, 0); };
  /** Down among the people, near the middle of the view, or back up. */
  const walk = () => { if (down !== null) map.current?.rise(); else { setFollow(false); map.current?.walk(); } };
  const choose = (p: number) => { if (tab === "empires") setTab(null); if (p === watch) { setWatch(-1); return; } setWatch(p); home(p); };
  const act = useRef({ home, whole, walk }); act.current = { home, whole, walk };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const k = e.key.toLowerCase();
      if (k === "h") act.current.home(); else if (k === "f") setFollow((v) => !v); else if (k === "m") act.current.whole(); else if (k === "v") act.current.walk(); else if (k === "escape") { setOpen(null); setTab(null); } else return;
      e.preventDefault();
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  // Whoever has a town of their own starts above it.
  useEffect(() => {
    if (!ready || (!playing && mine < 0)) return;
    const id = setTimeout(() => act.current.home(), 60);
    return () => clearTimeout(id);
  }, [playing, ready, mine]);

  const show = (o: Open) => {
    setOpen(o);
    const e = o?.event ? store.head.w.events[o.event - 1] : null;
    if (e) { if (Math.abs(store.t - e.tick) > 8 * TPS) store.seek(e.tick); setFollow(true); }
  };
  const details = (p: number) => { if (w) show({ event: 0, decision: store.log.findLast((d) => d.player === p && d.tick <= w.tick && !!d.intent)?.id ?? 0, player: p }); };
  const turn = (t: Tab) => { setTab(tab === t && !open ? null : t); setOpen(null); };
  const words = useMemo(() => w?.events.filter(isTalk).length ?? 0, [w?.events.length, w]);
  useEffect(() => { if (tab === "letters" && !open) setHeard(words); }, [tab, open, words]);
  if (store.link === "missing") return <main className="notice"><h1>No such battle</h1><p>The link may be mistyped, or the battle is long over.</p><button className="pill" onClick={leave}>Go to the front page</button></main>;

  const names = w?.players.map((p) => p.name) ?? [], mark = open?.event ? store.head.w.events[open.event - 1] ?? null : null, sight = playing ? store.seat : eyes;
  const near = w && mark && Math.abs(w.tick - mark.tick) < 25 * TPS ? mark : null;
  const news = w && [...w.events].reverse().find((e) => e.weight === 3 && store.mayKnow(e) && w.tick - e.tick < 7 * TPS && e.type !== "begin" && e.type !== "victory");
  const waiting = store.startsAt > 0 && w?.tick === 0, panel = open ? "moment" : tab;
  /** A press on or near a town chooses its empire. */
  const press = (x: number, y: number) => {
    if (playing) { if (store.live) pick.current?.(x, y); return; }
    const m = map.current; if (!m || !w) return;
    let best = -1, bd = Math.max(5, 46 / m.cam.z);
    for (const p of w.players) { const t = p.alive && townOf(w, p.id); if (!t) continue; const d = Math.hypot(t.x - x, t.y - y); if (d < bd) { bd = d; best = p.id; } }
    if (best >= 0 && best !== watch) setWatch(best);
  };
  return (
    <main className={`match${playing ? " playing" : ""}${panel ? " with-panel" : ""}${down !== null ? " on-foot" : ""}`} data-panel={panel ?? ""}>
      <MapView store={store} handle={map} follow={follow} focus={watch} onFree={() => setFollow(false)} eyes={sight} mark={near} extra={extra} room={room} onPoint={(k, x, y, e) => (playing && store.live ? point.current?.(k, x, y, e) ?? false : false)} onPick={press} onDown={setDown} tag={(id) => tagOf(store, names, id, sight)} meet={!playing} />
      {!w ? <Notice title={store.config ? "Catching up" : "Riding to the field"}>{store.config ? `Playing through what has happened so far: ${hms((store.head?.w.tick ?? 0) / TPS)} of ${hms(store.target / TPS)}.` : "Connecting."}</Notice> : <div className="hud">
        <button className="wordmark" onClick={leave} title="Back to the front page">LLM Empires</button>
        <Status store={store} />
        <nav className="tabs" aria-label="More about this battle">{TABS.map(([k, label, icon]) => <button key={k} className={`btn tab-${k}`} aria-pressed={!open && tab === k} onClick={() => turn(k)}><Icon name={icon} size={16} /><span>{label}</span>{k === "letters" && words > heard && tab !== k && <i className="fresh" aria-label="new" />}</button>)}<Picture map={map} /></nav>
        <Ranks store={store} names={names} chosen={watch} own={playing ? store.seat : mine} choose={choose} details={details} />
        <div className="room" ref={room} aria-hidden="true" />
        <div className="centre">
          {!playing && eyes >= 0 && <p className="note"><Shield p={eyes} size={17} />Only what {names[eyes]} can see <button className="quiet" onClick={() => setEyes(-1)}><Icon name="close" size={14} />Show all</button></p>}
          <NoCard map={map} />
          {store.link === "lost" && <p className="note bad" role="status">Connection lost. Reconnecting.</p>}
          {store.desync && <p className="note bad" role="alert">This view no longer matches the arena. Reload the page to rebuild it.</p>}
          {invites.length > 0 && w.tick < 120 * TPS && <Invites links={invites} />}
          {waiting ? <Waiting store={store} enter={() => go("/enter")} /> : news && down === null && (eyes < 0 || playing) && <p className="cry" key={news.id}><Parts parts={store.tell(news)} names={names} /></p>}
          <span className="gap" />
          <Won store={store} names={names} ask={details} leave={leave} />
          {down === 0 && <p className="note hint"><span className="by-mouse">Look around with the mouse or A and D. W walks. Click somebody to stop beside them.</span><span className="by-hand">Drag to look around. Tap somebody to stop beside them.</span></p>}
          <div className="beside">
            {!!down && <Person store={store} names={names} id={down} sight={sight} map={map} ask={playing ? null : (p) => setAsked((a) => ({ p, n: (a?.n ?? 0) + 1 }))} />}
            {playing && store.live ? down === null && <Reins store={store} map={map} extra={extra} point={point} pick={pick} /> : <Counsel store={store} names={names} asked={asked} />}
          </div>
          <div className="dock" role="toolbar" aria-label="Move around the map">
            <button aria-pressed={down !== null} onClick={walk} title={down === null ? "Walk among the people" : "Back up to the map"}><Icon name={down === null ? "walk" : "up"} />{down === null ? "Walk" : "Back up"}<kbd>{down === null ? "V" : "Esc"}</kbd></button>
            <button onClick={() => home()} title="See your village from above"><Icon name="home" />Home<kbd>H</kbd></button>
            {!playing && down === null && <button aria-pressed={follow} onClick={() => setFollow(!follow)} title="The camera goes where things happen"><Icon name="target" />Follow<kbd>F</kbd></button>}
            {down === null && <button onClick={whole} title="See the whole map"><Icon name="whole" />Map<kbd>M</kbd></button>}
            {down !== null && <button className="tread" aria-label="Hold to walk forward" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); map.current?.hold("w", true); }} onPointerUp={() => map.current?.hold("w", false)} onPointerCancel={() => map.current?.hold("w", false)} onContextMenu={(e) => e.preventDefault()}><Icon name="walk" />Hold to walk</button>}
            <button className="round" aria-label={down === null ? "Zoom out" : "Farther away"} onClick={() => map.current?.zoom(1 / 1.5)}><Icon name="minus" /></button><button className="round" aria-label={down === null ? "Zoom in" : "Closer"} onClick={() => map.current?.zoom(1.5)}><Icon name="plus" /></button>
          </div>
        </div>
        {panel && panel !== "empires" && <section className="panel">
          <header><h2>{open ? (open.event ? "What happened" : "Empire") : TABS.find(([k]) => k === tab)![1]}</h2><button className="icon-btn" aria-label="Close" onClick={() => { setOpen(null); if (!open) setTab(null); }}><Icon name="close" /></button></header>
          <div className="body">{open ? <Moment store={store} names={names} open={open} setOpen={setOpen} eyes={eyes} setEyes={setEyes} /> : tab === "letters" ? <Talk store={store} names={names} open={show} /> : tab === "charts" ? <Graphs store={store} names={names} watch={watch} /> : <Chronicle store={store} names={names} open={show} all={all} setAll={setAll} only={watch} />}</div>
        </section>}
        <Timeline store={store} open={show} />
        <Overview store={store} map={map} eyes={sight} focus={watch} onFree={() => setFollow(false)} />
      </div>}
    </main>
  );
}

const QUALITY: [Quality, string, string][] = [["auto", "Auto", "Follows your screen, and draws less when the computer struggles."], ["low", "Smooth", "The least lag. A simpler picture for older computers and laptops."], ["hd", "1080p", "Full detail, but never more than 1080 lines."], ["uhd", "4K", "Every pixel of a large screen. Wants a strong graphics card."]];

/** Said once: without a graphics card everything is slow, and one switch in the browser mends it. */
const TOLD = "llm-empires:no-card";
function NoCard({ map }: { map: RefObject<MapHandle | null> }) {
  const [told, setTold] = useState(() => { try { return !!localStorage.getItem(TOLD); } catch { return false; } });
  if (told || !map.current?.renderer?.bare) return null;
  return <p className="note" role="status">Your browser is not using your graphics card, so this will lag. Turn on hardware acceleration in the browser's settings and restart it. <button className="quiet" onClick={() => { setTold(true); try { localStorage.setItem(TOLD, "1"); } catch { /* then it is said again */ } }}><Icon name="close" size={14} />Got it</button></p>;
}

function Picture({ map }: { map: RefObject<MapHandle | null> }) {
  const [open, setOpen] = useState(false), v = useSettings(), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener("pointerdown", away); addEventListener("keydown", away);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", away); };
  }, [open]);
  return (
    <div className="picture" ref={box}>
      <button className="icon-btn" aria-label="Picture and keys" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="tune" /></button>
      {open && <div className="pop"><h3>Picture</h3>
        <div role="radiogroup" aria-label="Picture quality">{QUALITY.map(([k, label, line]) => <button key={k} role="radio" aria-checked={v.quality === k} onClick={() => setSettings({ quality: k })}><b>{label}</b><small>{line}</small></button>)}</div>
        {map.current?.renderer?.card && <p className="card-name">{map.current.renderer.bare ? "Your browser is not using a graphics card. Turn on hardware acceleration in its settings." : `Drawn by ${map.current.renderer.card}`}</p>}
        <label className="check"><input type="checkbox" checked={v.names} onChange={(e) => setSettings({ names: e.target.checked })} />Names on the map</label>
        <h3>On the map</h3>
        <dl className="keys"><div><dt>Drag, or W and S</dt><dd>move</dd></div><div><dt>Wheel, or + and −</dt><dd>zoom</dd></div><div><dt>Right-drag, or A and D</dt><dd>turn</dd></div><div><dt>Q and E</dt><dd>slide sideways</dd></div><div><dt>H</dt><dd>home, from above</dd></div><div><dt>F</dt><dd>follow the action</dd></div><div><dt>M</dt><dd>whole map</dd></div></dl>
        <h3>On foot</h3>
        <dl className="keys"><div><dt>V, or click a person</dt><dd>go down</dd></div><div><dt>Mouse, or A and D</dt><dd>look around</dd></div><div><dt>W and S, Shift</dt><dd>walk, run</dd></div><div><dt>Q and E</dt><dd>step sideways</dd></div><div><dt>Space and C</dt><dd>higher, lower</dd></div><div><dt>Wheel</dt><dd>closer, farther</dd></div><div><dt>Esc</dt><dd>back up</dd></div></dl></div>}
    </div>
  );
}

function Invites({ links }: { links: string[] }) {
  const [copied, setCopied] = useState(-1);
  return <div className="acts">{links.map((l, i) => <button key={l} className="btn small" onClick={() => { void navigator.clipboard.writeText(l).then(() => setCopied(i)); }}>{copied === i ? "Link copied" : links.length > 1 ? `Copy invite for friend ${i + 1}` : "Copy invite for your friend"}</button>)}</div>;
}

const Notice = ({ title, children }: { title: string; children: ReactNode }) => <div className="notice" role="status"><h1>{title}</h1><p>{children}</p></div>;
