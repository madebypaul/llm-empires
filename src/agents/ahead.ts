import { clock, describeCondition } from "../engine/chronicle.ts";
import { placeName } from "../engine/map.ts";
import { BUILDINGS, SIZE, TECHS, TPS, UNITS, isMilitary, workRate } from "../engine/rules.ts";
import { rectDist } from "../engine/sim.ts";
import type { Building, DecisionRecord, Unit, World } from "../engine/types.ts";

/** Something an empire has under way, and the seconds until it is there; null when nobody is seeing to it. */
export interface Coming { kind: "build" | "forge" | "train" | "march" | "order"; what: string; left: number | null }

/** Seconds of building left with the hands now at work, or null when nobody is. */
export function buildLeft(w: World, b: Building): number | null {
  const hands = w.units.filter((u) => u.order.k === "build" && u.order.id === b.id && rectDist(b, u.x, u.y) <= 1.4).length;
  return hands ? Math.ceil((b.need - b.done) / (hands * workRate(w.players[b.owner].vitals) * TPS)) : null;
}

/** Seconds until somebody has walked the way that lies before them. */
export function arrives(u: Unit): number {
  let d = 0, x = u.x, y = u.y;
  for (const i of u.path) { const X = (i % SIZE) + 0.5, Y = Math.floor(i / SIZE) + 0.5; d += Math.hypot(X - x, Y - y); x = X; y = Y; }
  return Math.round(d / UNITS[u.type].speed);
}

/** Whose ground a spot is on: the nearest town within reach, else the name of the place. */
export function whither(w: World, owner: number, x: number, y: number): string {
  const off = (b: Building) => Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y);
  const b = w.buildings.filter((q) => off(q) < 7).sort((s, t) => off(s) - off(t))[0];
  return b ? (b.owner === owner ? "home" : w.players[b.owner].name) : placeName(w.places, x, y).name;
}

const a = (s: string) => `${/^[aeiou]/.test(s) ? "an" : "a"} ${s}`;

/** All an empire has under way, soonest first; standing orders, which wait for their moment, last. */
export function ahead(w: World, p: number): Coming[] {
  const out: Coming[] = [];
  for (const b of w.buildings) {
    if (b.owner !== p) continue;
    if (b.done < b.need) out.push({ kind: "build", what: BUILDINGS[b.type].label, left: buildLeft(w, b) });
    else if (b.queue.length) out.push({ kind: "train", what: a(UNITS[b.queue[0].unit].label), left: Math.ceil(b.queue[0].left / TPS) });
    if (b.research) out.push({ kind: "forge", what: TECHS[b.research.tech].label, left: Math.ceil(b.research.left / TPS) });
  }
  const bands = new Map<string, { n: number; left: number; to: string }>();
  for (const u of w.units) {
    if (u.owner !== p || u.order.k !== "attack" || !isMilitary(u.type) || !u.path.length || u.target) continue;
    const to = whither(w, p, u.order.x, u.order.y), g = bands.get(to) ?? { n: 0, left: 0, to }; g.n++; g.left = Math.max(g.left, arrives(u)); bands.set(to, g);
  }
  for (const g of bands.values()) out.push({ kind: "march", what: `${g.n} ${g.n === 1 ? "soldier" : "soldiers"} marching on ${g.to}`, left: g.left });
  out.sort((x, y) => (x.left ?? 1e9) - (y.left ?? 1e9));
  for (const q of w.players[p].plans) out.push({ kind: "order", what: `“${q.name}” ${describeCondition(q.when)}`, left: null });
  return out;
}

/** Those as one or two sentences, for a person: what comes next and when. */
export function nextUp(w: World, p: number, most = 3): string {
  const said = new Set<string>(), bits: string[] = [];
  for (const c of ahead(w, p)) {
    if (bits.length >= most) break;
    const key = `${c.kind}${c.what}`; if (said.has(key) || (c.kind === "build" && c.left === null)) continue; said.add(key);
    bits.push(c.kind === "order" ? `Standing order ${c.what}` : c.kind === "march" ? `${c.what}, there in ${clock(c.left!)}` : `${c.what.charAt(0).toUpperCase()}${c.what.slice(1)} ready in ${clock(c.left!)}`);
  }
  return bits.length ? `${bits.join(". ")}.` : "";
}

/**
 * What an empire would say if somebody stopped to ask what it is thinking: the plan it gave last, how
 * long ago, and what the world shows is on its way.
 */
export function mind(w: World, p: number, log: readonly DecisionRecord[]): { says: string; tick: number; next: string } {
  const own = log.filter((d) => d.player === p && !d.by && d.tick <= w.tick), next = nextUp(w, p);
  const told = own.findLast((d) => d.plan), last = own.findLast((d) => d.intent);
  // A plan somebody has since moved on from is worth less than what they are after right now.
  if (told && (!last || last.tick - told.tick < 180 * TPS)) return { says: told.plan!, tick: told.tick, next };
  const line = (t: string) => { const q = t.trim(); return q ? `${q.charAt(0).toUpperCase()}${q.slice(1)}${/[.!?]$/.test(q) ? "" : "."}` : ""; };
  return last ? { says: [line(last.intent), line(last.thoughts)].filter(Boolean).join(" "), tick: last.tick, next } : { says: "", tick: w.tick, next };
}
