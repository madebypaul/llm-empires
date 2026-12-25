import { useEffect, useMemo, useRef, useState } from "react";
import { depth, ringAt, safeRing } from "../../engine/blight.ts";
import { TPS, isMilitary } from "../../engine/rules.ts";
import type { World } from "../../engine/types.ts";
import { impression } from "../../engine/vitals.ts";
import { seat as townOf } from "../map/renderer.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Level, Shield, tint, useMatch } from "../ui.tsx";
import { cap, maker, stop } from "./words.tsx";

/** How a town stands with the blight: already in it, or outside the ring that comes next. */
function danger(w: World, p: number): "" | "soon" | "now" {
  const t = townOf(w, p); if (!t || w.tick < (w.blight[0]?.told ?? 1e9)) return "";
  if (w.tick >= w.blight[0].from && depth(ringAt(w.blight, w.tick), t.x, t.y) < 0) return "now";
  return depth(safeRing(w), t.x, t.y) < 0 ? "soon" : "";
}

/** Every empire in one short list, strongest first. Press one to fly to its town and stay with it. */
export function Ranks({ store, names, chosen, own, choose, details }: { store: MatchStore; names: string[]; chosen: number; own: number; choose: (p: number) => void; details: (p: number) => void }) {
  useMatch(store);
  const w = store.world, living = w.players.filter((p) => p.alive).length, [fallen, setFallen] = useState(false);
  // The order is looked at anew every quarter minute, so that rows do not jump under the pointer.
  const order = useMemo(() => w.players.map((p) => p.id).sort((a, b) => Number(b === own) - Number(a === own) || Number(w.players[b].alive) - Number(w.players[a].alive) || (w.players[a].alive ? store.view.renown(b) - store.view.renown(a) : w.players[a].place - w.players[b].place) || a - b), [Math.floor(w.tick / (15 * TPS)), living, own, store]);
  const count = new Map<number, [number, number]>();
  for (const u of w.units) { const c = count.get(u.owner) ?? [0, 0]; c[0]++; if (isMilitary(u.type)) c[1]++; count.set(u.owner, c); }
  const row = (p: number) => {
    const pl = w.players[p], secret = store.playingSeat && p !== store.seat, [people, army] = count.get(p) ?? [0, 0], risk = pl.alive ? danger(w, p) : "", by = pl.guest || (p === own ? "You" : store.config!.seats[p]?.kind === "model" ? maker(store, p) : "");
    return (
      <li key={p} className={pl.alive ? "" : "out"} style={tint(p)}>
        <button className="rank" aria-pressed={chosen === p} disabled={secret} onClick={() => choose(p)} title={pl.alive ? `Fly to ${names[p]}` : `${names[p]} fell`}>
          <Shield p={p} size={17} /><b>{names[p]}</b>{by && <small>{by}</small>}
          {risk && <span className={`risk ${risk}`} title={risk === "now" ? "Its town stands on dying land" : "Its town lies outside the next ring"}><Icon name="blight" size={14} /></span>}
          {!pl.alive ? <span className="num">{pl.place ? `#${pl.place}` : ""}</span> : !secret && <span className="num" title={`${people} people, ${army} of them soldiers`}>{people}</span>}
        </button>
        {chosen === p && !secret && <Card store={store} p={p} army={army} details={details} />}
        {secret && w.players[store.seat].met[p] > 0 && <small className="seems">Seems {impression(w.players[store.seat], pl)}</small>}
      </li>
    );
  };
  const up = order.filter((p) => w.players[p].alive), down = order.filter((p) => !w.players[p].alive);
  return (
    <section className="ranks" aria-label="Empires">
      <ol>{up.map(row)}</ol>
      {down.length > 0 && <><button className="quiet more-down" aria-expanded={fallen} onClick={() => setFallen(!fallen)}>{down.length} fallen</button>{fallen && <ol>{down.map(row)}</ol>}</>}
    </section>
  );
}

/** The little one needs to know about an empire at a glance, and the way to the rest. */
function Card({ store, p, army, details }: { store: MatchStore; p: number; army: number; details: (p: number) => void }) {
  const w = store.world, pl = w.players[p], latest = store.log.findLast((d) => d.player === p && d.tick <= w.tick && !!d.intent), kind = store.config!.seats[p]?.kind, card = useRef<HTMLDivElement>(null);
  // In braces: newer browsers return a promise here, which React would take for a clean-up and call.
  useEffect(() => { void card.current?.scrollIntoView({ block: "nearest" }); }, []);
  return (
    <div className="rank-card" ref={card}>
      <p className="fine">{pl.guest ? `Played by ${pl.guest}` : kind === "bot" ? "House bot" : maker(store, p)}. {army === 0 ? "No soldiers" : army === 1 ? "One soldier" : `${army} soldiers`}.</p>
      {pl.alive && <div className="pair"><Level stat="health" value={pl.vitals.health} /><Level stat="happiness" value={pl.vitals.happiness} /></div>}
      {latest?.intent && <p>{stop(cap(latest.intent))}</p>}
      <button className="btn small" onClick={() => details(p)}>Ask why</button>
    </div>
  );
}
