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
/** Rotate a tile a quarter turn about the map center. */
export const rot = (x: number, y: number, n: number): [number, number] => {
  for (let i = 0; i < n; i++) [x, y] = [M - y, x];
  return [x, y];
};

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

const START = { x: 11, y: 12 };

export function generateMap(seed: number, kind: MapKind): GeneratedMap {
  for (let attempt = 0; attempt < 40; attempt++) {
    const map = tryGenerate(seed + attempt * 7919, kind);
    if (connected(map)) return map;
  }
  throw new Error(`No connected map for seed ${seed}`);
}

function tryGenerate(seed: number, kind: MapKind): GeneratedMap {
  const s = (seed % 100003) + 11;
  const terrain = new Uint8Array(SIZE * SIZE);
  const node = new Uint8Array(SIZE * SIZE);
  const amount = new Uint16Array(SIZE * SIZE);
  const c = M / 2;
  const at = (x: number, y: number) => y * SIZE + x;

  const lakeR = kind === "lakeland" ? 13 : kind === "highlands" ? 6.5 : 9.5;
  const isleR = kind === "highlands" ? 0 : kind === "lakeland" ? 4.6 : 3.6;
  const hillT = kind === "highlands" ? 0.57 : 0.68;
  const mountT = kind === "highlands" ? 0.7 : 0.82;

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = x - c, dy = y - c;
      const d = Math.sqrt(dx * dx + dy * dy);
      const wob = (field(x, y, 9, s + 100) - 0.5) * 7;
      let t: number = T.grass;
      const h = field(x, y, 12, s + 200);
      const f = field(x, y, 8, s + 300);
      const g = field(x, y, 7, s + 400);
      if (h > mountT) t = T.mountain;
      else if (h > hillT) t = T.hill;
      else if (f > 0.6) t = T.forest;
      else if (g > 0.6) t = T.tall;
      if (d < lakeR + wob) t = d < isleR + wob * 0.35 ? (g > 0.55 ? T.forest : T.grass) : T.water;
      terrain[at(x, y)] = t;
    }
  }

  // Rivers run from the lake to the middle of each edge, with two fords a side.
  if (kind === "riverlands") {
    let x = c;
    const fordA = 5 + Math.floor(hash(1, 1, s) * 3), fordB = 14 + Math.floor(hash(2, 2, s) * 3);
    for (let y = Math.floor(c); y >= 0; y--) {
      x = c + (noise(y / 7, 3.3, s + 500) - 0.5) * 9 * Math.min(1, (c - y) / 14);
      const ford = (y >= fordA && y <= fordA + 1) || (y >= fordB && y <= fordB + 1);
      for (let o = -1; o <= 1; o++) {
        const tx = Math.round(x + o);
        for (let r = 0; r < 4; r++) {
          const [px, py] = rot(tx, y, r);
          const i = at(px, py);
          if (terrain[i] !== T.water) terrain[i] = ford ? T.ford : T.water;
        }
      }
    }
  }

  const starts = [0, 2, 1, 3].map((r) => {
    const [x, y] = rot(START.x, START.y, r);
    return { x, y };
  });

  // Paint one quadrant's features, then stamp them into all four.
  const stamp = (x: number, y: number, fn: (i: number) => void) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    for (let r = 0; r < 4; r++) {
      const [px, py] = rot(x, y, r);
      fn(at(px, py));
    }
  };
  for (let y = START.y - 7; y <= START.y + 7; y++) {
    for (let x = START.x - 7; x <= START.x + 7; x++) {
      const d = Math.sqrt((x - START.x) * (x - START.x) + (y - START.y) * (y - START.y));
      if (d < 5.6) stamp(x, y, (i) => { terrain[i] = T.grass; });
      else if (d < 7.4) stamp(x, y, (i) => { if (terrain[i] === T.mountain || terrain[i] === T.water) terrain[i] = T.grass; });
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
  const flip = hash(5, 5, s) > 0.5;
  const place = (a: number, b: number): [number, number] => (flip ? [START.x + b, START.y + a] : [START.x + a, START.y + b]);
  for (let y = -3; y <= 3; y++) {
    for (let x = -3; x <= 3; x++) {
      if (Math.abs(x) + Math.abs(y) > 4) continue;
      const [fx, fy] = place(-6 + x, 5 + y);
      stamp(fx, fy, (i) => { terrain[i] = T.forest; });
    }
  }
  cluster(...place(4, -5), 4, N.berries, NODE_AMOUNT.berries);
  cluster(...place(6, 3), 4, N.stone, NODE_AMOUNT.stone);
  cluster(...place(-2, 8), 3, N.iron, NODE_AMOUNT.iron);
  cluster(...place(14, -4), 4, N.iron, NODE_AMOUNT.iron);
  cluster(...place(12, 9), 4, N.stone, NODE_AMOUNT.stone);
  cluster(...place(13, 1), 3, N.berries, NODE_AMOUNT.berries);
  if (isleR > 0) {
    cluster(Math.floor(c) - 1, Math.floor(c) - 1, 1, N.iron, NODE_AMOUNT.iron * 4);
    cluster(Math.floor(c) - 2, Math.floor(c), 1, N.stone, NODE_AMOUNT.stone * 3);
  }

  for (let y = 0; y <= c; y++) {
    for (let x = 0; x <= c; x++) {
      const i = at(x, y);
      if (terrain[i] === T.water && hash(x, y, s + 900) > 0.88) {
        const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) =>
          x + dx >= 0 && y + dy >= 0 && terrain[at(x + dx, y + dy)] === T.water);
        if (open) stamp(x, y, (j) => { node[j] = N.fish; amount[j] = NODE_AMOUNT.fish; });
      }
    }
  }
  for (let i = 0; i < terrain.length; i++) {
    if (terrain[i] === T.forest && node[i] === N.none) {
      node[i] = N.wood;
      amount[i] = NODE_AMOUNT.wood;
    }
  }
  return { terrain, node, amount, starts, places: namePlaces(terrain, s) };
}

/** Every pair of starts must be joined by land, or armies could never meet. */
function connected(map: GeneratedMap) {
  const seen = new Uint8Array(SIZE * SIZE);
  const queue = [map.starts[0].y * SIZE + map.starts[0].x];
  seen[queue[0]] = 1;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], x = i % SIZE, y = (i - x) / SIZE;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const j = ny * SIZE + nx;
      if (seen[j] || map.terrain[j] === T.water || map.terrain[j] === T.mountain) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  return map.starts.every((p) => seen[p.y * SIZE + p.x]) && queue.length > SIZE * SIZE * 0.45;
}

const NAMES = {
  forest: ["Ravenwood", "Hobb's Copse", "Thornholt", "Alderwood", "Gallows Wood", "Wychelm", "Boarshaw", "Mistle Wood",
    "Oldgrove", "Ashenholt", "Foxcovert", "Crowshaw", "Hartwood", "Nettlewood", "Yewdark", "Birchmere"],
  reeds: ["the Long Grass", "Harrow Reeds", "Larkfield", "Whisper Meadow", "Adder's Ley", "the Tawny Acre", "Hare Meadow", "Widow's Hay",
    "Bracken Ley", "the Rushes", "Corncrake Field", "Tansy Meadow", "Sedgemoor", "Lapwing Ley", "Barley Reach", "Quail Meadow"],
  hill: ["Beacon Hill", "Gorse Tor", "Hangman's Rise", "Saddleback", "Kite Hill", "Merrow Down", "Cold Tor", "Shepherd's Seat",
    "Wolf Down", "High Cairn", "Barrow Hill", "Pike Rise", "Stonecrop Tor", "Windle Down", "Rook Hill", "Grey Fell"],
  ford: ["Stag Ford", "Miller's Ford", "Cattle Ford", "Friar's Crossing", "Heron Ford", "Salter's Ford", "Broken Ford", "Otter Crossing"],
} as const;

function namePlaces(terrain: Uint8Array, s: number): Place[] {
  const out: Place[] = [];
  const used = { forest: 0, reeds: 0, hill: 0, ford: 0 };
  const start = Math.floor(hash(9, 9, s) * 16);
  const seen = new Uint8Array(terrain.length);
  const kinds: [number, keyof typeof NAMES, number, number][] = [
    [T.forest, "forest", 7, 44], [T.tall, "reeds", 6, 40], [T.hill, "hill", 7, 50], [T.ford, "ford", 2, 12],
  ];
  for (const [code, kind, min, cap] of kinds) {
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
    for (const f of found.slice(0, NAMES[kind].length)) {
      const list = NAMES[kind];
      out.push({ name: list[(start + used[kind]++) % list.length], kind, ...f });
    }
  }
  const mid = Math.floor(M / 2);
  if (terrain[mid * SIZE + mid] !== T.water) out.push({ name: "Crown Isle", kind: "isle", x: mid, y: mid, size: 30 });
  let water = 0;
  for (const t of terrain) if (t === T.water) water++;
  if (water > 60) out.push({ name: "Mirrormere", kind: "lake", x: mid, y: mid - 7, size: water });
  return out;
}

/** Name of the nearest landmark, for reports and battle names. */
export function placeName(places: { name: string; kind: string; x: number; y: number }[], x: number, y: number): { name: string; d: number } {
  let name = "the open field", bd = 1e9;
  for (const p of places) {
    if (p.kind === "lake") continue;
    const d = Math.sqrt((p.x - x) * (p.x - x) + (p.y - y) * (p.y - y));
    if (d < bd) { bd = d; name = p.name; }
  }
  return { name, d: bd };
}
