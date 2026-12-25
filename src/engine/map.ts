import { NODE_AMOUNT, SIZE } from "./rules.ts";
import { N, T, type MapKind, type Place } from "./types.ts";

/**
 * Maps are exactly four-fold rotationally symmetric: every seat gets the same ground, turned a
 * quarter. Only + - * / and sqrt are used so every JavaScript engine builds the same bytes.
 */

const hash = (x: number, y: number, s: number) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

const noise = (x: number, y: number, s: number) => {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};

const M = SIZE - 1;
const HALF = SIZE / 2;
/** Distances below are written for a 160 tile map and scale with it. */
const K = SIZE / 160;
/** Rotate a tile a quarter turn about the map center. */
export const rot = (x: number, y: number, n: number): [number, number] => {
  for (let i = 0; i < n; i++) [x, y] = [M - y, x];
  return [x, y];
};
const dist = (ax: number, ay: number, bx: number, by: number) => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/** Symmetric fractal noise around 0.5. */
const field = (x: number, y: number, scale: number, s: number) => {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const [rx, ry] = rot(x, y, i);
    sum += noise(rx / scale, ry / scale, s) * 0.68 + noise(rx / (scale / 2.3), ry / (scale / 2.3), s + 7) * 0.32;
  }
  return 0.5 + (sum / 4 - 0.5) * 2;
};

export interface GeneratedMap {
  terrain: Uint8Array;
  node: Uint8Array;
  amount: Uint16Array;
  starts: { x: number; y: number }[];
  places: Place[];
}

/**
 * Four homes in every quarter: the corner, one along each edge, and one toward the middle. The
 * order is the order seats are filled in, so a small match has everybody in a corner.
 */
const HOMES = [[27, 30], [80, 82], [78, 24], [24, 80]].map(([x, y]) => ({ x, y }));
/** Ground around a start that is always open and always the same. */
const HOME = 11;

export function generateMap(seed: number, kind: MapKind): GeneratedMap {
  for (let attempt = 0; attempt < 40; attempt++) {
    const map = tryGenerate(seed + attempt * 7919, kind);
    if (map) return map;
  }
  throw new Error(`No connected map for seed ${seed}`);
}

/** Deposits beyond the home ground: how far from the start, how many tiles, how rich. */
const SITES: { of: "iron" | "stone" | "berries" | "gold"; n: number; rich: number; near: number; far: number }[] = [
  { of: "berries", n: 4, rich: 1.5, near: 14, far: 24 },
  { of: "stone", n: 4, rich: 3, near: 16, far: 27 },
  { of: "iron", n: 4, rich: 3, near: 16, far: 28 },
  { of: "gold", n: 2, rich: 3, near: 20, far: 34 },
  { of: "berries", n: 4, rich: 2, near: 22, far: 38 },
  { of: "iron", n: 5, rich: 5, near: 24, far: 42 },
  { of: "stone", n: 5, rich: 5, near: 24, far: 42 },
];

function tryGenerate(seed: number, kind: MapKind): GeneratedMap | null {
  const s = (seed % 100003) + 11;
  const terrain = new Uint8Array(SIZE * SIZE);
  const node = new Uint8Array(SIZE * SIZE);
  const amount = new Uint16Array(SIZE * SIZE);
  const c = M / 2;
  const at = (x: number, y: number) => y * SIZE + x;
  const pick = (k: number) => hash(k, 31 - k, s + 1200);

  // Everything is drawn in one quadrant and stamped into all four.
  const stamp = (x: number, y: number, fn: (i: number) => void) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    for (let r = 0; r < 4; r++) {
      const [px, py] = rot(x, y, r);
      fn(at(px, py));
    }
  };

  const hillT = kind === "highlands" ? 0.61 : 0.69;
  const lakeR = (kind === "lakeland" ? 25 : kind === "highlands" ? 9 : 15) * K;
  const isleR = (kind === "lakeland" ? 9 : kind === "highlands" ? 0 : 5.5) * K;

  // Smaller lakes: a blob or two in every quarter, away from the starts and the central water.
  const lakes: { x: number; y: number; r: number }[] = [];
  for (let k = 0; k < 80 && lakes.length < (kind === "lakeland" ? 5 : 2); k++) {
    const x = Math.floor(8 * K + pick(k) * (HALF - 14 * K)), y = Math.floor(8 * K + pick(k + 150) * (HALF - 14 * K));
    const r = 6 + pick(k + 300) * (kind === "lakeland" ? 8 : 6);
    if (HOMES.some((q) => dist(x, y, q.x, q.y) < r + 17) || dist(x, y, c, c) < lakeR + r + 14 * K) continue;
    if (lakes.some((l) => dist(x, y, l.x, l.y) < l.r + r + 9)) continue;
    lakes.push({ x, y, r });
  }

  /** Below zero on the water: a long body with two uneven bays, its bank pushed in and out by the land. */
  const shore = (l: { x: number; y: number; r: number }, x: number, y: number) => {
    const turn = noise(l.x, l.y, s + 160) * Math.PI * 2;
    const px = x + (field(x, y, 9, s + 150) - 0.5) * 11, py = y + (field(x, y, 9, s + 155) - 0.5) * 11;
    const bay = (a: number, out: number, r: number) => dist(px, py, l.x + Math.cos(turn + a) * l.r * out, l.y + Math.sin(turn + a) * l.r * out) - l.r * r;
    return Math.min(bay(0, 0.15, 0.78), bay(0.3, 0.8, 0.58), bay(2.7, 0.72, 0.5));
  };

  for (let y = 0; y < HALF; y++) {
    for (let x = 0; x < HALF; x++) {
      const d = dist(x, y, c, c);
      let t: number = T.grass;
      const h = field(x, y, 21, s + 200), f = field(x, y, 14, s + 300), g = field(x, y, 11, s + 400);
      if (h > hillT + 0.13) t = T.mountain;
      else if (h > hillT) t = T.hill;
      else if (f > 0.585) t = T.forest;
      else if (g > 0.595) t = T.tall;
      const wob = (field(x, y, 13, s + 100) - 0.5) * 13 * K;
      if (d < lakeR + wob) t = d < isleR + wob * 0.3 ? (g > 0.55 ? T.forest : T.grass) : T.water;
      if (lakes.some((l) => shore(l, x, y) < 0)) t = T.water;
      stamp(x, y, (i) => { terrain[i] = t; });
    }
  }

  // Mountain ranges with passes. In the highlands they stand between neighbours; elsewhere one
  // shorter range crosses each quarter.
  const range = (x0: number, y0: number, x1: number, y1: number, thick: number, passes: number[], k: number) => {
    const len = dist(x0, y0, x1, y1), steps = Math.ceil(len * 2);
    for (let q = 0; q <= steps; q++) {
      const f = q / steps, bend = (noise(f * 5, k, s + 600) - 0.5) * 14 * K;
      const cx = x0 + (x1 - x0) * f - ((y1 - y0) / len) * bend, cy = y0 + (y1 - y0) * f + ((x1 - x0) / len) * bend;
      const gap = passes.some((p) => Math.abs(f - p) * len < 3.4);
      const r = thick * (0.7 + 0.6 * noise(f * 9, k + 4, s + 610));
      for (let dy = -Math.ceil(r) - 2; dy <= r + 2; dy++) {
        for (let dx = -Math.ceil(r) - 2; dx <= r + 2; dx++) {
          const dd = Math.sqrt(dx * dx + dy * dy);
          if (dd > r + 1.6) continue;
          stamp(Math.round(cx + dx), Math.round(cy + dy), (i) => {
            if (terrain[i] === T.water) return;
            if (gap) { if (dd <= r) terrain[i] = T.hill; } else if (dd <= r) terrain[i] = T.mountain;
            else if (terrain[i] !== T.mountain) terrain[i] = T.hill;
          });
        }
      }
    }
  };
  if (kind === "highlands") range(c, 3, c, HALF - 13 * K, 3 * K, [0.16 + pick(3) * 0.1, 0.55 + pick(4) * 0.1, 0.88], 1);
  const slant = pick(6) > 0.5;
  range(...(slant ? [58, 20, 66, 52] : [20, 60, 54, 66]).map((v) => v * K) as [number, number, number, number], 2.4 * K, [0.3 + pick(7) * 0.4], 2);

  // Rivers run from the central water to the middle of each edge and part the neighbours. A lakeland
  // river can be waded only near the edge of the map. In the riverlands there are two, side by side,
  // one with its ford far out and the other with its ford far in: the dry way winds, the straight
  // way is wet, and the ground between belongs to whoever takes it.
  if (kind !== "highlands") {
    const out = 6 + pick(10) * 4, inn = c / K - lakeR / K - 12 + pick(12) * 5;
    const arms: [number, number][] = kind === "riverlands" ? [[-10, out], [10, inn]] : [[0, out]];
    for (const [off, at0] of arms) {
      const ford = Math.floor(at0 * K);
      let last = c;
      for (let y = Math.floor(c); y >= 0; y--) {
        const swing = Math.min(1, (c - y) / (24 * K)) * Math.min(1, (y + 6) / 12);
        const x = c + off * K * Math.min(1, (c - y) / (30 * K)) + ((noise(y / 13, 3.3, s + 500) - 0.5) * 26 * K + (noise(y / 5, 8.1, s + 510) - 0.5) * 5) * swing;
        // As wide where it bends as where it runs straight.
        const from = Math.round(Math.min(x, last)) - 1, to = Math.round(Math.max(x, last)) + 1, wade = y >= ford && y <= ford + 2;
        last = x;
        for (let px = from; px <= to; px++) for (let py = y; py <= y + 2; py++) {
          stamp(px, py, (i) => { if (wade ? py === y || terrain[i] !== T.water : terrain[i] !== T.ford) terrain[i] = wade ? T.ford : T.water; });
        }
      }
    }
  }
  // A stream from the first small lake to the nearest map edge.
  if (kind === "riverlands" && lakes[0]) {
    const l = lakes[0], down = l.x < l.y, stop = down ? l.x : l.y;
    for (let k = stop; k >= 0; k--) {
      const side = (down ? l.y : l.x) + (noise(k / 6, 1.7, s + 540) - 0.5) * 9 * Math.min(1, (stop - k) / 8);
      const ford = k === Math.floor(stop * 0.4) || k === Math.floor(stop * 0.4) + 1;
      for (let o = 0; o <= 1; o++) {
        const p = Math.round(side + o), [x, y] = down ? [k, p] : [p, k];
        stamp(x, y, (i) => { if (terrain[i] !== T.water) terrain[i] = ford ? T.ford : T.water; });
      }
    }
  }

  const starts = HOMES.flatMap((q) => [0, 2, 1, 3].map((r) => {
    const [x, y] = rot(q.x, q.y, r);
    return { x, y };
  }));

  for (const q of HOMES) {
    for (let y = q.y - 15; y <= q.y + 15; y++) {
      for (let x = q.x - 15; x <= q.x + 15; x++) {
        const d = dist(x, y, q.x, q.y);
        if (d < HOME) stamp(x, y, (i) => { terrain[i] = T.grass; });
        else if (d < HOME + 3.5) stamp(x, y, (i) => { if (terrain[i] === T.mountain || terrain[i] === T.water || terrain[i] === T.ford) terrain[i] = T.grass; });
      }
    }
  }
  const cluster = (cx: number, cy: number, n: number, kindOf: number, per: number) => {
    const shape = [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0], [2, 1], [-1, 0], [0, -1]];
    for (let k = 0; k < n; k++) {
      stamp(cx + shape[k][0], cy + shape[k][1], (i) => {
        if (terrain[i] !== T.water && terrain[i] !== T.ford) {
          terrain[i] = T.grass;
          node[i] = kindOf;
          amount[i] = per;
        }
      });
    }
  };
  // Home ground: a wood, berries and a little of everything, enough for the first half hour.
  HOMES.forEach((home, h) => {
    const flip = pick(20 + h) > 0.5;
    const place = (a: number, b: number): [number, number] => (flip ? [home.x + b, home.y + a] : [home.x + a, home.y + b]);
    for (let y = -3; y <= 3; y++) {
      for (let x = -4; x <= 3; x++) {
        if (Math.abs(x) + Math.abs(y) > 5) continue;
        stamp(...place(-7 + x, 4 + y), (i) => { terrain[i] = T.forest; });
      }
    }
    cluster(...place(4, -5), 5, N.berries, NODE_AMOUNT.berries);
    cluster(...place(7, 3), 3, N.stone, NODE_AMOUNT.stone);
    cluster(...place(-1, 9), 3, N.iron, NODE_AMOUNT.iron);
    cluster(...place(9, -9), 2, N.gold, NODE_AMOUNT.gold);
  });

  // Farther deposits, richer with distance, each on open ground of its own.
  const taken: [number, number][] = [];
  SITES.forEach((q, k) => HOMES.forEach((home, h) => {
    for (let n = 0; n < 90; n++) {
      const x = Math.floor(home.x + (hash(n, k + h * 20, s + 700) * 2 - 1) * q.far), y = Math.floor(home.y + (hash(n, k + h * 20, s + 750) * 2 - 1) * q.far);
      if (x < 4 || y < 4 || x > HALF - 3 || y > HALF - 3) continue;
      const d = dist(x, y, home.x, home.y), t = terrain[at(x, y)];
      if (d < q.near || d > q.far || t === T.water || t === T.mountain || t === T.ford) continue;
      if (HOMES.some((o) => o !== home && dist(x, y, o.x, o.y) < 14) || taken.some(([tx, ty]) => dist(x, y, tx, ty) < 8)) continue;
      taken.push([x, y]);
      return cluster(x, y, q.n, N[q.of], Math.round(NODE_AMOUNT[q.of] * q.rich));
    }
  }));
  // Rich ground where quarters meet: gold and iron beside the central water, for whoever holds it.
  for (const [k, of, n, rich] of [[1, "gold", 4, 9], [2, "iron", 4, 9], [3, "stone", 4, 9]] as const) {
    for (let q = 0; q < 80; q++) {
      const x = Math.floor(HALF - (30 + hash(q, k, s + 800) * 12) * K + hash(q, k, s + 850) * 28 * K), y = Math.floor(HALF - (6 + hash(q, k, s + 870) * 34) * K);
      const d = dist(x, y, c, c), t = terrain[at(Math.min(M, x), y)];
      if (d < lakeR + 3 * K || d > 42 * K || t === T.water || t === T.mountain || t === T.ford || x >= HALF - 2) continue;
      if (taken.some(([tx, ty]) => dist(x, y, tx, ty) < 9)) continue;
      taken.push([x, y]);
      cluster(x, y, n, N[of], Math.round(NODE_AMOUNT[of] * rich));
      break;
    }
  }
  if (isleR > 0) {
    cluster(Math.floor(c) - 1, Math.floor(c) - 1, 1, N.gold, NODE_AMOUNT.gold * 20);
    cluster(Math.floor(c) - 3, Math.floor(c), 1, N.stone, NODE_AMOUNT.stone * 14);
  }

  for (let y = 0; y < HALF; y++) {
    for (let x = 0; x < HALF; x++) {
      const i = at(x, y);
      if (terrain[i] !== T.water || hash(x, y, s + 900) < 0.94) continue;
      const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) =>
        x + dx >= 0 && y + dy >= 0 && terrain[at(x + dx, y + dy)] === T.water);
      if (open) stamp(x, y, (j) => { node[j] = N.fish; amount[j] = NODE_AMOUNT.fish; });
    }
  }
  if (!connected(terrain, starts)) return null;
  for (let i = 0; i < terrain.length; i++) {
    if (terrain[i] === T.forest && node[i] === N.none) {
      node[i] = N.wood;
      amount[i] = NODE_AMOUNT.wood;
    }
  }
  return { terrain, node, amount, starts, places: namePlaces(terrain, s) };
}

/** Every pair of starts must be joined by land, or armies could never meet. */
function connected(terrain: Uint8Array, starts: { x: number; y: number }[]) {
  const seen = new Uint8Array(SIZE * SIZE);
  const queue = [starts[0].y * SIZE + starts[0].x];
  seen[queue[0]] = 1;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], x = i % SIZE, y = (i - x) / SIZE;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const j = ny * SIZE + nx;
      if (seen[j] || terrain[j] === T.water || terrain[j] === T.mountain) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  return starts.every((p) => seen[p.y * SIZE + p.x]) && queue.length > SIZE * SIZE * 0.45;
}

const NAMES = {
  forest: ["Ravenwood", "Hobb's Copse", "Thornholt", "Alderwood", "Gallows Wood", "Wychelm", "Boarshaw", "Mistle Wood",
    "Oldgrove", "Ashenholt", "Foxcovert", "Crowshaw", "Hartwood", "Nettlewood", "Yewdark", "Birchmere",
    "Owlhurst", "Tanglewood", "Hazelholt", "Badger's Copse", "Rowan Wood", "Hollin Shaw", "Bramblehurst", "Deepwood",
    "Lindenshaw", "Wolfholt", "Mosswood", "Pinegarth", "Elderhurst", "Marten Wood", "Sparrow Copse", "Blackthorn Wood"],
  reeds: ["the Long Grass", "Harrow Reeds", "Larkfield", "Whisper Meadow", "Adder's Ley", "the Tawny Acre", "Hare Meadow", "Widow's Hay",
    "Bracken Ley", "the Rushes", "Corncrake Field", "Tansy Meadow", "Sedgemoor", "Lapwing Ley", "Barley Reach", "Quail Meadow",
    "Foxtail Field", "Skylark Ley", "Yarrow Acre", "Plover Moor", "Thistle Ley", "Oat Reach", "Cuckoo Meadow", "Sorrel Field"],
  hill: ["Beacon Hill", "Gorse Tor", "Hangman's Rise", "Saddleback", "Kite Hill", "Merrow Down", "Cold Tor", "Shepherd's Seat",
    "Wolf Down", "High Cairn", "Barrow Hill", "Pike Rise", "Stonecrop Tor", "Windle Down", "Rook Hill", "Grey Fell",
    "Heather Fell", "Lantern Hill", "Ewe Down", "Buzzard Tor", "Tolling Rise", "Flint Down", "Curlew Fell", "Giant's Seat"],
  ford: ["Stag Ford", "Miller's Ford", "Cattle Ford", "Friar's Crossing", "Heron Ford", "Salter's Ford", "Broken Ford", "Otter Crossing",
    "Tinker's Ford", "Willow Ford", "Drover's Crossing", "Swan Ford", "Pilgrim's Crossing", "Eel Ford", "Maiden's Ford", "Cooper's Crossing"],
  mountain: ["the Iron Teeth", "the Greybacks", "Mount Harrow", "the Old Men", "Frostcrown", "the Ram's Horns", "Mount Sorrow", "the Broken Crown",
    "the Shards", "Mount Vigil", "the Anvils", "Eagle Crags", "the Stair", "Mount Ember", "the Wardens", "Storm Crags"],
  lake: ["Mirrormere", "Heron Water", "Silverpool", "Black Tarn", "Loon Water", "Glasswater", "Pike Mere", "Mistmere", "Swan Water",
    "Drowned Mere", "Kingfisher Water", "Long Tarn", "Moonmere"],
} as const;
type Named = keyof typeof NAMES;

const RIVERS = ["the Wend", "the Alder", "the Marrow", "the Silverrun"];

function namePlaces(terrain: Uint8Array, s: number): Place[] {
  const out: Place[] = [];
  const seen = new Uint8Array(terrain.length);
  const mid = Math.floor(M / 2);
  const kinds: [number, Named, number, number, number][] = [
    [T.forest, "forest", 22, 190, 30], [T.tall, "reeds", 20, 150, 22], [T.hill, "hill", 22, 170, 22], [T.ford, "ford", 3, 24, 16],
    [T.mountain, "mountain", 30, 260, 14], [T.water, "lake", 45, 100_000, 13],
  ];
  for (const [code, kind, min, cap, most] of kinds) {
    const found: { x: number; y: number; size: number }[] = [];
    for (let i = 0; i < terrain.length; i++) {
      if (seen[i] || terrain[i] !== code) continue;
      const tiles = [i];
      seen[i] = 1;
      // Large regions are split at `cap` tiles so a sprawling forest gets several names.
      for (let q = 0; q < tiles.length && tiles.length < cap; q++) {
        const x = tiles[q] % SIZE, y = (tiles[q] - x) / SIZE;
        for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
          const j = ny * SIZE + nx;
          if (!seen[j] && terrain[j] === code) { seen[j] = 1; tiles.push(j); }
        }
      }
      if (tiles.length < min) continue;
      let sx = 0, sy = 0;
      for (const j of tiles) { sx += j % SIZE; sy += Math.floor(j / SIZE); }
      sx /= tiles.length; sy /= tiles.length;
      let best = tiles[0], bd = 1e9;
      for (const j of tiles) {
        const dx = (j % SIZE) - sx, dy = Math.floor(j / SIZE) - sy;
        if (dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = j; }
      }
      found.push({ x: best % SIZE, y: Math.floor(best / SIZE), size: tiles.length });
    }
    found.sort((a, b) => b.size - a.size || a.y - b.y || a.x - b.x);
    const list = NAMES[kind], start = Math.floor(hash(9, kind.length, s) * list.length);
    let used = 0;
    for (const f of found.slice(0, Math.min(most, list.length))) {
      out.push({ name: kind === "lake" && !used ? list[0] : list[kind === "lake" ? used : (start + used) % list.length], kind, ...f });
      used++;
    }
  }
  if (terrain[mid * SIZE + mid] !== T.water && terrain[(mid - Math.round(12 * K)) * SIZE + mid] === T.water) out.push({ name: "Crown Isle", kind: "isle", x: mid, y: mid, size: 60 });
  // Rivers, named where they are farthest from both ends.
  const wetAt = (x: number, y: number) => terrain[y * SIZE + x] === T.water || terrain[y * SIZE + x] === T.ford;
  const y0 = Math.round(26 * K);
  for (let x = mid - Math.round(16 * K); x <= mid + 16 * K; x++) {
    if (!wetAt(x, y0) || !wetAt(x + 1, y0)) continue;
    const o = Math.floor(hash(4, 4, s) * 4);
    for (let r = 0; r < 4; r++) { const [px, py] = rot(x + 1, y0, r); out.push({ name: RIVERS[(o + r) % 4], kind: "river", x: px, y: py, size: 80 }); }
    break;
  }
  return out;
}

/** Name of the nearest landmark, for reports and battle names. */
export function placeName(places: { name: string; kind: string; x: number; y: number }[], x: number, y: number): { name: string; d: number } {
  let name = "the open field", bd = 1e9;
  for (const p of places) {
    if (p.kind === "lake" || p.kind === "river" || p.kind === "mountain") continue;
    const d = dist(p.x, p.y, x, y);
    if (d < bd) { bd = d; name = p.name; }
  }
  return { name, d: bd };
}
