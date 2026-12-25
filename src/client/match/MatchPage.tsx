import { useEffect, useRef, useState, type ReactNode } from "react";
import { clock, tell } from "../../engine/chronicle.ts";
import { TPS } from "../../engine/rules.ts";
import type { Scene } from "../map/renderer.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Parts, Shield, useMatch } from "../ui.tsx";
import { MapView, type MapHandle } from "./MapView.tsx";
import { Chronicle, Contestants, Moment, type Open } from "./Panels.tsx";
import { Reins } from "./Reins.tsx";
import { Timeline } from "./Timeline.tsx";

export function MatchPage({ store, initial = null, leave, invites = [] }: { store: MatchStore; initial?: Open; leave: () => void; invites?: string[] }) {
  useMatch(store);
  const map = useRef<MapHandle | null>(null), extra = useRef<Partial<Scene>>({});
  const point = useRef<((kind: "down" | "move" | "up" | "context", x: number, y: number, e: PointerEvent | MouseEvent) => boolean) | null>(null), pick = useRef<((x: number, y: number) => void) | null>(null);
  const [follow, setFollow] = useState(true), [eyes, setEyes] = useState(-1), [open, setOpen] = useState<Open>(initial), [tab, setTab] = useState<"story" | "seats">("story");
  useEffect(() => store.start(), [store]);
  const playing = store.playingSeat;
  // A player starts at home, holding the camera, and sees only what its own people see.
  useEffect(() => {
    if (!playing || !store.ready) return;
    setFollow(false);
    const h = store.head.w.starts[store.seat];
    const id = setTimeout(() => map.current?.look(h.x, h.y, Math.max(18, (map.current.renderer?.fit() ?? 10) * 2)), 60);
    return () => clearTimeout(id);
  }, [playing, store.ready]);
  const show = (o: Open) => {
    setOpen(o); setTab("story");
    const e = o?.event ? store.head.w.events[o.event - 1] : null;
    if (e) { if (Math.abs(store.t - e.tick) > 8 * TPS) store.seek(e.tick); setFollow(true); }
  };

  if (store.link === "missing") return <Notice title="No such match">The link may be mistyped, or the match was never started. <button className="link" onClick={leave}>Go to the arena</button></Notice>;
  if (!store.config || !store.ready) return <>
    <Notice title={store.config ? "Rebuilding the match" : "Riding to the field"}>{store.config ? `Replaying every decision so far: ${clock((store.head?.w.tick ?? 0) / TPS)} of ${clock(store.target / TPS)}.` : "Connecting."}</Notice>
    <div hidden><MapView store={store} handle={map} follow={false} onFree={() => {}} eyes={-1} mark={null} /></div>
  </>;

  const w = store.world, names = w.players.map((p) => p.name), limit = w.setup.timeLimit;
  const mark = open?.event ? store.head.w.events[open.event - 1] ?? null : null;
  const sight = playing ? store.seat : eyes;
  const near = mark && Math.abs(w.tick - mark.tick) < 25 * TPS ? mark : null;
  const news = [...w.events].reverse().find((e) => e.weight === 3 && store.mayKnow(e) && w.tick - e.tick < 6 * TPS && e.type !== "begin");
  return (
    <div className={`match${playing ? " playing" : ""}`}>
      <div className="field">
        <MapView store={store} handle={map} follow={follow} onFree={() => setFollow(false)} eyes={sight} mark={near} extra={extra} onPoint={(k, x, y, e) => (playing && store.live ? point.current?.(k, x, y, e) ?? false : false)} onPick={(x, y) => { if (playing && store.live) pick.current?.(x, y); }} />
        <div className="clockbox" aria-live="off"><b>{clock(w.tick / TPS)}</b><span>of {clock(limit)}</span></div>
        {!playing && eyes >= 0 && <p className="eyes"><Shield p={eyes} size={18} />Only what {names[eyes]} can see <button className="quiet" onClick={() => setEyes(-1)}><Icon name="close" size={14} />Show all</button></p>}
        {news && (eyes < 0 || playing) && <p className="cry" key={news.id}><Parts parts={tell(news)} names={names} /></p>}
        <div className="lens">
          <button className={`btn small${follow ? " on" : ""}`} aria-pressed={follow} onClick={() => setFollow(!follow)}><Icon name="target" size={16} />Follow the action</button>
          <button className="sq" aria-label="Zoom in" onClick={() => map.current?.zoom(1.4)}><Icon name="plus" /></button><button className="sq" aria-label="Zoom out" onClick={() => map.current?.zoom(1 / 1.4)}><Icon name="minus" /></button>
        </div>
        {playing && store.live && <Reins store={store} map={map} extra={extra} point={point} pick={pick} />}
        {invites.length > 0 && w.tick < 60 * TPS && <Invites links={invites} />}
        {store.link === "lost" && <p className="lost" role="status">Connection lost. Reconnecting.</p>}
        {store.desync && <p className="lost" role="alert">This view no longer matches the arena. Reload the page to rebuild it.</p>}
      </div>
      <Timeline store={store} open={show} />
      <nav className="tabs" aria-label="Panels"><button aria-pressed={tab === "story"} onClick={() => setTab("story")}>{open ? "Moment" : "Chronicle"}</button><button aria-pressed={tab === "seats"} onClick={() => setTab("seats")}>Contestants</button></nav>
      <div className={`left${tab === "seats" ? " show" : ""}`}><Contestants store={store} names={names} eyes={eyes} setEyes={setEyes} open={show} /></div>
      <div className={`right${tab === "story" ? " show" : ""}`}>{open ? <Moment store={store} names={names} open={open} setOpen={setOpen} eyes={eyes} setEyes={setEyes} /> : <Chronicle store={store} names={names} open={show} current={0} />}</div>
    </div>
  );
}

function Invites({ links }: { links: string[] }) {
  const [copied, setCopied] = useState(-1);
  return <div className="invites">{links.map((l, i) => <button key={l} className="btn small" onClick={() => { void navigator.clipboard.writeText(l).then(() => setCopied(i)); }}>{copied === i ? "Link copied" : links.length > 1 ? `Copy invite for friend ${i + 1}` : "Copy invite for your friend"}</button>)}</div>;
}

const Notice = ({ title, children }: { title: string; children: ReactNode }) => <div className="notice" role="status"><h1>{title}</h1><p>{children}</p></div>;
