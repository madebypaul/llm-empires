import { SIZE, ticks } from "./rules.ts";
import { T, type Circle, type MatchSetup, type Place, type Stage, type World } from "./types.ts";

/**
 * The blight: land that dies from the edges of the map inward and drives everyone together. It
 * closes in stages. The next ring is always known before the land outside it starts to die, and
 * each ring lies inside the one before.
 */

/** Told, begins to close and has closed, as shares of the match; and the radius it closes to. */
const STAGES: [told: number, from: number, to: number, r: number][] = [
  [0.1, 0.24, 0.33, 125], [0.33, 0.43, 0.52, 85], [0.52, 0.61, 0.69, 50], [0.69, 0.77, 0.84, 26], [0.84, 0.9, 0.97, 9],
];
/** How far each ring has moved from the middle of the map toward where it will end. */
const LEAN = [0.15, 0.4, 0.7, 0.9, 1];
/** Share of full health lost every five seconds out there, by stage. */
const UNITS_LOSE = [0.015, 0.02, 0.03, 0.045, 0.08], WALLS_LOSE = [0.01, 0.014, 0.022, 0.035, 0.06];
const S = SIZE / 256, MID = SIZE / 2;
/** Wide enough to hold the corners. */
const ALL: Circle = { x: MID, y: MID, r: SIZE * 0.72 };

const chance = (n: number, seed: number) => {
  let h = (n * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
const away = (ax: number, ay: number, bx: number, by: number) => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/** Decide where the rings of a match will lie. The last one is always on ground an army can stand on. */
export function drawBlight(setup: MatchSetup, terrain: Uint8Array): Stage[] {
  const firm = (x: number, y: number, r: number) => {
    let land = 0, all = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const t = terrain[(y + dy) * SIZE + x + dx];
      all++;
      if (t !== T.water && t !== T.mountain) land++;
    }
    return land / all;
  };
  let end = { x: Math.round(MID), y: Math.round(MID) }, best = -1;
  for (let k = 0; k < 60 && best < 0.9; k++) {
    const x = Math.round(MID + (chance(k, setup.seed + 71) * 2 - 1) * 58 * S), y = Math.round(MID + (chance(k, setup.seed + 72) * 2 - 1) * 58 * S);
    const share = firm(x, y, Math.round(12 * S));
    if (share > best) { best = share; end = { x, y }; }
  }
  const length = ticks(setup.timeLimit);
  return STAGES.map(([told, from, to, r], k) => {
    const slack = k < STAGES.length - 1 ? (r - STAGES[k + 1][3]) * 0.22 * S : 0, wander = (n: number) => (chance(k * 2 + n, setup.seed + 73) * 2 - 1) * slack;
    return {
      told: Math.round(told * length), from: Math.round(from * length), to: Math.round(to * length),
      x: Math.round(MID + (end.x - MID) * LEAN[k] + wander(0)), y: Math.round(MID + (end.y - MID) * LEAN[k] + wander(1)), r: Math.round(r * S),
    };
  });
}

/** Where living land ends at a tick. */
export function ringAt(stages: Stage[], tick: number): Circle {
  let last = ALL;
  for (const s of stages) {
    if (tick >= s.to) { last = s; continue; }
    if (tick <= s.from) break;
    const f = (tick - s.from) / (s.to - s.from);
    return { x: last.x + (s.x - last.x) * f, y: last.y + (s.y - last.y) * f, r: last.r + (s.r - last.r) * f };
  }
  return { x: last.x, y: last.y, r: last.r };
}

/** The ring everybody has been told about and that has not finished closing. */
export const nextRing = (stages: Stage[], tick: number): Stage | null => stages.find((s) => tick >= s.told && tick < s.to) ?? null;
/** Stages that have begun to close. 0 means the whole land is still alive. */
export const blightStage = (stages: Stage[], tick: number) => stages.filter((s) => tick >= s.from).length;

export const within = (c: Circle, x: number, y: number, margin = 0) => away(c.x, c.y, x, y) <= c.r - margin;
/** Tiles to the living side of a ring; negative outside it. */
export const depth = (c: Circle, x: number, y: number) => c.r - away(c.x, c.y, x, y);

/** The ring that decides where a home has a future: the next one once it is known, else the present one. */
export const safeRing = (w: World): Circle => nextRing(w.blight, w.tick) ?? ringAt(w.blight, w.tick);

export const bite = (stage: number) => ({ units: UNITS_LOSE[Math.min(stage, UNITS_LOSE.length) - 1] ?? 0, walls: WALLS_LOSE[Math.min(stage, WALLS_LOSE.length) - 1] ?? 0 });

/** Something with a name near the middle of a ring, for the heralds. */
export function ringPlace(places: Place[], c: Circle): string {
  let name = "the middle of the land", bd = Math.max(20, c.r * 0.7);
  for (const p of places) { const d = away(p.x, p.y, c.x, c.y); if (d < bd) { bd = d; name = p.name; } }
  return name;
}
