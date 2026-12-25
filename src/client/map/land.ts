import { SIZE } from "../../engine/rules.ts";
import { N, T, type World } from "../../engine/types.ts";

/**
 * Turns the rule map (one terrain code per tile) into a real landscape: a height field with
 * carved cliffs, banks and river beds. One tile is one unit; the water surface is height 0.
 * Purely for looks: the engine never reads any of it.
 */

/** Height samples per tile, and tiles of scenery beyond the edge of the playing field. */
export const RES = 4;
export const RIM = 30;
export const SPAN = SIZE + RIM * 2;
export const GRID = SPAN * RES + 1;

const fract = (v: number) => v - Math.floor(v);
const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Repeatable gradient noise with its own table, about -1 to 1. */
export function makeNoise(seed: number) {
  const perm = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256);
  let s = (seed ^ 0x9e3779b9) >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) { const a = rnd() * Math.PI * 2; gx[i] = Math.cos(a) * 1.5; gy[i] = Math.sin(a) * 1.5; }
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, X = xi & 255, Y = yi & 255;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = perm[X + perm[Y]], b = perm[X + 1 + perm[Y]], c = perm[X + perm[Y + 1]], d = perm[X + 1 + perm[Y + 1]];
    const n0 = gx[a] * fx + gy[a] * fy, n1 = gx[b] * (fx - 1) + gy[b] * fy;
    const n2 = gx[c] * fx + gy[c] * (fy - 1), n3 = gx[d] * (fx - 1) + gy[d] * (fy - 1);
    return n0 + (n1 - n0) * u + (n2 - n0 + (n0 - n1 - n2 + n3) * u) * v;
  };
  return { noise, rnd };
}

/** Signed distance to the edge of a kind of ground, in tiles: positive inside. */
function edges(inside: Uint8Array, w: number): Float32Array {
  const pass = (want: number) => {
    const d = new Float32Array(w * w), far = 1e6;
    for (let i = 0; i < d.length; i++) d[i] = inside[i] === want ? 0 : far;
    const f = new Float32Array(w), v = new Int32Array(w), z = new Float32Array(w + 1);
    const line = (o: number, step: number) => {
      for (let i = 0; i < w; i++) f[i] = d[o + i * step];
      let k = 0; v[0] = 0; z[0] = -1e9; z[1] = 1e9;
      for (let q = 1; q < w; q++) {
        let s = 0;
        do { const r = v[k]; s = (f[q] + q * q - (f[r] + r * r)) / (2 * q - 2 * r); } while (s <= z[k] && --k > -1);
        k++; v[k] = q; z[k] = s; z[k + 1] = 1e9;
      }
      k = 0;
      for (let q = 0; q < w; q++) { while (z[k + 1] < q) k++; const r = v[k]; d[o + q * step] = (q - r) * (q - r) + f[r]; }
    };
    for (let x = 0; x < w; x++) line(x, w);
    for (let y = 0; y < w; y++) line(y * w, 1);
    return d;
  };
  const out = pass(0), into = pass(1), sd = new Float32Array(w * w);
  for (let i = 0; i < sd.length; i++) sd[i] = Math.max(-14, Math.min(14, inside[i] ? Math.sqrt(out[i]) - 0.5 : 0.5 - Math.sqrt(into[i])));
  // One soft pass takes the staircase out of diagonal shores.
  const soft = new Float32Array(sd.length);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const X = x + a, Y = y + b;
      if (X < 0 || Y < 0 || X >= w || Y >= w) continue;
      const k = (a ? 1 : 2) * (b ? 1 : 2); sum += sd[Y * w + X] * k; n += k;
    }
    soft[y * w + x] = sum / n;
  }
  return soft;
}

export interface Land {
  key: string;
  /** Heights, GRID by GRID, row by row from the north-west corner of the rim. */
  height: Float32Array;
  /** Normal x and z, open sky (ambient light) and rockiness, one byte each. */
  surface: Uint8Array;
  /** Per tile including the rim: woods, tall grass, bare stone, ore. */
  cover: Uint8Array;
  /** Terrain code with the rim filled in. */
  code: Uint8Array;
}

/** Ground height at a point on the field; below 0 is under water. */
export function heightAt(l: Land, x: number, y: number): number {
  const u = Math.max(0, Math.min(GRID - 1.001, (x + RIM) * RES)), v = Math.max(0, Math.min(GRID - 1.001, (y + RIM) * RES));
  const xi = Math.floor(u), yi = Math.floor(v), fx = u - xi, fy = v - yi, i = yi * GRID + xi, h = l.height;
  return (h[i] * (1 - fx) + h[i + 1] * fx) * (1 - fy) + (h[i + GRID] * (1 - fx) + h[i + GRID + 1] * fx) * fy;
}
/** Where feet stand: on the ground, or at the surface where it is under water. */
export const footing = (l: Land, x: number, y: number) => Math.max(0.01, heightAt(l, x, y));

/** The first tile standing in the way of a look from `eye` to `spot`, at its centre, or null when the way is clear. */
export function firstMet(eye: { x: number; y: number; z: number }, spot: { x: number; y: number; z: number }, floor: (x: number, y: number) => number, high: (tile: number) => number): [number, number] | null {
  const dx = spot.x - eye.x, dy = spot.y - eye.y, dz = spot.z - eye.z, n = Math.ceil(Math.hypot(dx, dy, dz) / 0.15);
  // Nothing stands taller than this, so the empty air above it need not be searched.
  const from = Math.max(0, Math.floor(n * (1 - 12 / Math.max(12, -dy))));
  for (let i = from; i <= n; i++) {
    const x = eye.x + (dx * i) / n, z = eye.z + (dz * i) / n;
    if (x < 0 || z < 0 || x >= SIZE || z >= SIZE) continue;
    const h = high(Math.floor(z) * SIZE + Math.floor(x));
    if (h > 0 && eye.y + (dy * i) / n <= floor(x, z) + h) return [Math.floor(x) + 0.5, Math.floor(z) + 0.5];
  }
  return null;
}

export function shapeLand(w: World): Land { const g = shaping(w); for (;;) { const s = g.next(); if (s.done) return s.value; } }

/** Works in short slices so a page can keep drawing while the land takes shape. */
export function* shaping(w: World): Generator<number, Land> {
  const seed = w.setup.seed * 31 + w.setup.map.length * 977;
  const { noise } = makeNoise(seed);
  const at = (x: number, y: number) => y * SPAN + x;
  const code = new Uint8Array(SPAN * SPAN);
  for (let y = 0; y < SPAN; y++) for (let x = 0; x < SPAN; x++) {
    const tx = x - RIM, ty = y - RIM, cx = Math.max(0, Math.min(SIZE - 1, tx)), cy = Math.max(0, Math.min(SIZE - 1, ty));
    const out = Math.max(cx - tx, tx - cx, cy - ty, ty - cy);
    let t = w.terrain[cy * SIZE + cx];
    if (out > 0) {
      const n = noise(x / 11, y / 11) + noise(x / 5, y / 5) * 0.4;
      // Rivers run on through the rim; everything else climbs into wild country.
      if (t !== T.water) t = out + n * 7 > 9 ? T.mountain : t === T.mountain || t === T.hill ? t : n > 0.22 ? T.forest : n < -0.35 ? T.hill : T.grass;
    }
    code[at(x, y)] = t;
  }
  const is = (...k: number[]) => { const m = new Uint8Array(code.length); for (let i = 0; i < m.length; i++) m[i] = k.includes(code[i]) ? 1 : 0; return m; };
  const wet = edges(is(T.water, T.ford), SPAN), deep = edges(is(T.water), SPAN), hill = edges(is(T.hill, T.mountain), SPAN), peak = edges(is(T.mountain), SPAN);
  yield 0.1;

  const height = new Float32Array(GRID * GRID);
  const sample = (f: Float32Array, u: number, v: number) => {
    const x = Math.max(0, Math.min(SPAN - 1.001, u - 0.5)), y = Math.max(0, Math.min(SPAN - 1.001, v - 0.5));
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, i = yi * SPAN + xi;
    return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) + (f[i + SPAN] * (1 - fx) + f[i + SPAN + 1] * fx) * fy;
  };
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const u = i / RES, v = j / RES;
      const wx = noise(u * 0.55 + 7, v * 0.55) * 0.5 + noise(u * 1.7, v * 1.7 + 3) * 0.2, wy = noise(u * 0.55, v * 0.55 + 31) * 0.5 + noise(u * 1.7 + 9, v * 1.7) * 0.2;
      const U = u + wx, V = v + wy, dw = sample(wet, U, V);
      const roll = noise(u * 0.055, v * 0.055 + 90) * 0.55 + noise(u * 0.16, v * 0.16) * 0.2 + noise(u * 0.8, v * 0.8) * 0.035;
      // Meadows lift gently away from the water.
      let h = 0.16 + smooth(0, 5, -dw) * 0.55 + roll * smooth(0, 4, -dw);
      const dh = sample(hill, U, V);
      if (dh > -1.2) {
        const k = smooth(-1.2, 3.4, dh);
        h += k * (1.7 + noise(u * 0.13 + 50, v * 0.13) * 0.7) + smooth(0, 1.6, dh) * (noise(u * 0.5, v * 0.5) * 0.24 + noise(u * 1.3, v * 1.3) * 0.08);
      }
      const dp = sample(peak, U, V);
      if (dp > -0.75) {
        // Benches of rock: each step a cliff with a green shelf on top.
        const big = 3.6 + noise(u * 0.09 + 11, v * 0.09) * 1.9 + smooth(1, 9, dp) * 7.5;
        const lift = smooth(-0.55, 5.8, dp + noise(u * 0.36, v * 0.36) * 0.85) * big + smooth(-0.6, 0.35, dp) * 1.15;
        const step = 2.05 + noise(u * 0.07, v * 0.07 + 5) * 0.6, q = lift / step + noise(u * 0.23 + 3, v * 0.23) * 0.42, f = fract(q);
        const bench = (Math.floor(q) + smooth(0.52, 0.94, f) * 0.86 + f * 0.14) * step;
        const ridge = 1 - Math.abs(noise(u * 0.42, v * 0.42 + 71));
        h += Math.max(0, mix(lift, bench, 0.86)) + smooth(0.2, 2, dp) * (ridge * ridge * 0.5 + noise(u * 1.9, v * 1.9) * 0.13 - 0.2);
      }
      if (dw > -0.9) {
        const dd = sample(deep, U, V);
        const bed = -0.12 - smooth(-0.35, 2.3, dd) * 1.25 - smooth(2, 9, dd) * 0.5 + noise(u * 0.9, v * 0.9) * 0.05;
        h = mix(h, bed, smooth(-0.62, 0.12, dw));
      }
      height[j * GRID + i] = h;
    }
    if (j % 24 === 0) yield 0.1 + (j / GRID) * 0.62;
  }

  // Open sky above each point, from a blurred copy: hollows and cliff feet go dark.
  const blur = (src: Float32Array, r: number) => {
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = r * 2 + 1;
    for (let y = 0; y < GRID; y++) { let s = 0; const o = y * GRID; for (let x = -r; x <= r; x++) s += src[o + Math.max(0, x)]; for (let x = 0; x < GRID; x++) { tmp[o + x] = s / n; s += src[o + Math.min(GRID - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; } }
    for (let x = 0; x < GRID; x++) { let s = 0; for (let y = -r; y <= r; y++) s += tmp[Math.max(0, y) * GRID + x]; for (let y = 0; y < GRID; y++) { out[y * GRID + x] = s / n; s += tmp[Math.min(GRID - 1, y + r + 1) * GRID + x] - tmp[Math.max(0, y - r) * GRID + x]; } }
    return out;
  };
  const near = blur(height, 3);
  yield 0.78;
  const wide = blur(height, 11);
  yield 0.84;
  const surface = new Uint8Array(GRID * GRID * 4);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const o = j * GRID + i, l = height[o - (i ? 1 : 0)], r = height[o + (i < GRID - 1 ? 1 : 0)], t = height[o - (j ? GRID : 0)], b = height[o + (j < GRID - 1 ? GRID : 0)];
      const nx = (l - r) * RES * 0.5, nz = (t - b) * RES * 0.5, k = 1 / Math.sqrt(nx * nx + nz * nz + 1);
      const open = 1 - Math.max(0, Math.min(0.75, (near[o] - height[o]) * 0.9 + (wide[o] - height[o]) * 0.3));
      surface[o * 4] = 127.5 + nx * k * 127; surface[o * 4 + 1] = 127.5 + nz * k * 127; surface[o * 4 + 2] = open * 255;
      surface[o * 4 + 3] = Math.max(0, Math.min(255, (1 - k) * 300));
    }
    if (j % 80 === 0) yield 0.84 + (j / GRID) * 0.15;
  }
  const cover = new Uint8Array(SPAN * SPAN * 4);
  for (let i = 0; i < code.length; i++) {
    const x = (i % SPAN) - RIM, y = Math.floor(i / SPAN) - RIM, n = x >= 0 && y >= 0 && x < SIZE && y < SIZE ? w.node[y * SIZE + x] : 0;
    cover[i * 4] = code[i] === T.forest ? 255 : 0; cover[i * 4 + 1] = code[i] === T.tall ? 255 : 0;
    cover[i * 4 + 2] = n === N.stone ? 255 : code[i] === T.ford ? 120 : 0; cover[i * 4 + 3] = n === N.iron ? 255 : 0;
  }
  return { key: landKey(w), height, surface, cover, code };
}

export const landKey = (w: World) => `${w.setup.seed}/${w.setup.map}/${SIZE}`;

/** A small painted relief seen from straight above: the overview map, the match preview, and the fallback without WebGL. */
export function relief(l: Land, px: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = cv.height = px;
  const c = cv.getContext("2d")!, img = c.createImageData(px, px);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const u = ((x + 0.5) / px) * SIZE, v = ((y + 0.5) / px) * SIZE, h = heightAt(l, u, v), o = Math.round((v + RIM) * RES) * GRID + Math.round((u + RIM) * RES);
    const nx = l.surface[o * 4] / 127.5 - 1, nz = l.surface[o * 4 + 1] / 127.5 - 1, open = l.surface[o * 4 + 2] / 255;
    const t = l.code[(Math.floor(v) + RIM) * SPAN + Math.floor(u) + RIM], steep = Math.sqrt(nx * nx + nz * nz);
    let r = 96 + h * 8, g = 112 + h * 6, b = 52 + h * 5;
    if (t === T.forest) { r = 44; g = 72; b = 34; } else if (t === T.tall) { r = 150; g = 138; b = 66; }
    const k = smooth(0.42, 0.7, steep); r = mix(r, 176, k); g = mix(g, 148, k); b = mix(b, 112, k);
    let light = 0.72 + (-nx * 0.62 - nz * 0.5) * 0.85;
    if (h < 0.02) { const d = smooth(0, 1.4, -h); r = mix(112, 26, d); g = mix(146, 66, d); b = mix(136, 92, d); light = 0.95; }
    const s = Math.max(0.25, light) * (0.55 + open * 0.45), i = (y * px + x) * 4;
    img.data[i] = r * s * 1.12; img.data[i + 1] = g * s * 1.04; img.data[i + 2] = b * s; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return cv;
}
