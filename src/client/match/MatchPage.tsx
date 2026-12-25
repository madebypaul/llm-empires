import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TPS, calendar, dayPhase } from "../../engine/rules.ts";
import type { Quality, Scene } from "../map/renderer.ts";
import { setSettings, useSettings } from "../settings.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Parts, Shield, hms, hours, useMatch } from "../ui.tsx";
import { Counsel } from "./Counsel.tsx";
import { Seats } from "./Empire.tsx";
import { Graphs } from "./Graphs.tsx";
import { MapView, type MapHandle } from "./MapView.tsx";
import { Overview } from "./Overview.tsx";
import { Chronicle, Moment } from "./Panels.tsx";
import { Reins } from "./Reins.tsx";
import { Talk, isTalk } from "./Talk.tsx";
import { Timeline } from "./Timeline.tsx";
import type { Open } from "./words.tsx";

type Tab = "chronicle" | "talk" | "graphs" | "empires";
const hourName = (tick: number) => { const p = dayPhase(tick); return p < 0.05 ? "dawn" : p < 0.2 ? "morning" : p < 0.3 ? "midday" : p < 0.45 ? "afternoon" : p < 0.56 ? "dusk" : "night"; };

export function MatchPage({ store, initial = null, leave, invites = [] }: { store: MatchStore; initial?: Open; leave: () => void; invites?: string[] }) {
  useMatch(store);
  const map = useRef<MapHandle | null>(null), extra = useRef<Partial<Scene>>({}), room = useRef<HTMLDivElement>(null);
  const point = useRef<((kind: "down" | "move" | "up" | "context", x: number, y: number, e: PointerEvent | MouseEvent) => boolean) | null>(null), pick = useRef<((x: number, y: number) => void) | null>(null);
  const [follow, setFollow] = useState(true), [eyes, setEyes] = useState(-1), [open, setOpen] = useState<Open>(initial), [tab, setTab] = useState<Tab>("chronicle"), [sheet, setSheet] = useState(false), [all, setAll] = useState(false), [heard, setHeard] = useState(0);
  useEffect(() => store.start(), [store]);
  const playing = store.playingSeat;
  // A player starts at home, holding the camera, and sees only what its own people see.
  useEffect(() => {
    if (!playing || !store.ready) return;
    setFollow(false);
    const h = store.head.w.starts[store.seat];
    const id = setTimeout(() => map.current?.look(h.x, h.y, (map.current.renderer?.height ?? 800) / 24), 60);
    return () => clearTimeout(id);
  }, [playing, store.ready]);
  const show = (o: Open) => {
    setOpen(o); setSheet(true);
    const e = o?.event ? store.head.w.events[o.event - 1] : null;
    if (e) { if (Math.abs(store.t - e.tick) > 8 * TPS) store.seek(e.tick); setFollow(true); }
  };
  const turn = (t: Tab) => { setSheet(!(sheet && tab === t && !open)); setTab(t); setOpen(null); };

  const ready = !!store.config && store.ready, w = ready ? store.world : null;
  const words = useMemo(() => w?.events.filter(isTalk).length ?? 0, [w?.events.length, w]);
  useEffect(() => { if (tab === "talk" && !open) setHeard(words); }, [tab, open, words]);
  if (store.link === "missing") return <main className="notice"><h1>No such match</h1><p>The link may be mistyped, or the match was never started.</p><button className="pill" onClick={leave}>Go to the arena</button></main>;

  const names = w?.players.map((p) => p.name) ?? [], date = calendar(w?.tick ?? 0);
  const mark = open?.event ? store.head.w.events[open.event - 1] ?? null : null, sight = playing ? store.seat : eyes;
  const near = w && mark && Math.abs(w.tick - mark.tick) < 25 * TPS ? mark : null;
  const news = w && [...w.events].reverse().find((e) => e.weight === 3 && store.mayKnow(e) && w.tick - e.tick < 7 * TPS && e.type !== "begin");
  const chosen = open && !open.event ? open.player : -1;
  return (
    <main className={`match${playing ? " playing" : ""}${sheet ? " sheet" : ""}`} data-tab={open ? "moment" : tab}>
      <MapView store={store} handle={map} follow={follow} onFree={() => setFollow(false)} eyes={sight} mark={near} extra={extra} room={room} onPoint={(k, x, y, e) => (playing && store.live ? point.current?.(k, x, y, e) ?? false : false)} onPick={(x, y) => { if (playing && store.live) pick.current?.(x, y); }} />
      {!w ? <Notice title={store.config ? "Rebuilding the match" : "Riding to the field"}>{store.config ? `Replaying every decision so far: ${hms((store.head?.w.tick ?? 0) / TPS)} of ${hms(store.target / TPS)}.` : "Connecting."}</Notice> : <div className="hud">
        <button className="wordmark" onClick={leave} title="Back to the arena">LLM Empires</button>
        <div className="date"><b>{date.day} {date.name}, year {date.year}</b><span>{hourName(w.tick)}, {hms(w.tick / TPS)} of {hours(w.setup.timeLimit / 60)}</span></div>
        <Tools map={map} follow={follow} setFollow={setFollow} playing={playing} />
        <Seats store={store} names={names} chosen={chosen} open={(p) => (chosen === p ? setOpen(null) : show({ event: 0, decision: store.log.findLast((d) => d.player === p && d.tick <= w.tick && !!d.intent)?.id ?? 0, player: p }))} />
        <Overview store={store} map={map} eyes={sight} onFree={() => setFollow(false)} />
        <div className="centre" ref={room}>
          {!playing && eyes >= 0 && <p className="note"><Shield p={eyes} size={17} />Only what {names[eyes]} can see <button className="quiet" onClick={() => setEyes(-1)}><Icon name="close" size={14} />Show all</button></p>}
          {store.link === "lost" && <p className="note bad" role="status">Connection lost. Reconnecting.</p>}
          {store.desync && <p className="note bad" role="alert">This view no longer matches the arena. Reload the page to rebuild it.</p>}
          {invites.length > 0 && w.tick < 120 * TPS && <Invites links={invites} />}
          {news && (eyes < 0 || playing) && <p className="cry" key={news.id}><Parts parts={store.tell(news)} names={names} /></p>}
          <span className="gap" />
          {playing && store.live ? <Reins store={store} map={map} extra={extra} point={point} pick={pick} /> : <Counsel store={store} names={names} />}
        </div>
        <section className="panel">
          <nav className="tabs" aria-label="Panels">{([["empires", "Empires"], ["chronicle", "Chronicle"], ["talk", "Talk"], ["graphs", "Graphs"]] as const).map(([k, label]) => <button key={k} className={`tab-${k}`} aria-pressed={!open && tab === k} onClick={() => turn(k)}>{label}{k === "talk" && words > heard && <i className="fresh" aria-label="new" />}</button>)}</nav>
          <div className="body">{open ? <Moment store={store} names={names} open={open} setOpen={setOpen} eyes={eyes} setEyes={setEyes} /> : tab === "talk" ? <Talk store={store} names={names} open={show} /> : tab === "graphs" ? <Graphs store={store} names={names} /> : <Chronicle store={store} names={names} open={show} all={all} setAll={setAll} />}</div>
        </section>
        <Timeline store={store} open={show} />
      </div>}
    </main>
  );
}

const QUALITY: [Quality, string, string][] = [["auto", "Auto", "Follows your screen, and draws fewer pixels if the computer struggles."], ["hd", "1080p", "Lighter work for older computers and laptops on battery."], ["uhd", "4K", "Every pixel of a large screen. Wants a strong graphics card."]];

function Tools({ map, follow, setFollow, playing }: { map: { current: MapHandle | null }; follow: boolean; setFollow: (v: boolean) => void; playing: boolean }) {
  const [open, setOpen] = useState(false), v = useSettings(), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener("pointerdown", away); addEventListener("keydown", away);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", away); };
  }, [open]);
  return (
    <div className="tools" ref={box}>
      {!playing && <button className="btn small" aria-pressed={follow} onClick={() => setFollow(!follow)}><Icon name="target" size={16} />Follow the action</button>}
      <button className="icon-btn" aria-label="Zoom in" onClick={() => map.current?.zoom(1.4)}><Icon name="plus" /></button><button className="icon-btn" aria-label="Zoom out" onClick={() => map.current?.zoom(1 / 1.4)}><Icon name="minus" /></button>
      <button className="icon-btn" aria-label="Face north" title="Face north. Right-drag, or Q and E, turn the view." onClick={() => map.current?.turn()}><Icon name="north" /></button>
      <button className="icon-btn" aria-label="Picture" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="tune" /></button>
      {open && <div className="pop"><h3>Picture</h3>
        <div role="radiogroup" aria-label="Picture quality">{QUALITY.map(([k, label, line]) => <button key={k} role="radio" aria-checked={v.quality === k} onClick={() => setSettings({ quality: k })}><b>{label}</b><small>{line}</small></button>)}</div>
        <label className="check"><input type="checkbox" checked={v.names} onChange={(e) => setSettings({ names: e.target.checked })} />Names on the map</label></div>}
    </div>
  );
}

function Invites({ links }: { links: string[] }) {
  const [copied, setCopied] = useState(-1);
  return <div className="acts">{links.map((l, i) => <button key={l} className="btn small" onClick={() => { void navigator.clipboard.writeText(l).then(() => setCopied(i)); }}>{copied === i ? "Link copied" : links.length > 1 ? `Copy invite for friend ${i + 1}` : "Copy invite for your friend"}</button>)}</div>;
}

const Notice = ({ title, children }: { title: string; children: ReactNode }) => <div className="notice" role="status"><h1>{title}</h1><p>{children}</p></div>;
