import * as THREE from "three";
import { makeNoise } from "./land.ts";

/** What grows here. The first five are trees, drawn as full models near by and as baked pictures from afar. */
export const KINDS = ["oak", "beech", "birch", "spruce", "pine", "bush"] as const;
export type Kind = (typeof KINDS)[number];
const CELLS = 4;
type V = THREE.Vector3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** One sheet of cut-outs: a spray of leaves, a spruce bough, tall grass, wild flowers. */
export function leafSheet(): THREE.DataTexture {
  const S = 512, cv = document.createElement("canvas"); cv.width = S * CELLS; cv.height = S;
  const c = cv.getContext("2d", { willReadFrequently: true })!, { rnd } = makeNoise(99), grey = (t: number) => { const v = Math.max(0, Math.min(255, t)) | 0; return `rgb(${v},${v},${v})`; };
  const leaf = (x: number, y: number, a: number, l: number, w: number, tone: number) => {
    c.save(); c.translate(x, y); c.rotate(a);
    c.fillStyle = grey(tone); c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(l * 0.2, -w, l * 0.7, -w * 0.9, l, 0); c.bezierCurveTo(l * 0.7, w * 0.9, l * 0.2, w, 0, 0); c.fill();
    c.fillStyle = grey(tone * 0.8); c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(l * 0.2, w, l * 0.7, w * 0.9, l, 0); c.closePath(); c.fill(); c.restore();
  };
  // Leaves on twigs that fork outward from the middle, with sky between them.
  c.lineCap = "round";
  for (let q = 0; q < 15; q++) {
    const a = (q / 15) * 6.283 + rnd() * 0.4, L = 120 + rnd() * 110; let x = S / 2 + (rnd() - 0.5) * 60, y = S / 2 + (rnd() - 0.5) * 60, d = a;
    for (let i = 0; i < 9; i++) {
      const nx = x + Math.cos(d) * (L / 9), ny = y + Math.sin(d) * (L / 9); c.strokeStyle = grey(52); c.lineWidth = 3.4 - i * 0.3; c.beginPath(); c.moveTo(x, y); c.lineTo(nx, ny); c.stroke(); x = nx; y = ny; d += (rnd() - 0.5) * 0.5;
      for (const s of [-1, 1]) for (let k = 0; k < 2; k++) leaf(x + (rnd() - 0.5) * 12, y + (rnd() - 0.5) * 12, d + s * (0.5 + rnd() * 0.9), 24 + rnd() * 14, 6.5 + rnd() * 3.5, 95 + rnd() * 125 + i * 5);
    }
    leaf(x, y, d, 32, 8, 215);
  }
  // A bough: one stem with fingers, every finger furred with needles.
  {
    const X = S * 1.5, fur = (x0: number, y0: number, x1: number, y1: number, l: number, tone: number) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2.1), a = Math.atan2(y1 - y0, x1 - x0); c.strokeStyle = grey(60); c.lineWidth = 3; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); for (let i = 0; i <= n; i++) for (const s of [-1, 1]) { const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, b = a + s * (0.6 + rnd() * 0.45), q = l * (0.75 + rnd() * 0.4) * (1 - t * 0.45); c.strokeStyle = grey(tone * (0.62 + rnd() * 0.6)); c.lineWidth = 2.1; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(b) * q, y + Math.sin(b) * q); c.stroke(); } };
    for (let i = 0; i < 15; i++) { const t = i / 15, y = S - 20 - t * (S - 60), w = (1 - t * 0.82) * 205 * (0.82 + rnd() * 0.25); for (const s of [-1, 1]) { const x1 = X + s * w, y1 = y - w * (0.55 + rnd() * 0.2); fur(X, y, x1, y1, 25, 120 + t * 70); if (w > 90) fur(X + s * w * 0.5, y - w * 0.3, X + s * w * 0.72, y - w * 0.95, 19, 150 + t * 50); } }
    fur(X, S - 6, X, 18, 25, 175);
  }
  for (let i = 0; i < 150; i++) {
    const x = S * 2.5 + (rnd() - 0.5) * 400, lean = (rnd() - 0.5) * 130, h = 150 + rnd() * rnd() * 340, tone = 70 + rnd() * 160, tx = x + lean, ty = S - h; c.fillStyle = grey(tone); c.beginPath(); c.moveTo(x - 3.4, S); c.quadraticCurveTo(x + lean * 0.2, S - h * 0.6, tx, ty); c.quadraticCurveTo(x + lean * 0.3 + 3, S - h * 0.6, x + 3.4, S); c.fill();
    if (i % 3 === 0) for (let k = 0; k < 9; k++) leaf(tx - lean * 0.02 * k, ty + k * 5.5, -1.57 + (k % 2 ? 0.5 : -0.5), 13, 3, tone * 1.25);
  }
  for (let i = 0; i < 46; i++) { const x = S * 3.5 + (rnd() - 0.5) * 380, h = 120 + rnd() * 250, lean = (rnd() - 0.5) * 70; c.strokeStyle = "rgb(70,92,34)"; c.lineWidth = 3; c.beginPath(); c.moveTo(x, S); c.quadraticCurveTo(x, S - h * 0.6, x + lean, S - h); c.stroke(); const [r, g, b] = [[214, 205, 186], [196, 152, 48], [150, 44, 32], [122, 96, 158]][Math.min(3, Math.floor(rnd() * rnd() * 4.4))]; for (let k = 0; k < 6; k++) { c.save(); c.translate(x + lean, S - h); c.rotate(k * 1.047 + i); c.fillStyle = `rgb(${r - k * 6},${g - k * 6},${b - k * 4})`; c.beginPath(); c.ellipse(8, 0, 8, 4.6, 0, 0, 6.3); c.fill(); c.restore(); } c.fillStyle = "rgb(120,88,30)"; c.beginPath(); c.arc(x + lean, S - h, 3.8, 0, 6.3); c.fill(); }
  // Grow colors under the transparent parts so shrunken copies keep no dark rim.
  const d = c.getImageData(0, 0, cv.width, S).data;
  for (let y = 0; y < S; y++) for (let x = 0; x < cv.width; x++) { const i = (y * cv.width + x) * 4; if (d[i + 3] < 10) { if (x < S * 3) d[i] = d[i + 1] = d[i + 2] = 150; else { d[i] = 96; d[i + 1] = 108; d[i + 2] = 52; } } }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), cv.width, S);
  t.flipY = false; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** Collects bark, leaf cards and stone into one mesh. aSheet: place on the sheet, what it is (0 bark, 1 leaf, 2 stone, 3 flower), how open to the sky. */
class Grow {
  pos: number[] = []; nor: number[] = []; sheet: number[] = []; private cards = 0;
  /** For a tree that stands farther off, only one leaf card in `every` is kept, and drawn larger to fill the gaps. */
  constructor(readonly rnd: () => number, private every = 1, private swell = 1) {}
  /** A flat card from its foot along `up`, `w` wide. */
  card(at: V, up: V, side: V, cell: number, what: number, n: (p: V) => V, shade: (p: V) => number) {
    if (this.cards++ % this.every) return; if (this.swell !== 1) { const k = this.swell; at = at.clone().addScaledVector(up, (1 - k) / 2); up = up.clone().multiplyScalar(k); side = side.clone().multiplyScalar(k); }
    const c = [at.clone().addScaledVector(side, -0.5), at.clone().addScaledVector(side, 0.5), at.clone().addScaledVector(side, 0.5).add(up), at.clone().addScaledVector(side, -0.5).add(up)], t = [[0.01, 0.99], [0.99, 0.99], [0.99, 0.01], [0.01, 0.01]];
    const N = c.map(n), H = c.map(shade); for (const i of [0, 1, 2, 0, 2, 3]) { this.pos.push(c[i].x, c[i].y, c[i].z); this.nor.push(N[i].x, N[i].y, N[i].z); this.sheet.push((t[i][0] + cell) / CELLS, t[i][1], what, H[i]); }
  }
  /** A limb through the given points, thinning from r0 to r1. */
  limb(path: V[], r0: number, r1: number, sides: number, shade: (p: V) => number, flare = 0) {
    if (this.every > 1) { if (r0 < 0.02) return; sides = Math.min(sides, r0 > 0.06 ? 5 : 3); }
    const ring = (i: number) => { const p = path[i], d = path[Math.min(path.length - 1, i + 1)].clone().sub(path[Math.max(0, i - 1)]).normalize(), u = new THREE.Vector3().crossVectors(d, Math.abs(d.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0)).normalize(), v = new THREE.Vector3().crossVectors(d, u), k = i / (path.length - 1), r = (r0 + (r1 - r0) * k) * (i ? 1 : 1 + flare); return Array.from({ length: sides + 1 }, (_, s) => { const a = (s / sides) * 6.2832, n = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a)); return { p: p.clone().addScaledVector(n, r * (1 + (i ? 0 : flare * 0.35 * Math.cos(a * 4)))), n }; }); };
    let a = ring(0); for (let i = 1; i < path.length; i++) { const b = ring(i); for (let s = 0; s < sides; s++) for (const q of [a[s], b[s], a[s + 1], a[s + 1], b[s], b[s + 1]]) { this.pos.push(q.p.x, q.p.y, q.p.z); this.nor.push(q.n.x, q.n.y, q.n.z); this.sheet.push(0, 0, 0, shade(q.p)); } a = b; }
  }
  geometry() { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3)); g.setAttribute("aSheet", new THREE.Float32BufferAttribute(this.sheet, 4)); return g; }
}

interface Crown { h: number; r: number; base: number; trunk: number; limbs: number; leaf: number; each: number; wander: number }
/** Trunk, limbs, branches, and leaf sprays where the branches end. */
function broad(o: Crown, seed: number, thin: boolean) {
  const { rnd } = makeNoise(seed), g = thin ? new Grow(rnd, 4, 1.85) : new Grow(rnd), mid = V(0, (o.h + o.base) / 2, 0), ry = (o.h - o.base) / 2, spots: V[] = [], w = () => (rnd() - 0.5) * 2;
  const open = (p: V) => { const q = p.clone().sub(mid), k = Math.min(1, Math.hypot(q.x / o.r, q.y / ry, q.z / o.r)), up = Math.max(0, Math.min(1, (p.y - o.base) / (o.h - o.base))); return Math.min(1, 0.16 + k * k * k * 0.5 + up * 0.36); };
  const dim = (p: V) => (p.y < o.base * 0.8 ? 0.75 : 0.42);
  const top = V(w() * o.wander, o.h * 0.72, w() * o.wander), stem = [0, 0.12, 0.35, 0.62, 1].map((k) => V(top.x * k * k + w() * 0.02 * k, top.y * k, top.z * k * k + w() * 0.02 * k));
  if (o.trunk) g.limb(stem, o.trunk, o.trunk * 0.3, 7, dim, 0.55);
  for (let i = 0; i < o.limbs; i++) {
    const k = i / (o.limbs - 1), a = i * 2.4 + rnd() * 0.5, el = -0.35 + k * 1.75 + w() * 0.15, end = V(Math.cos(a) * Math.cos(el) * o.r * 0.82, Math.sin(el) * ry * 0.84, Math.sin(a) * Math.cos(el) * o.r * 0.82).multiplyScalar(0.86 + rnd() * 0.22).add(mid), from = stem[2].clone().lerp(stem[4], Math.max(0, k * 0.95 - 0.02)), bow = from.clone().lerp(end, 0.5).add(V(w() * 0.06, -0.04 + w() * 0.05, w() * 0.06));
    if (o.trunk) g.limb([from, bow, end], o.trunk * (0.42 - k * 0.16), o.trunk * 0.1, 4, dim); spots.push(end);
    for (let j = 0; j < 3; j++) { const f = bow.clone().lerp(end, 0.2 + j * 0.3), d = end.clone().sub(mid).normalize().add(V(w(), w() * 0.7, w())).normalize(), t = f.clone().addScaledVector(d, o.r * (0.34 + rnd() * 0.2)); const q = t.clone().sub(mid), over = Math.hypot(q.x / o.r, q.y / ry, q.z / o.r); if (over > 0.96) t.copy(mid).addScaledVector(q, 0.96 / over); if (o.trunk) g.limb([f, t], o.trunk * 0.13, o.trunk * 0.05, 3, dim); spots.push(t); }
  }
  const cr = o.leaf * 0.62;
  for (const s of spots) for (let i = 0; i < o.each; i++) {
    const y = 1 - ((i + 0.5) / o.each) * 1.75, k = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.4 + s.x * 9, d = V(Math.cos(a) * k, y, Math.sin(a) * k), at = s.clone().addScaledVector(d, cr * (0.35 + rnd() * 1.05)), up = d.clone().multiplyScalar(0.5).add(V(w(), w(), w())).normalize(), side = new THREE.Vector3().crossVectors(up, V(w(), w(), w())).normalize(), L = o.leaf * (0.85 + rnd() * 0.4);
    g.card(at.clone().addScaledVector(up, -L / 2), up.multiplyScalar(L), side.multiplyScalar(L), 0, 1, (p) => p.clone().sub(s).multiplyScalar(0.62 / cr).add(p.clone().sub(at).multiplyScalar(1.1 / L)).add(p.clone().sub(mid).multiplyScalar(0.95 / o.r)).add(V(0, 0.22, 0)).normalize(), open);
  }
  return g.geometry();
}
/** A spire of drooping boughs. */
function spruce(seed: number, thin: boolean) {
  const { rnd } = makeNoise(seed), g = thin ? new Grow(rnd, 2, 1.12) : new Grow(rnd), h = 3.25, r = 0.72; g.limb([V(0, 0, 0), V(0, 0.4, 0), V(0.01, 1.8, 0), V(0, h * 0.97, 0)], 0.075, 0.008, 6, (p) => (p.y < 0.4 ? 0.7 : 0.35), 0.5);
  const tiers = 25; for (let t = 0; t < tiers; t++) { const k = t / (tiers - 1), y = 0.36 + k * (h - 0.46), L = (Math.pow(1 - k, 0.82) * r + 0.1) * (0.86 + rnd() * 0.26), n = Math.max(4, Math.round(8 - k * 4)); for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + t * 1.9 + rnd() * 0.4, out = V(Math.cos(a), 0, Math.sin(a)), drop = 0.42 - k * 0.62 + (rnd() - 0.5) * 0.2, l = L * (0.86 + rnd() * 0.3), up = out.clone().multiplyScalar(l * Math.cos(drop)).add(V(0, -l * Math.sin(drop), 0)), side = V(-out.z, (rnd() - 0.5) * 0.35, out.x).multiplyScalar(l * 0.86);
    const n1 = (p: V) => V(p.x, 0, p.z).normalize().multiplyScalar(0.75).add(V(0, 0.75, 0)).normalize(), sh = (p: V) => Math.min(1, 0.14 + (Math.hypot(p.x, p.z) / (r * (1 - k) + 0.12)) * 0.6 + k * 0.28), at = V(0, y, 0).addScaledVector(out, 0.015);
    g.card(at, up, side, 1, 1, n1, sh); g.card(at.clone().add(V(0, 0.015, 0)), up.clone().multiplyScalar(0.92), V(0, -l * 0.42, 0).addScaledVector(side, 0.25), 1, 1, n1, (p) => sh(p) * 0.82);
  } }
  return g.geometry();
}
/** A bare red trunk with flat plates of needles at the top. */
function pine(seed: number, thin: boolean) {
  const { rnd } = makeNoise(seed), g = thin ? new Grow(rnd, 3, 1.6) : new Grow(rnd), w = () => (rnd() - 0.5) * 2, h = 2.95, stem = [V(0, 0, 0), V(0.03, 0.5, 0.01), V(0.02, 1.3, 0.05), V(0.09, 2.1, 0.02), V(0.05, 2.75, 0)]; g.limb(stem, 0.075, 0.018, 6, () => 0.8, 0.4);
  for (let i = 0; i < 13; i++) { const k = i / 12, a = i * 2.4, from = stem[2].clone().lerp(stem[4], 0.1 + k * 0.88), L = (0.72 - k * 0.42) * (0.75 + rnd() * 0.4), end = from.clone().add(V(Math.cos(a) * L, 0.12 + k * 0.2, Math.sin(a) * L)); g.limb([from, from.clone().lerp(end, 0.5).add(V(0, -0.03, 0)), end], 0.022, 0.006, 3, () => 0.55);
    for (let j = 0; j < 11; j++) { const b = j * 2.4 + i, q = 0.28 * Math.sqrt(j / 11), at = end.clone().add(V(Math.cos(b) * q, w() * 0.05, Math.sin(b) * q)), d = V(Math.cos(b) * 0.8, 0.35 + rnd() * 0.6, Math.sin(b) * 0.8).normalize(), l = 0.27 + rnd() * 0.08; g.card(at, d.clone().multiplyScalar(l), new THREE.Vector3().crossVectors(d, V(w(), 0.6, w())).normalize().multiplyScalar(l * 0.95), 1, 1, (p) => p.clone().sub(end).multiplyScalar(2).add(V(0, 0.75, 0)).normalize(), (p) => Math.min(1, 0.42 + (p.y - end.y) * 1.9 + k * 0.25)); } }
  void h; return g.geometry();
}
export function shapeOf(kind: Kind, thin = false): THREE.BufferGeometry {
  if (kind === "oak") return broad({ h: 2.6, r: 1.02, base: 0.62, trunk: 0.115, limbs: 14, leaf: 0.36, each: 9, wander: 0.12 }, 5, thin);
  if (kind === "beech") return broad({ h: 3.05, r: 0.8, base: 0.78, trunk: 0.09, limbs: 14, leaf: 0.34, each: 9, wander: 0.08 }, 23, thin);
  if (kind === "birch") return broad({ h: 2.6, r: 0.55, base: 0.85, trunk: 0.05, limbs: 11, leaf: 0.27, each: 6, wander: 0.14 }, 41, thin);
  if (kind === "bush") return broad({ h: 0.56, r: 0.36, base: -0.12, trunk: 0, limbs: 9, leaf: 0.17, each: 7, wander: 0 }, 61, thin);
  return kind === "spruce" ? spruce(11, thin) : pine(31, thin);
}
export function grassShape(cell: 2 | 3): THREE.BufferGeometry {
  const g = new Grow(makeNoise(3).rnd); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI + 0.3; g.card(V(0, -0.03, 0), V(0, 0.5, 0), V(Math.cos(a) * 0.72, 0, Math.sin(a) * 0.72), cell, cell === 3 ? 3 : 1, () => V(0, 1, 0), () => 0.85); } return g.geometry();
}
/** Boulders lying together, and what is left where a tree was cut. */
export function rockShape(): THREE.BufferGeometry {
  const { rnd, noise } = makeNoise(77), g = new Grow(rnd);
  for (const [x, z, r] of [[0, 0, 0.3], [0.36, 0.14, 0.17], [-0.3, 0.22, 0.13], [0.1, -0.34, 0.1]]) { const s = new THREE.IcosahedronGeometry(1, r > 0.2 ? 2 : 1), p = s.attributes.position, q: V[] = []; for (let i = 0; i < p.count; i++) { const v = V(p.getX(i), p.getY(i), p.getZ(i)), k = 1 + noise(v.x * 1.1 + x * 9, v.z * 1.1 + v.y * 2) * 0.55 + noise(v.x * 3 + 4, v.y * 3 + v.z * 2) * 0.2 + noise(v.x * 8 + v.y * 3, v.z * 8 - v.y * 5) * 0.07; q.push(V(x + v.x * r * k, v.y * r * k * 0.72 + r * 0.32, z + v.z * r * k)); }
    for (let i = 0; i < q.length; i += 3) { const n = q[i + 1].clone().sub(q[i]).cross(q[i + 2].clone().sub(q[i])).normalize(); for (const v of [q[i], q[i + 1], q[i + 2]]) { g.pos.push(v.x, v.y, v.z); const m = n.clone().multiplyScalar(0.3).add(v.clone().sub(V(x, r * 0.3, z)).normalize().multiplyScalar(0.75)).normalize(); g.nor.push(m.x, m.y, m.z); g.sheet.push(0, 0, 2, Math.min(1, 0.45 + v.y / r)); } } }
  return g.geometry();
}
export function stumpShape(): THREE.BufferGeometry {
  const g = new Grow(makeNoise(8).rnd); g.limb([V(0, -0.05, 0), V(0, 0.08, 0), V(0.005, 0.17, 0)], 0.1, 0.075, 8, () => 0.8, 0.6);
  for (let s = 0; s < 8; s++) { const p = (k: number) => V(0.005 + Math.cos(k * 0.785) * 0.075, 0.17, Math.sin(k * 0.785) * 0.075); for (const v of [V(0.005, 0.175, 0), p(s + 1), p(s)]) { g.pos.push(v.x, v.y, v.z); g.nor.push(0, 1, 0); g.sheet.push(0, 0, 4, 1); } }
  g.limb([V(0.14, 0.04, 0.1), V(0.62, 0.05, 0.2)], 0.045, 0.036, 6, () => 0.8);
  return g.geometry();
}

export const YAWS = 8, PITCHES = [9, 34, 60].map((d) => (d * Math.PI) / 180), CELL = 176;
export interface Pictures { tone: THREE.WebGLRenderTarget; normal: THREE.WebGLRenderTarget; box: [number, number][] }
/** Photograph every kind from eight sides and three heights, so that a distant wood costs two triangles a tree. */
export function photograph(gl: THREE.WebGLRenderer, sheet: THREE.Texture, shapes: THREE.BufferGeometry[]): Pictures {
  const cols = YAWS, rows = PITCHES.length * shapes.length, scene = new THREE.Scene(), box: [number, number][] = [];
  const mk = (normal: boolean) => new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { s: { value: sheet } }, vertexShader: `attribute vec4 aSheet; varying vec4 vS; varying vec3 vN; void main() { vS = aSheet; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`, fragmentShader: `uniform sampler2D s; varying vec4 vS; varying vec3 vN; void main() { float leaf = step(0.5, vS.z), t = 0.5; if (leaf > 0.5) { vec4 l = texture2D(s, vS.xy); if (l.a < 0.4) discard; t = l.r; } gl_FragColor = ${normal ? "vec4(normalize(vN) * 0.5 + 0.5, 1.0)" : "vec4(t, vS.w, leaf, 1.0)"}; }` });
  const mats = [mk(false), mk(true)], all: THREE.Mesh[] = [];
  shapes.forEach((g, k) => {
    g.computeBoundingBox(); const b = g.boundingBox!, cy = (b.max.y + Math.max(0, b.min.y)) / 2; let R = 0; const p = g.attributes.position; for (let i = 0; i < p.count; i++) R = Math.max(R, Math.hypot(p.getX(i), p.getY(i) - cy, p.getZ(i))); R *= 0.985; box.push([cy, R]);
    PITCHES.forEach((el, j) => { for (let y = 0; y < YAWS; y++) { const m = new THREE.Mesh(g, mats[0]); m.matrixAutoUpdate = false; m.frustumCulled = false; m.matrix.makeTranslation(y + 0.5, k * PITCHES.length + j + 0.5, 0).multiply(new THREE.Matrix4().makeScale(0.485 / R, 0.485 / R, 0.485 / R)).multiply(new THREE.Matrix4().makeRotationX(el)).multiply(new THREE.Matrix4().makeRotationY((-y / YAWS) * Math.PI * 2)).multiply(new THREE.Matrix4().makeTranslation(0, -cy, 0)); scene.add(m); all.push(m); } });
  });
  const cam = new THREE.OrthographicCamera(0, cols, rows, 0, -5, 5), old = new THREE.Color(), oldA = gl.getClearAlpha(); gl.getClearColor(old);
  // Colors stay weighted by coverage over a clear black, so the shader can divide it out and leave no rim.
  const shoot = (m: THREE.ShaderMaterial) => { const rt = new THREE.WebGLRenderTarget(cols * CELL, rows * CELL, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 2 }); all.forEach((o) => { o.material = m; }); gl.setClearColor(0, 0); gl.setRenderTarget(rt); gl.clear(); gl.render(scene, cam); gl.setRenderTarget(null); return rt; };
  const tone = shoot(mats[0]), normal = shoot(mats[1]); gl.setClearColor(old, oldA); mats.forEach((m) => m.dispose());
  return { tone, normal, box };
}
