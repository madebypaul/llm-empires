import { SIZE } from "../../engine/rules.ts";
import { N, T, type World } from "../../engine/types.ts";

/** Baked ground resolution, in pixels per tile. */
export const G = 32;
const FIELD = 16;

const rnd = (x: number, y: number, s: number) => {
  let h = (x * 374761393 + y * 668265263 + s * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (x: number, y: number, s: number) => {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = rnd(xi, yi, s), b = rnd(xi + 1, yi, s), c = rnd(xi, yi + 1, s), d = rnd(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const GRASS: RGB = [124, 148, 88], GRASS2: RGB = [106, 133, 80], TALL: RGB = [160, 160, 84], WOOD: RGB = [70, 100, 68];
const HILL: RGB = [158, 152, 106], ROCK: RGB = [128, 130, 124], SAND: RGB = [205, 190, 146];
const WATER: RGB = [70, 134, 150], DEEP: RGB = [38, 92, 114], FORD: RGB = [150, 176, 160];

/** Paint the land once: soft organic edges, light from the north-west. */
export function paintGround(w: World): HTMLCanvasElement {
  const n = SIZE * FIELD;
  const cv = document.createElement("canvas");
  cv.width = cv.height = n;
  const c = cv.getContext("2d")!;
  const img = c.createImageData(n, n), px = img.data;

  // One smooth field per kind of ground, blurred a little so edges can wander.
  const layer = (test: (t: number) => number, passes: number) => {
    let a = Float32Array.from(w.terrain, test);
    for (let k = 0; k < passes; k++) {
      const b = new Float32Array(a.length);
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        let s = 0, m = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const X = Math.max(0, Math.min(SIZE - 1, x + i)), Y = Math.max(0, Math.min(SIZE - 1, y + j)), q = i || j ? (i && j ? 1 : 2) : 6;
          s += a[Y * SIZE + X] * q; m += q;
        }
        b[y * SIZE + x] = s / m;
      }
      a = b;
    }
    return a;
  };
  const at = (f: Float32Array, x: number, y: number) => {
    const X = Math.max(0, Math.min(SIZE - 1.001, x - 0.5)), Y = Math.max(0, Math.min(SIZE - 1.001, y - 0.5));
    const xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi, i = yi * SIZE + xi;
    const r = xi < SIZE - 1 ? 1 : 0, d = yi < SIZE - 1 ? SIZE : 0;
    return (f[i] * (1 - fx) + f[i + r] * fx) * (1 - fy) + (f[i + d] * (1 - fx) + f[i + d + r] * fx) * fy;
  };
  const wet = layer((t) => (t === T.water || t === T.ford ? 1 : 0), 1), deep = layer((t) => (t === T.water ? 1 : 0), 5);
  const ford = layer((t) => (t === T.ford ? 1 : 0), 1), tall = layer((t) => (t === T.tall ? 1 : 0), 1);
  const wood = layer((t) => (t === T.forest ? 1 : 0), 1), high = layer((t) => (t === T.hill ? 0.7 : t === T.mountain ? 1.3 : 0), 2);
  const rock = layer((t) => (t === T.mountain ? 1 : 0), 1);

  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i / FIELD, y = j / FIELD;
    const wx = x + (smooth(x * 1.4, y * 1.4, 3) - 0.5) * 0.9, wy = y + (smooth(x * 1.4, y * 1.4, 4) - 0.5) * 0.9;
    const speck = rnd(i, j, 9) - 0.5, patch = smooth(x / 5, y / 5, 1) * 0.65 + smooth(x / 1.7, y / 1.7, 2) * 0.35;
    let col = mix(GRASS, GRASS2, patch);
    const t = at(tall, wx, wy), f = at(wood, wx, wy), r = at(rock, wx, wy), q = at(wet, wx, wy);
    if (t > 0.42) col = mix(col, TALL, Math.min(1, (t - 0.42) * 6) * 0.85);
    if (f > 0.4) col = mix(col, WOOD, Math.min(1, (f - 0.4) * 5) * 0.9);
    const h = at(high, wx, wy);
    if (h > 0.18) {
      col = mix(col, HILL, Math.min(1, (h - 0.18) * 2.4));
      const slope = at(high, wx + 0.35, wy + 0.35) - at(high, wx - 0.35, wy - 0.35);
      col = mix(col, slope < 0 ? [236, 226, 176] : [62, 70, 52], Math.min(0.5, Math.abs(slope) * 1.25)) as RGB;
    }
    if (r > 0.42) col = mix(col, ROCK, Math.min(1, (r - 0.42) * 7));
    if (q > 0.5) {
      const d = at(deep, wx, wy);
      const band = Math.floor(Math.min(0.999, Math.max(0, (d - 0.32) * 1.6)) * 5) / 5;
      col = mix(WATER, DEEP, band);
      if (q < 0.6) col = mix([176, 208, 200], col, (q - 0.5) * 8);
      const g = at(ford, wx, wy);
      if (g > 0.35) col = mix(col, FORD, Math.min(1, (g - 0.35) * 4) * 0.85);
      const k = (j * n + i) * 4;
      px[k] = col[0] + speck * 3; px[k + 1] = col[1] + speck * 3; px[k + 2] = col[2] + speck * 3; px[k + 3] = 255;
      continue;
    }
    if (q > 0.36) col = mix(col, SAND, Math.min(1, (q - 0.36) * 9));
    const k = (j * n + i) * 4;
    px[k] = col[0] + speck * 9; px[k + 1] = col[1] + speck * 9; px[k + 2] = col[2] + speck * 8; px[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);

  const out = document.createElement("canvas");
  out.width = out.height = SIZE * G;
  const o = out.getContext("2d")!;
  o.imageSmoothingQuality = "high";
  o.drawImage(cv, 0, 0, out.width, out.height);
  dress(o, w);
  return out;
}

/** Brushwork that never changes: reeds, peaks, waves, stepping stones. */
function dress(c: CanvasRenderingContext2D, w: World) {
  c.lineCap = "round";
  c.lineJoin = "round";
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const t = w.terrain[y * SIZE + x], X = x * G, Y = y * G;
    if (t === T.tall) {
      for (let k = 0; k < 9; k++) {
        const bx = X + rnd(x, y, k) * G, by = Y + 6 + rnd(x, y, k + 20) * (G - 4), h = 7 + rnd(x, y, k + 40) * 7, lean = (rnd(x, y, k + 60) - 0.4) * 6;
        c.strokeStyle = k % 3 ? "rgba(104,110,48,.75)" : "rgba(222,212,132,.85)";
        c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(bx, by); c.quadraticCurveTo(bx, by - h * 0.6, bx + lean, by - h); c.stroke();
      }
    } else if (t === T.water) {
      if (rnd(x, y, 5) < 0.2) {
        const bx = X + rnd(x, y, 6) * 14, by = Y + rnd(x, y, 7) * G;
        c.strokeStyle = "rgba(198,226,222,.33)"; c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(bx, by); c.quadraticCurveTo(bx + 4, by - 4, bx + 8, by); c.quadraticCurveTo(bx + 12, by - 4, bx + 16, by); c.stroke();
      }
    } else if (t === T.ford) {
      for (let k = 0; k < 3; k++) {
        const bx = X + 5 + rnd(x, y, k) * 22, by = Y + 5 + rnd(x, y, k + 9) * 22, r = 2.5 + rnd(x, y, k + 18) * 2.6;
        c.fillStyle = "rgba(40,80,88,.4)"; c.beginPath(); c.ellipse(bx + 1, by + 2, r * 1.35, r, 0, 0, 7); c.fill();
        c.fillStyle = k ? "#c9c6b2" : "#aeb0a2"; c.beginPath(); c.ellipse(bx, by, r * 1.3, r * 0.9, 0, 0, 7); c.fill();
      }
    } else if (t === T.grass && rnd(x, y, 11) < 0.13) {
      const bx = X + rnd(x, y, 12) * G, by = Y + rnd(x, y, 13) * G;
      c.strokeStyle = "rgba(66,92,52,.5)"; c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(bx - 3, by); c.lineTo(bx - 4, by - 4); c.moveTo(bx, by); c.lineTo(bx, by - 6); c.moveTo(bx + 3, by); c.lineTo(bx + 4.5, by - 4); c.stroke();
    }
  }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    if (w.terrain[y * SIZE + x] !== T.mountain || rnd(x, y, 31) < 0.36) continue;
    const s = G * (0.85 + rnd(x, y, 32) * 0.75), bx = (x + 0.5 + (rnd(x, y, 33) - 0.5) * 0.5) * G, by = (y + 0.95) * G;
    const peak = by - s * 1.12, off = (rnd(x, y, 34) - 0.5) * s * 0.3;
    c.fillStyle = "rgba(30,42,40,.26)"; c.beginPath(); c.ellipse(bx + s * 0.18, by, s * 0.7, s * 0.2, 0, 0, 7); c.fill();
    c.fillStyle = "#b9b9ad"; c.beginPath(); c.moveTo(bx + off, peak); c.lineTo(bx - s * 0.62, by); c.lineTo(bx + s * 0.1, by); c.closePath(); c.fill();
    c.fillStyle = "#6d7674"; c.beginPath(); c.moveTo(bx + off, peak); c.lineTo(bx + s * 0.1, by); c.lineTo(bx + s * 0.62, by); c.closePath(); c.fill();
    c.fillStyle = "#edeee6"; c.beginPath(); c.moveTo(bx + off, peak); c.lineTo(bx + off - s * 0.2, peak + s * 0.36); c.lineTo(bx + off - s * 0.05, peak + s * 0.28); c.lineTo(bx + off + s * 0.06, peak + s * 0.42); c.lineTo(bx + off + s * 0.19, peak + s * 0.35); c.closePath(); c.fill();
    c.strokeStyle = "rgba(24,38,40,.7)"; c.lineWidth = 1.6; c.beginPath(); c.moveTo(bx - s * 0.62, by); c.lineTo(bx + off, peak); c.lineTo(bx + s * 0.62, by); c.stroke();
  }
}

/** The part of the ground that players change: trees felled, ore dug out, roads paved. */
export class Growth {
  readonly canvas = document.createElement("canvas");
  private c: CanvasRenderingContext2D;
  private node = new Uint8Array(SIZE * SIZE).fill(255);
  private road = new Uint8Array(SIZE * SIZE);

  constructor() {
    this.canvas.width = this.canvas.height = SIZE * G;
    this.c = this.canvas.getContext("2d")!;
  }

  sync(w: World) {
    const dirty = new Set<number>();
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (w.node[i] === this.node[i] && w.road[i] === this.road[i]) continue;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const x = (i % SIZE) + k, y = Math.floor(i / SIZE) + j;
        if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) dirty.add(y * SIZE + x);
      }
    }
    if (!dirty.size) return;
    this.node.set(w.node);
    this.road.set(w.road);
    const c = this.c, tiles = [...dirty].sort((a, b) => a - b);
    c.save();
    if (dirty.size < SIZE * SIZE) {
      c.beginPath();
      for (const i of tiles) c.rect((i % SIZE) * G, Math.floor(i / SIZE) * G, G, G);
      c.clip();
    }
    for (const i of tiles) c.clearRect((i % SIZE) * G, Math.floor(i / SIZE) * G, G, G);
    // Neighbours spill into dirty tiles, so redraw one ring further out.
    const draw = new Set<number>();
    for (const i of tiles) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const x = (i % SIZE) + k, y = Math.floor(i / SIZE) + j;
      if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) draw.add(y * SIZE + x);
    }
    const order = [...draw].sort((a, b) => a - b);
    for (const wide of [true, false]) for (const i of order) if (w.road[i]) this.paveTile(w, i, wide);
    for (const i of order) this.nodeTile(w, i);
    c.restore();
  }

  private paveTile(w: World, i: number, wide: boolean) {
    const c = this.c, x = i % SIZE, y = Math.floor(i / SIZE), X = (x + 0.5) * G, Y = (y + 0.5) * G;
    c.strokeStyle = wide ? "rgba(78,66,42,.75)" : "#d3c094";
    c.lineWidth = wide ? 15 : 11;
    c.lineCap = "round";
    c.beginPath(); c.moveTo(X, Y); c.lineTo(X + 0.1, Y);
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1], [-1, 0], [0, -1], [-1, -1], [1, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE || !w.road[ny * SIZE + nx]) continue;
      if (dx && dy && (w.road[y * SIZE + nx] || w.road[ny * SIZE + x])) continue;
      c.moveTo(X, Y); c.lineTo(X + dx * G * 0.5, Y + dy * G * 0.5);
    }
    c.stroke();
    if (!wide) for (let k = 0; k < 3; k++) { c.fillStyle = "rgba(110,92,58,.35)"; c.fillRect(X - 6 + rnd(x, y, k) * 10, Y - 5 + rnd(x, y, k + 5) * 9, 2.4, 1.8); }
  }

  private nodeTile(w: World, i: number) {
    const c = this.c, x = i % SIZE, y = Math.floor(i / SIZE), n = w.node[i], X = x * G, Y = y * G;
    if (n === N.wood) {
      for (let k = 0; k < 3; k++) {
        const bx = X + (0.2 + 0.3 * k + (rnd(x, y, k) - 0.5) * 0.24) * G, by = Y + (k === 1 ? 0.92 : 0.56 + rnd(x, y, k + 4) * 0.2) * G, r = G * (0.25 + rnd(x, y, k + 8) * 0.09);
        tree(c, bx, by, r, rnd(x, y, k + 12));
      }
    } else if (n === N.stone || n === N.iron) {
      const iron = n === N.iron;
      for (let k = 0; k < 3; k++) {
        const bx = X + (0.28 + k * 0.24) * G, by = Y + (k === 1 ? 0.8 : 0.58) * G, r = G * (0.2 + rnd(x, y, k) * 0.07);
        c.fillStyle = "rgba(24,38,36,.3)"; c.beginPath(); c.ellipse(bx + 2, by + 2, r * 1.15, r * 0.5, 0, 0, 7); c.fill();
        c.beginPath(); c.moveTo(bx - r, by); c.lineTo(bx - r * 0.75, by - r * 0.9); c.lineTo(bx - r * 0.05, by - r * 1.35); c.lineTo(bx + r * 0.8, by - r * 0.8); c.lineTo(bx + r, by); c.closePath();
        c.fillStyle = iron ? "#5a4b49" : "#a9aca6"; c.fill();
        c.beginPath(); c.moveTo(bx - r * 0.75, by - r * 0.9); c.lineTo(bx - r * 0.05, by - r * 1.35); c.lineTo(bx + r * 0.2, by - r * 0.6); c.lineTo(bx - r * 0.5, by - r * 0.35); c.closePath();
        c.fillStyle = iron ? "#8a6a5e" : "#d6d7cf"; c.fill();
        if (iron) { c.strokeStyle = "#d77a42"; c.lineWidth = 1.8; c.beginPath(); c.moveTo(bx - r * 0.1, by - r * 0.7); c.lineTo(bx + r * 0.35, by - r * 0.35); c.stroke(); }
      }
    } else if (n === N.berries) {
      const bx = X + G / 2, by = Y + G * 0.62;
      c.fillStyle = "rgba(24,38,36,.28)"; c.beginPath(); c.ellipse(bx + 2, by + 7, 13, 5, 0, 0, 7); c.fill();
      c.fillStyle = "#4b7442"; c.beginPath(); c.arc(bx - 6, by, 8, 0, 7); c.arc(bx + 6, by + 1, 8, 0, 7); c.arc(bx, by - 5, 9, 0, 7); c.fill();
      c.fillStyle = "#6b9656"; c.beginPath(); c.arc(bx - 3, by - 8, 5, 0, 7); c.fill();
      c.fillStyle = "#a02c5a";
      for (let k = 0; k < 7; k++) { c.beginPath(); c.arc(bx - 9 + rnd(x, y, k) * 18, by - 9 + rnd(x, y, k + 9) * 14, 1.9, 0, 7); c.fill(); }
    } else if (n === N.fish) {
      const bx = X + G * 0.5, by = Y + G * 0.5;
      c.strokeStyle = "rgba(220,240,234,.6)"; c.lineWidth = 1.5; c.beginPath(); c.ellipse(bx, by, 12, 6.5, 0, 0, 7); c.stroke();
      c.fillStyle = "rgba(226,240,232,.8)"; c.beginPath(); c.ellipse(bx - 1, by, 5.5, 2.4, 0, 0, 7); c.fill();
      c.beginPath(); c.moveTo(bx + 4, by); c.lineTo(bx + 9, by - 3); c.lineTo(bx + 9, by + 3); c.closePath(); c.fill();
    }
  }
}

function tree(c: CanvasRenderingContext2D, x: number, y: number, r: number, v: number) {
  c.fillStyle = "rgba(20,36,30,.32)"; c.beginPath(); c.ellipse(x + r * 0.3, y + r * 0.12, r * 1.02, r * 0.42, 0, 0, 7); c.fill();
  c.fillStyle = "#4b3a29"; c.fillRect(x - 1.3, y - r * 0.6, 2.6, r * 0.7);
  if (v < 0.4) {
    c.fillStyle = "#2d5344"; c.beginPath(); c.moveTo(x, y - r * 2.7); c.lineTo(x + r * 0.86, y - r * 0.3); c.lineTo(x - r * 0.86, y - r * 0.3); c.closePath(); c.fill();
    c.fillStyle = "#47745a"; c.beginPath(); c.moveTo(x, y - r * 2.7); c.lineTo(x - r * 0.86, y - r * 0.3); c.lineTo(x - r * 0.1, y - r * 0.5); c.closePath(); c.fill();
  } else {
    c.fillStyle = v < 0.7 ? "#365c3c" : "#456839"; c.beginPath(); c.arc(x, y - r * 1.25, r, 0, 7); c.fill();
    c.fillStyle = v < 0.7 ? "#547f4c" : "#6a8d47"; c.beginPath(); c.arc(x - r * 0.26, y - r * 1.5, r * 0.6, 0, 7); c.fill();
  }
}
