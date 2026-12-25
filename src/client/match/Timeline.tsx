import { useEffect, useMemo, useRef } from "react";
import { TPS } from "../../engine/rules.ts";
import { plain } from "../../engine/chronicle.ts";
import { TINCTURES } from "../map/palette.ts";
import type { MatchStore } from "../store.ts";
import { Icon, useMatch } from "../ui.tsx";
import { at, type Open } from "./words.tsx";

const MARKED = new Set(["ambush_sprung", "chains_sprung", "charge", "battle_end", "razed", "landed", "fallen", "victory", "raid", "founded", "pact", "pact_broken", "theft", "sabotage", "crossing"]);
const TALL = new Set(["ambush_sprung", "chains_sprung", "pact_broken", "fallen", "victory"]);

/** The whole match as one strip: renown lines behind, moments on top, drag anywhere to go back. */
export function Timeline({ store, open }: { store: MatchStore; open: (o: Open) => void }) {
  useMatch(store);
  const cv = useRef<HTMLCanvasElement>(null), strip = useRef<HTMLDivElement>(null);
  const head = store.head.w, total = head.over ? head.tick : head.setup.timeLimit * TPS;
  const x = (t: number) => `${(t / total) * 100}%`;
  const marks = useMemo(() => head.events.filter((e) => MARKED.has(e.type) && store.mayKnow(e)), [head.events.length, store.playingSeat]);
  const sample = Math.floor(head.tick / (10 * TPS));

  useEffect(() => {
    const c = cv.current!, box = strip.current!;
    const draw = () => {
      const w = box.clientWidth, h = box.clientHeight, k = Math.min(2, devicePixelRatio || 1);
      c.width = w * k; c.height = h * k;
      const g = c.getContext("2d")!;
      g.scale(k, k);
      const max = Math.max(1, ...head.players.flatMap((p) => p.track.renown));
      for (const p of head.players) {
        g.strokeStyle = TINCTURES[p.id].main; g.lineWidth = 1.5; g.lineJoin = "round"; g.beginPath();
        p.track.renown.forEach((v, i) => { const X = (((i + 1) * 10 * TPS) / total) * w, Y = h - 4 - (v / max) * (h - 10); if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
        g.stroke();
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(box);
    return () => ro.disconnect();
  }, [sample, total, head]);

  const seek = (e: { clientX: number }) => { const b = strip.current!.getBoundingClientRect(); store.seek(((e.clientX - b.left) / b.width) * total); };
  return (
    <section className="timeline" aria-label="Timeline">
      <button className="icon-btn" onClick={() => store.toggle()} aria-label={store.playing ? "Pause" : "Play"}><Icon name={store.playing ? "pause" : "play"} /></button>
      <div className="speeds" role="group" aria-label="Speed">{[1, 3, 10].map((r) => <button key={r} aria-pressed={store.rate === r} disabled={store.live && !store.feed.setRate && r > 1} onClick={() => store.setRate(r)}>{r}×</button>)}</div>
      <div className="strip" ref={strip} role="slider" tabIndex={0} aria-label="Position in the match" aria-valuemin={0} aria-valuemax={Math.round(total / TPS)} aria-valuenow={Math.round(store.t / TPS)} aria-valuetext={at(store.t)}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seek(e); }} onPointerMove={(e) => { if (e.buttons) seek(e); }}
        onKeyDown={(e) => { const d = { ArrowLeft: -10, ArrowRight: 10, PageDown: -120, PageUp: 120 }[e.key]; if (d) { e.preventDefault(); store.seek(store.t + d * TPS); } }}>
        <canvas ref={cv} />
        {marks.map((e) => <button key={e.id} tabIndex={-1} className={TALL.has(e.type) ? "mark tall" : "mark"} style={{ left: x(e.tick), background: TINCTURES[e.owner]?.main ?? "#fff8ea" }} title={`${at(e.tick)} ${plain(store.tell(e), head.players)}`} onPointerDown={(ev) => ev.stopPropagation()} onClick={() => { store.seek(e.tick); open({ event: e.id, decision: e.decs[0] ?? 0, player: e.owner }); }} />)}
        {!head.over && <i className="edge" style={{ left: x(head.tick) }} />}
        <i className="playhead" style={{ left: x(store.t) }} />
      </div>
      {head.over && store.over ? <span className="state">Final</span> : store.live ? <span className="state live">Live</span> : <button className="btn small" onClick={() => store.goLive()}>Back to live</button>}
    </section>
  );
}
