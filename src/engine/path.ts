import { SIZE } from "./rules.ts";
import { T, type World } from "./types.ts";

export type Domain = "foot" | "horse" | "boat";

const COST: Record<Domain, number[]> = {
  //      grass tall forest hill mountain water ford
  foot: [1, 1.1, 1.5, 1.4, 0, 0, 1.8],
  horse: [1, 1.1, 2.6, 1.5, 0, 0, 1.8],
  boat: [0, 0, 0, 0, 0, 1, 1.6],
};
const ROAD_COST = 0.6;

/** Movement cost of a tile, 0 when impassable. */
export function tileCost(w: World, i: number, d: Domain): number {
  if (w.block[i]) return 0;
  if (d !== "boat" && w.road[i]) return ROAD_COST;
  return COST[d][w.terrain[i]];
}

const g = new Float64Array(SIZE * SIZE);
const from = new Int32Array(SIZE * SIZE);
const mark = new Int32Array(SIZE * SIZE);
const closed = new Int32Array(SIZE * SIZE);
const aim = new Int32Array(SIZE * SIZE);
const heapF = new Float64Array(SIZE * SIZE * 8);
const heapI = new Int32Array(SIZE * SIZE * 8);
let epoch = 0;
let heapN = 0;

function push(i: number, f: number) {
  let k = heapN++;
  while (k > 0) {
    const p = (k - 1) >> 1;
    if (heapF[p] <= f) break;
    heapF[k] = heapF[p]; heapI[k] = heapI[p];
    k = p;
  }
  heapF[k] = f; heapI[k] = i;
}

function pop() {
  const top = heapI[0];
  const f = heapF[--heapN], i = heapI[heapN];
  let k = 0;
  for (;;) {
    let c = 2 * k + 1;
    if (c >= heapN) break;
    if (c + 1 < heapN && heapF[c + 1] < heapF[c]) c++;
    if (heapF[c] >= f) break;
    heapF[k] = heapF[c]; heapI[k] = heapI[c];
    k = c;
  }
  heapF[k] = f; heapI[k] = i;
  return top;
}

const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];

/** Mark the walkable tiles around a blocked goal, so a search for a building stops at its wall. */
function aimAt(w: World, goal: number, d: Domain) {
  aim[goal] = epoch;
  if (tileCost(w, goal, d) > 0) return;
  const blob = [goal];
  for (let q = 0; q < blob.length && q < 24; q++) {
    const x = blob[q] % SIZE, y = (blob[q] - x) / SIZE;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const j = ny * SIZE + nx;
      if (aim[j] === epoch) continue;
      aim[j] = epoch;
      if (tileCost(w, j, d) === 0) blob.push(j);
    }
  }
}

/**
 * A* over the tile grid. If the goal cannot be entered, the path leads to the reachable tile
 * closest to it, so "attack that keep" walks up to the wall.
 */
export function findPath(w: World, start: number, goal: number, d: Domain, avoid?: number[]): number[] {
  if (start === goal) return [];
  epoch++;
  heapN = 0;
  const gx = goal % SIZE, gy = (goal - gx) / SIZE;
  const h = (i: number) => {
    const x = i % SIZE, y = (i - x) / SIZE;
    const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
    return (dx > dy ? dx + 0.4142 * dy : dy + 0.4142 * dx) * 0.8;
  };
  aimAt(w, goal, d);
  g[start] = 0; from[start] = -1; mark[start] = epoch;
  push(start, h(start));
  let best = start, bestH = h(start);
  while (heapN > 0) {
    const i = pop();
    if (closed[i] === epoch) continue;
    closed[i] = epoch;
    const hi = h(i);
    if (hi < bestH) { bestH = hi; best = i; }
    if (aim[i] === epoch) { best = i; break; }
    const x = i % SIZE, y = (i - x) / SIZE;
    for (const [dx, dy, len] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const j = ny * SIZE + nx;
      if (closed[j] === epoch) continue;
      let c = tileCost(w, j, d);
      if (c === 0) continue;
      if (dx && dy && (tileCost(w, y * SIZE + nx, d) === 0 || tileCost(w, ny * SIZE + x, d) === 0)) continue;
      if (avoid && avoid.includes(j)) c += 14;
      const ng = g[i] + c * len;
      if (mark[j] !== epoch || ng < g[j]) {
        g[j] = ng; from[j] = i; mark[j] = epoch;
        push(j, ng + h(j));
      }
    }
  }
  const out: number[] = [];
  for (let i = best; i !== start && i !== -1; i = from[i]) out.push(i);
  return out.reverse();
}

/** Tiles spreading out from a point, used to give each unit in a group its own spot. */
export function spread(w: World, x: number, y: number, n: number, d: Domain, ok?: (i: number) => boolean, reach = 14): number[] {
  const sx = Math.max(0, Math.min(SIZE - 1, Math.floor(x))), sy = Math.max(0, Math.min(SIZE - 1, Math.floor(y)));
  const out: number[] = [];
  for (let r = 0; r <= reach && out.length < n; r++) {
    for (let dy = -r; dy <= r && out.length < n; dy++) {
      for (let dx = -r; dx <= r && out.length < n; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = sx + dx, ny = sy + dy;
        if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
        const i = ny * SIZE + nx;
        if (tileCost(w, i, d) > 0 && (!ok || ok(i))) out.push(i);
      }
    }
  }
  return out;
}

export const isLand = (t: number) => t !== T.water && t !== T.mountain;
