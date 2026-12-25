import { useState, type PointerEvent } from "react";
import type { Track } from "../../engine/types.ts";
import { TINCTURES } from "../map/palette.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Shield, hms, useMatch, whole } from "../ui.tsx";

const STATS: [keyof Track, string, string][] = [
  ["renown", "Renown", "How far an empire has come: everything built, trained and forged, and a share of what it destroyed."],
  ["people", "People", "Everyone alive in the empire, workers and soldiers."],
  ["wealth", "Wealth", "Everything in the stores, counted in gold."],
  ["power", "Power", "Soldiers, walls and forged gear."],
  ["health", "Health", "Food, roofs, hospitals and winter decide it. Healthy people work and fight better."],
  ["happiness", "Happiness", "Fed, housed and safe people stay. Unhappy ones slow down, then leave."],
];
/** Seconds between two samples in an empire's track. */
const EVERY = 10, W = 340, H = 190, PAD = { l: 34, r: 40, t: 10, b: 22 };

/** One measure at a time for every empire, over the whole match or its last quarter hour. */
export function Graphs({ store, names, watch = -1 }: { store: MatchStore; names: string[]; watch?: number }) {
  useMatch(store);
  const [stat, setStat] = useState<keyof Track>("renown"), [late, setLate] = useState(false), [at, setAt] = useState(-1);
  const all = store.world.players.filter((p) => !store.playingSeat || p.id === store.seat), total = Math.max(...all.map((p) => p.track.renown.length));
  const from = late ? Math.max(0, total - 91) : 0, n = total - from, level = stat === "health" || stat === "happiness";
  const most = Math.max(1, ...all.flatMap((p) => p.track[stat].slice(from))), unit = 10 ** Math.floor(Math.log10(most)), top = level ? 100 : Math.ceil(most / (unit / 2)) * (unit / 2);
  const x = (i: number) => PAD.l + (n < 2 ? 0 : (i / (n - 1)) * (W - PAD.l - PAD.r)), y = (v: number) => H - PAD.b - (v / top) * (H - PAD.t - PAD.b), step = Math.max(1, Math.floor(n / 220));
  // Sixteen lines at once say nothing, so the watched empire and the leaders are drawn in full and the rest stay faint behind them.
  const now = (p: (typeof all)[number]) => p.track[stat].at(-1) ?? 0, ranked = [...all].sort((a, b) => Number(b.id === watch) - Number(a.id === watch) || Number(b.alive) - Number(a.alive) || now(b) - now(a)), loud = ranked.slice(0, 4), faint = ranked.slice(4);
  // End labels keep clear of each other.
  const ends = loud.map((p) => ({ p: p.id, v: p.track[stat].at(-1) ?? 0, y: y(p.track[stat].at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 15);
  const over = Math.max(0, (ends.at(-1)?.y ?? 0) - (H - PAD.b)); for (const e of ends) e.y -= over;
  const point = (e: PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(), k = (((e.clientX - b.left) / b.width) * W - PAD.l) / (W - PAD.l - PAD.r); setAt(k < -0.03 || k > 1.05 ? -1 : Math.round(Math.max(0, Math.min(1, k)) * (n - 1))); };
  const [, title, about] = STATS.find((s) => s[0] === stat)!;
  return (
    <section className="graphs" aria-label="Measures over time">
      <div className="chips" role="group" aria-label="Measure">{STATS.map(([k, l]) => <button key={k} aria-pressed={stat === k} onClick={() => setStat(k)}><Icon name={k} size={15} />{l}</button>)}</div>
      <p className="fine">{about}</p>
      {n < 2 ? <p className="empty">The first readings come in after a few seconds.</p> : <div className="plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} of each empire over time. The table below holds the current values.`} onPointerMove={point} onPointerLeave={() => setAt(-1)}>
          {[0, 0.5, 1].map((k) => <g key={k}><line x1={PAD.l} x2={W - PAD.r} y1={y(top * k)} y2={y(top * k)} className="rule" /><text x={PAD.l - 6} y={y(top * k) + 4} textAnchor="end">{whole(top * k)}</text></g>)}
          <text x={PAD.l} y={H - 5}>{hms((from + 1) * EVERY)}</text><text x={W - PAD.r} y={H - 5} textAnchor="end">{hms(total * EVERY)}</text>
          {[...faint, ...loud].map((p) => { const v = p.track[stat].slice(from), pts: string[] = []; for (let i = 0; i < v.length; i += step) pts.push(`${x(i).toFixed(1)} ${y(v[i]).toFixed(1)}`); pts.push(`${x(v.length - 1).toFixed(1)} ${y(v[v.length - 1]).toFixed(1)}`); return <path key={p.id} d={`M${pts.join("L")}`} className="series" style={{ stroke: TINCTURES[p.id].main }} />; })}
          {ends.map((e) => <g key={e.p}><circle cx={W - PAD.r + 8} cy={e.y} r="4" style={{ fill: TINCTURES[e.p].main }} /><text x={W - PAD.r + 15} y={e.y + 4}>{e.v >= 10000 ? `${Math.round(e.v / 1000)}k` : whole(e.v)}</text></g>)}
          {at >= 0 && <line x1={x(at)} x2={x(at)} y1={PAD.t} y2={H - PAD.b} className="hair" />}
          {at >= 0 && loud.map((p) => <circle key={p.id} cx={x(at)} cy={y(p.track[stat][from + at] ?? 0)} r="4" className="dot" style={{ fill: TINCTURES[p.id].main }} />)}
        </svg>
        {at >= 0 && <div className="tip" style={{ left: `${(x(at) / W) * 100}%` }} data-side={at > n / 2 ? "left" : "right"}><time>{hms((from + at + 1) * EVERY)}</time>{loud.map((p) => <span key={p.id}><i style={{ background: TINCTURES[p.id].main }} /><b>{whole(p.track[stat][from + at] ?? 0)}</b>{names[p.id]}</span>)}</div>}
      </div>}
      <div className="chips" role="group" aria-label="Period"><button aria-pressed={!late} onClick={() => setLate(false)}>Whole match</button><button aria-pressed={late} onClick={() => setLate(true)}>Last 15 minutes</button></div>
      <table><thead><tr><th>{title}</th><th>Now</th><th>5 minutes ago</th></tr></thead><tbody>{ranked.map((p) => { const v = p.track[stat]; return <tr key={p.id}><th scope="row"><Shield p={p.id} size={15} />{names[p.id]}</th><td>{whole(v.at(-1) ?? 0)}</td><td>{v.length > 30 ? whole(v[v.length - 31]) : "not yet"}</td></tr>; })}</tbody></table>
    </section>
  );
}
