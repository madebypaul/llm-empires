import { useEffect, useState } from "react";
import { nextRing } from "../../engine/blight.ts";
import { TPS } from "../../engine/rules.ts";
import type { World } from "../../engine/types.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Shield, hms, tint, useMatch } from "../ui.tsx";

/** What the land is doing, in a few words and a countdown. */
export function blightLine(w: World): { text: string; time: string; hot: boolean } | null {
  const at = (t: number) => hms(Math.max(0, t - w.tick) / TPS), next = nextRing(w.blight, w.tick);
  if (next && w.tick >= next.from) return { text: "Blight closing in", time: at(next.to), hot: true };
  if (next) return { text: "Blight moves in", time: at(next.from), hot: next.from - w.tick < 60 * TPS };
  const later = w.blight.find((s) => s.told > w.tick);
  return later ? { text: "Blight moves in", time: at(later.from), hot: false } : null;
}

/** The two things everybody asks: how many are left, and how long the ground holds. */
export function Status({ store }: { store: MatchStore }) {
  useMatch(store);
  const w = store.world, left = w.players.filter((p) => p.alive).length, b = w.over ? null : blightLine(w);
  return (
    <div className="status" role="status" aria-label="State of the battle">
      <b>{w.over ? "Battle over" : `${left} of ${w.players.length} left`}</b>
      {b && w.tick > 0 && <span className={b.hot ? "hot" : ""}><Icon name="blight" size={16} />{b.text} <time>{b.time}</time></span>}
    </div>
  );
}

/** Before the first tick: who is coming, and how long there is to join them. */
export function Waiting({ store, enter }: { store: MatchStore; enter: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  useMatch(store);
  const guests = store.world.players.filter((p) => p.guest !== "").length;
  return (
    <div className="card waiting">
      <h2>Battle starts in <time>{hms(Math.max(0, store.startsAt - now) / 1000)}</time></h2>
      <p>{guests ? `${guests === 1 ? "One AI has" : `${guests} AIs have`} entered. House bots take the seats that are left.` : "Nobody has entered an AI yet. House bots take the seats that are left."}</p>
      {store.config?.open && <button className="btn gold" onClick={enter}>Enter your AI</button>}
    </div>
  );
}

/** The end: one name, and the way to ask how. */
export function Won({ store, names, ask, leave }: { store: MatchStore; names: string[]; ask: (p: number) => void; leave: () => void }) {
  useMatch(store);
  const w = store.world; if (!w.over || !store.over) return null;
  const p = w.over.winner;
  return (
    <div className="card won" style={tint(p)}>
      <Shield p={p} size={46} />
      <h2>{names[p]} wins</h2>
      <p>{w.over.reason === "conquest" ? "The last empire standing" : "The strongest when time ran out"}, after {hms(w.tick / TPS)}.</p>
      <p className="acts"><button className="btn gold" onClick={() => ask(p)}>Ask how it won</button><button className="btn" onClick={leave}>Next battle</button></p>
    </div>
  );
}
