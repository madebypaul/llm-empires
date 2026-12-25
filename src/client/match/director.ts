import { SIZE, TPS } from "../../engine/rules.ts";
import type { GameEvent, World } from "../../engine/types.ts";
import { companies, seat } from "../map/renderer.ts";

/** One framing: where to look and how many tiles of land fill the height of the view. */
export interface Shot { key: string; x: number; y: number; tiles: number; tight: boolean }

const WIDE: Shot = { key: "wide", x: SIZE / 2, y: SIZE / 2 + 6, tiles: SIZE * 0.94, tight: false };
const DULL = new Set(["begin", "dusk", "dawn", "pact_over", "meanwhile", "moved"]);
/** Words and deals happen nowhere in particular, so the view goes to the home of whoever acted. */
const AT_HOME = new Set(["say", "path", "offer", "declined", "pact", "pact_broken", "trade", "tribute", "counsel", "reply", "research", "unrest", "settlers", "hunger"]);

/** Where an event is best watched. */
export const scene = (w: World, e: GameEvent): { x: number; y: number } => (AT_HOME.has(e.type) && w.players[e.owner] && seat(w, e.owner)) || e;

/**
 * Where the eye should be: the largest fight, else the last thing worth seeing, else a slow round
 * of the empires at work, so that a quiet hour is still worth watching.
 */
export function direct(w: World, only = -1): Shot {
  const mine = only >= 0 && !!w.players[only]?.alive;
  const fights = w.battles.filter((b) => w.tick - b.last < 6 * TPS && b.fighters.length > 1 && (!mine || b.sides.includes(only)));
  if (fights.length) {
    const size = (b: World["battles"][number]) => Object.values(b.force).reduce((s, v) => s + v, 0);
    const b = fights.reduce((m, f) => (size(f) > size(m) * 1.3 ? f : m));
    return { key: `battle${b.id}`, x: b.x, y: b.y, tiles: Math.min(24, 14 + size(b) * 0.25), tight: true };
  }
  for (let i = w.events.length - 1; i >= 0 && w.tick - w.events[i].tick < 14 * TPS; i--) {
    const e = w.events[i];
    if (e.weight < 2 || DULL.has(e.type) || (mine && e.owner !== only && e.other !== only)) continue;
    if (e.type === "blight") return { ...WIDE, key: `event${e.id}` };
    const at = scene(w, e);
    return { key: `event${e.id}`, x: at.x, y: at.y, tiles: 21, tight: false };
  }
  const alive = w.players.filter((p) => p.alive && (!mine || p.id === only)), n = Math.floor(w.tick / (22 * TPS));
  if (!alive.length || (!mine && n % 12 === 11)) return WIDE;
  const p = alive[n % alive.length], home = seat(w, p.id), turn = Math.floor(n / alive.length) % 3;
  if (turn === 1) {
    const army = companies(w, () => true).filter((c) => c.owner === p.id).sort((a, b) => b.units.length - a.units.length)[0];
    if (army) return { key: `army${p.id}-${n}`, x: army.x, y: army.y, tiles: 17, tight: false };
  }
  if (turn > 0) {
    // The busiest spot away from home: a wood being felled, a mine, a farm.
    const folk = w.units.filter((u) => u.owner === p.id && (u.type === "villager" || u.type === "fisher") && home && Math.hypot(u.x - home.x, u.y - home.y) > 4);
    const best = folk.map((u) => ({ u, n: folk.filter((v) => Math.hypot(v.x - u.x, v.y - u.y) < 4).length })).sort((a, b) => b.n - a.n || a.u.id - b.u.id)[0];
    if (best) return { key: `work${p.id}-${n}`, x: best.u.x, y: best.u.y, tiles: 14, tight: false };
  }
  return home ? { key: `home${p.id}-${n}`, x: home.x, y: home.y, tiles: 20, tight: false } : WIDE;
}
