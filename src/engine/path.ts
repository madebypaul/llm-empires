import { SIZE, SWIM_COST } from "./rules.ts";
import { T, type World } from "./types.ts";

/** How a unit gets about. The swimming pair also cross deep water, at a price. */
export type Domain = "foot" | "horse" | "boat" | "swim" | "swimhorse";

const COST: Record<Domain, number[]> = {
  //      grass tall forest hill mountain water ford
  foot: [1, 1.1, 1.5, 1.4, 0, 0, 1.8],
  horse: [1, 1.1, 2.6, 1.5, 0, 0, 1.8],
  boat: [0, 0, 0, 0, 0, 1, 1.6],
  swim: [1, 1.1, 1.5, 1.4, 0, SWIM_COST, 1.8],
  swimhorse: [1, 1.1, 2.6, 1.5, 0, SWIM_COST, 1.8],
};
/** Added to each tile of deep water while planning, so swimmers look for the narrow places. */
const DREAD = 1.5;
const ROAD_COST = 0.6;

/** Movement cost of a tile, 0 when impassable. */
export function tileCost(w: World, i: number, d: Domain): number {
  if (w.block[i]) return 0;
  if (d !== "boat" && w.road[i]) return ROAD_COST;
  return COST[d][w.terrain[i]];
}

const AREA = SIZE * SIZE;
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
const DX = DIRS.map((d) => d[0]), DY = DIRS.map((d) => d[1]), LEN = DIRS.map((d) => d[2]);

/** Binary heap over tile numbers. */
class Heap {
  n = 0;
  private f = new Float64Array(1024);
  private i = new Int32Array(1024);
  push(i: number, f: number) {
    if (this.n === this.f.length) {
      const g = new Float64Array(this.n * 2), j = new Int32Array(this.n * 2);
      g.set(this.f); j.set(this.i);
      this.f = g; this.i = j;
    }
    const F = this.f, I = this.i;
    let k = this.n++;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (F[p] <= f) break;
      F[k] = F[p]; I[k] = I[p];
      k = p;
    }
    F[k] = f; I[k] = i;
  }
  pop() {
    const F = this.f, I = this.i, top = I[0];
    const f = F[--this.n], i = I[this.n], n = this.n;
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= n) break;
      if (c + 1 < n && F[c + 1] < F[c]) c++;
      if (F[c] >= f) break;
      F[k] = F[c]; I[k] = I[c];
      k = c;
    }
    F[k] = f; I[k] = i;
    return top;
  }
}

/**
 * Which tiles hang together, by way of getting about. Forests get cut and buildings come and go,
 * but water and mountains stay, so this is worked out once per map.
 */
const parts = new WeakMap<Uint8Array, Record<"land" | "sea" | "both", Int16Array>>();
function regions(w: World) {
  const known = parts.get(w.terrain);
  if (known) return known;
  const label = (ok: (t: number) => boolean) => {
    const out = new Int16Array(AREA);
    let next = 0;
    const queue = new Int32Array(AREA);
    for (let s = 0; s < AREA; s++) {
      if (out[s] || !ok(w.terrain[s])) continue;
      out[s] = ++next;
      let tail = 0;
      queue[tail++] = s;
      for (let q = 0; q < tail; q++) {
        const i = queue[q], x = i % SIZE;
        for (const j of [x + 1 < SIZE ? i + 1 : -1, x > 0 ? i - 1 : -1, i + SIZE < AREA ? i + SIZE : -1, i - SIZE]) {
          if (j >= 0 && !out[j] && ok(w.terrain[j])) { out[j] = next; queue[tail++] = j; }
        }
      }
    }
    return out;
  };
  const made = {
    land: label((t) => t !== T.water && t !== T.mountain), sea: label((t) => t === T.water || t === T.ford), both: label((t) => t !== T.mountain),
  };
  parts.set(w.terrain, made);
  return made;
}
const regionsFor = (w: World, d: Domain) => { const r = regions(w); return d === "boat" ? r.sea : d === "foot" || d === "horse" ? r.land : r.both; };

/** Whether a way of this kind joins two tiles at all. */
export const connected = (w: World, a: number, b: number, d: Domain) => { const r = regionsFor(w, d); return r[a] !== 0 && r[a] === r[b]; };

/** The goal itself, or the nearest tile to it that can be reached from `start` at all. */
function reachable(w: World, start: number, goal: number, d: Domain): number {
  const r = regionsFor(w, d), home = r[start];
  if (!home || r[goal] === home) return goal;
  const gx = goal % SIZE, gy = (goal - gx) / SIZE;
  for (let k = 1; k < SIZE; k++) {
    let best = -1, bd = 1e9;
    for (let dy = -k; dy <= k; dy++) {
      const y = gy + dy;
      if (y < 0 || y >= SIZE) continue;
      const step = dy === -k || dy === k ? 1 : 2 * k;
      for (let dx = -k; dx <= k; dx += step) {
        const x = gx + dx;
        if (x < 0 || x >= SIZE || r[y * SIZE + x] !== home) continue;
        const dd = dx * dx + dy * dy;
        if (dd < bd) { bd = dd; best = y * SIZE + x; }
      }
    }
    if (best >= 0) return best;
  }
  return goal;
}

const g = new Float64Array(AREA);
const from = new Int32Array(AREA);
const mark = new Int32Array(AREA);
const closed = new Int32Array(AREA);
const aim = new Int32Array(AREA);
const heap = new Heap();
let epoch = 0;

/** The walkable tiles around a blocked goal, so a search for a building stops at its wall. */
function aimAt(w: World, goal: number, d: Domain): number[] {
  aim[goal] = epoch;
  if (tileCost(w, goal, d) > 0) return [goal];
  const blob = [goal], open: number[] = [];
  for (let q = 0; q < blob.length && q < 40; q++) {
    const x = blob[q] % SIZE, y = (blob[q] - x) / SIZE;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const j = ny * SIZE + nx;
      if (aim[j] === epoch) continue;
      aim[j] = epoch;
      if (tileCost(w, j, d) === 0) blob.push(j); else open.push(j);
    }
  }
  return open;
}

const planned = (w: World, i: number, d: Domain, avoid?: number[]) => {
  const c = tileCost(w, i, d);
  return c === 0 ? 0 : c + ((d === "swim" || d === "swimhorse") && w.terrain[i] === T.water ? DREAD : 0) + (avoid && avoid.includes(i) ? 14 : 0);
};

/**
 * A* over the tile grid. If the goal cannot be entered, the path leads to the reachable tile
 * closest to it, so "attack that keep" walks up to the wall.
 */
export function findPath(w: World, start: number, goal: number, d: Domain, avoid?: number[]): number[] {
  if (start === goal) return [];
  if (tileCost(w, start, d) === 0) {
    // Standing where nobody could enter, such as the ground under a new building: step out first.
    const out = spread(w, start % SIZE, Math.floor(start / SIZE), 1, d)[0];
    return out === undefined || out === start ? [] : [out, ...findPath(w, out, goal, d, avoid)];
  }
  goal = reachable(w, start, goal, d);
  if (start === goal) return [];
  const gx = goal % SIZE, gy = (goal - gx) / SIZE;
  if (Math.max(Math.abs(gx - (start % SIZE)), Math.abs(gy - Math.floor(start / SIZE))) > 26) return follow(w, start, goal, d, avoid);
  epoch++;
  heap.n = 0;
  const h = (i: number) => {
    const x = i % SIZE, y = (i - x) / SIZE;
    const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
    return (dx > dy ? dx + 0.4142 * dy : dy + 0.4142 * dx) * 0.95;
  };
  aimAt(w, goal, d);
  g[start] = 0; from[start] = -1; mark[start] = epoch;
  heap.push(start, h(start));
  let best = start, bestH = h(start), tried = 0;
  while (heap.n > 0 && tried < 7000) {
    const i = heap.pop();
    if (closed[i] === epoch) continue;
    closed[i] = epoch;
    tried++;
    const hi = h(i);
    if (hi < bestH) { bestH = hi; best = i; }
    if (aim[i] === epoch) { best = i; break; }
    const x = i % SIZE, y = (i - x) / SIZE;
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const j = ny * SIZE + nx;
      if (closed[j] === epoch) continue;
      const c = planned(w, j, d, avoid);
      if (c === 0) continue;
      if (k > 3 && (tileCost(w, y * SIZE + nx, d) === 0 || tileCost(w, ny * SIZE + x, d) === 0)) continue;
      const ng = g[i] + c * LEN[k];
      if (mark[j] !== epoch || ng < g[j]) {
        g[j] = ng; from[j] = i; mark[j] = epoch;
        heap.push(j, ng + h(j));
      }
    }
  }
  const out: number[] = [];
  for (let i = best; i !== start && i !== -1; i = from[i]) out.push(i);
  return out.reverse();
}

// ---------------------------------------------------------------- long marches

/** Shortest ways from everywhere to one goal, grown outward only as far as somebody asks. */
interface Field { cost: Float64Array; next: Int32Array; done: Uint8Array; heap: Heap }
const fields = new WeakMap<World, Map<string, Field>>();

/** Call whenever the ground changes, so that no march follows an outdated map. */
export function groundChanged(w: World) { fields.get(w)?.clear(); }

/**
 * An army ordered across the map shares one field per goal instead of searching once per soldier.
 * A field gives the same answer whether it is fresh or reused, so replays stay exact.
 */
function follow(w: World, start: number, goal: number, d: Domain, avoid?: number[]): number[] {
  let cache = fields.get(w);
  if (!cache) fields.set(w, (cache = new Map()));
  // Soldiers of one army have neighbouring goals; from afar they all head for the same tile.
  const gx = goal % SIZE, gy = (goal - gx) / SIZE, r = regionsFor(w, d);
  const mid = Math.min(SIZE - 1, Math.floor(gy / 6) * 6 + 3) * SIZE + Math.min(SIZE - 1, Math.floor(gx / 6) * 6 + 3);
  const to = r[mid] === r[goal] ? mid : goal;
  const key = `${to}|${d}|${avoid ? avoid.join() : ""}`;
  let f = cache.get(key);
  if (!f) {
    f = { cost: new Float64Array(AREA).fill(1e9), next: new Int32Array(AREA).fill(-1), done: new Uint8Array(AREA), heap: new Heap() };
    epoch++;
    for (const i of aimAt(w, to, d)) { f.cost[i] = 0; f.heap.push(i, 0); }
    if (cache.size > 15) cache.delete(cache.keys().next().value!);
    cache.set(key, f);
  }
  const { cost, next, done } = f;
  while (!done[start] && f.heap.n > 0) {
    const i = f.heap.pop();
    if (done[i]) continue;
    done[i] = 1;
    const x = i % SIZE, y = (i - x) / SIZE, c = planned(w, i, d, avoid);
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const j = ny * SIZE + nx;
      if (done[j] || tileCost(w, j, d) === 0) continue;
      if (k > 3 && (tileCost(w, y * SIZE + nx, d) === 0 || tileCost(w, ny * SIZE + x, d) === 0)) continue;
      const nc = cost[i] + c * LEN[k];
      if (nc < cost[j]) { cost[j] = nc; next[j] = i; f.heap.push(j, nc); }
    }
  }
  const out: number[] = [];
  if (done[start]) for (let i = next[start]; i >= 0; i = next[i]) out.push(i);
  return out;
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
