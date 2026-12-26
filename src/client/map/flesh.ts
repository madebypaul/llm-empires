import * as THREE from "three";

export type V3 = [number, number, number];

/** What a surface is made of. The shader in people.ts paints each one. */
export const P = { skin: 0, hair: 1, team: 2, cloth: 3, leather: 4, metal: 5, wood: 6, mail: 7, eye: 8, straw: 9, bark: 10, stone: 11 } as const;

/** The bones of a person, in the order the pose is written. Left is +x, forward is +z. */
export const B = { hips: 0, chest: 1, head: 2, armL: 3, foreL: 4, handL: 5, armR: 6, foreR: 7, handR: 8, legL: 9, shinL: 10, footL: 11, legR: 12, shinR: 13, footR: 14, free: 15 } as const;
export const BONES = 16;

/** Joints of a person one unit tall, standing with the arms at the sides. */
export const REST: V3[] = [
  [0, 0.525, 0], [0, 0.6, 0], [0, 0.858, -0.002],
  [0.107, 0.806, -0.006], [0.124, 0.656, -0.012], [0.13, 0.522, 0.004],
  [-0.107, 0.806, -0.006], [-0.124, 0.656, -0.012], [-0.13, 0.522, 0.004],
  [0.05, 0.508, 0], [0.054, 0.286, 0.006], [0.056, 0.06, -0.006],
  [-0.05, 0.508, 0], [-0.054, 0.286, 0.006], [-0.056, 0.06, -0.006],
  [0, 0, 0],
];
/** The middle of a closed fist, from its wrist. */
export const GRIP: V3 = [0, -0.046, 0.012];

const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const bell = (v: number, s: number) => Math.exp(-(v / s) * (v / s));
/** Cheap wrinkles: two sines are enough for cloth nobody sees from closer than an arm's length. */
const rough = (x: number, y: number, z: number) => Math.sin(x * 61 + z * 23) * Math.sin(y * 47 - x * 19) * 0.5 + Math.sin(z * 71 + y * 31) * Math.sin(x * 37 + z * 53) * 0.5;

/** One slice through a limb or a garment. */
export interface Slice { at: V3; r: [number, number]; /** Bones and how much the second one pulls. */ b: [number, number, number]; /** Changes the outline by angle, 0 at +x and a quarter turn at +z. */ f?: (a: number) => number; c?: string }

interface Look { m: number; c?: string; n?: number; /** Slices added between each two given ones. */ sub?: number; shut?: boolean | "top" | "bottom"; u?: V3; v?: V3; crumple?: number; paint?: (p: V3) => string | null; /** Bones by position instead of by slice. */ bones?: (p: V3) => [number, number, number] }

/** Collects smooth, skinned surfaces into one mesh. `q` thins the detail out for people farther away. */
export class Flesh {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = []; private loc: number[] = []; private mat: number[] = []; private bone: number[] = []; private idx: number[] = []; private parts = 0;
  constructor(readonly q = 1) {}

  private grid(rows: V3[][], look: Look, bones: (i: number, j: number, p: V3) => [number, number, number], colors: (i: number, j: number, p: V3) => THREE.Color, loop = true) {
    const base = this.pos.length / 3, h = rows.length, w = rows[0].length, seed = Math.abs(Math.sin(++this.parts * 91.7) * 437.5) % 1, along = rows.map(() => 0), a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 1; i < h; i++) { let s = 0; for (let j = 0; j < w; j++) s += Math.hypot(rows[i][j][0] - rows[i - 1][j][0], rows[i][j][1] - rows[i - 1][j][1], rows[i][j][2] - rows[i - 1][j][2]); along[i] = along[i - 1] + s / w; }
    // Slices may run either way along a limb; whichever it is, the surface has to face away from its own middle.
    let turned = 0; for (let i = 1; i < h; i++) { const mx = rows[i].reduce((s, v) => s + v[0], 0) / w, my = rows[i].reduce((s, v) => s + v[1], 0) / w, mz = rows[i].reduce((s, v) => s + v[2], 0) / w; for (let j = 1; j < w; j++) { const p = rows[i][j], l = rows[i][j - 1], o = rows[i - 1][j]; a.set(p[0] - l[0], p[1] - l[1], p[2] - l[2]); b.set(p[0] - o[0], p[1] - o[1], p[2] - o[2]); turned += n.crossVectors(a, b).dot(v.set(p[0] - mx, p[1] - my, p[2] - mz)); } }
    const out = turned < 0 ? -1 : 1;
    let girth = 0; for (const r of rows) { let s = 0; for (let j = 1; j < w; j++) s += Math.hypot(r[j][0] - r[j - 1][0], r[j][1] - r[j - 1][1], r[j][2] - r[j - 1][2]); girth = Math.max(girth, s); }
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      const p = rows[i][j], l = rows[i][loop ? (j + w - 2) % (w - 1) : Math.max(0, j - 1)], r = rows[i][loop ? (j + 1) % (w - 1) : Math.min(w - 1, j + 1)], up = rows[Math.max(0, i - 1)][j], dn = rows[Math.min(h - 1, i + 1)][j];
      a.set(r[0] - l[0], r[1] - l[1], r[2] - l[2]); b.set(dn[0] - up[0], dn[1] - up[1], dn[2] - up[2]); n.crossVectors(a, b).multiplyScalar(out);
      // Where a surface closes to a point its own slices give no direction, so take the way out from its neighbours.
      if (n.lengthSq() < 1e-14) { const o = rows[i ? i - 1 : 1], m = o.reduce((s, v) => [s[0] + v[0] / w, s[1] + v[1] / w, s[2] + v[2] / w] as V3, [0, 0, 0] as V3); n.set(p[0] - m[0], p[1] - m[1], p[2] - m[2]); if (n.lengthSq() < 1e-14) n.set(0, i ? -1 : 1, 0); }
      n.normalize(); const c = colors(i, j, p), k = bones(i, j, p);
      this.pos.push(...p); this.nor.push(n.x, n.y, n.z); this.col.push(c.r, c.g, c.b); this.loc.push((j / (w - 1)) * girth, -along[i], seed); this.mat.push(look.m); this.bone.push(...k);
      if (i && j) { const q = base + i * w + j; if (out > 0) this.idx.push(q - w - 1, q - w, q - 1, q - w, q, q - 1); else this.idx.push(q - w - 1, q - 1, q - w, q - w, q - 1, q); }
    }
  }

  /** A smooth skin over slices, from the top down. */
  loft(slices: Slice[], look: Look) {
    const n = Math.max(6, Math.round((look.n ?? 16) * (0.45 + 0.55 * this.q))), sub = Math.max(1, Math.round((look.sub ?? 3) * this.q)), U = look.u ?? [1, 0, 0], V = look.v ?? [0, 0, 1], list: Slice[] = [];
    const cm = (a: number, b: number, c: number, d: number, t: number) => { const m1 = (c - a) / 2, m2 = (d - b) / 2, t2 = t * t, t3 = t2 * t; return b * (2 * t3 - 3 * t2 + 1) + m1 * (t3 - 2 * t2 + t) + c * (3 * t2 - 2 * t3) + m2 * (t3 - t2); };
    slices.forEach((s, i) => {
      const next = slices[i + 1]; list.push(s); if (!next) return; const a = slices[Math.max(0, i - 1)], d = slices[Math.min(slices.length - 1, i + 2)];
      for (let k = 1; k < sub; k++) {
        const t = k / sub, mix = (f: (s: Slice) => number) => cm(f(a), f(s), f(next), f(d), t), same = s.b[0] === next.b[0] && s.b[1] === next.b[1];
        list.push({ at: [mix((o) => o.at[0]), mix((o) => o.at[1]), mix((o) => o.at[2])], r: [Math.max(0.0005, mix((o) => o.r[0])), Math.max(0.0005, mix((o) => o.r[1]))], b: same ? [s.b[0], s.b[1], s.b[2] + (next.b[2] - s.b[2]) * t] : t < 0.5 ? s.b : next.b, f: s.f || next.f ? (x) => (s.f?.(x) ?? 1) * (1 - t) + (next.f?.(x) ?? 1) * t : undefined, c: s.c });
      }
    });
    if (look.shut === true || look.shut === "top") list.unshift({ ...list[0], r: [0.0002, 0.0002] });
    if (look.shut === true || look.shut === "bottom") list.push({ ...list.at(-1)!, r: [0.0002, 0.0002] });
    const rows = list.map((s) => Array.from({ length: n + 1 }, (_, j): V3 => {
      const a = (j / n) * Math.PI * 2, k = s.f?.(a) ?? 1, x = Math.cos(a) * s.r[0] * k, z = Math.sin(a) * s.r[1] * k, p: V3 = [s.at[0] + U[0] * x + V[0] * z, s.at[1] + U[1] * x + V[1] * z, s.at[2] + U[2] * x + V[2] * z];
      if (look.crumple && j < n) { const w = 1 + rough(p[0], p[1], p[2]) * look.crumple; return [s.at[0] + (p[0] - s.at[0]) * w, s.at[1] + (p[1] - s.at[1]) * w, s.at[2] + (p[2] - s.at[2]) * w]; }
      return p;
    }));
    for (const r of rows) r[n] = [...r[0]];
    const main = new THREE.Color(look.c ?? "#ffffff");
    this.grid(rows, look, (i, _, p) => look.bones?.(p) ?? list[i].b, (i, _, p) => { const c = look.paint?.(p) ?? list[i].c; return c ? new THREE.Color(c) : main; });
    return this;
  }

  /** A ball pushed in and out by direction, for heads and everything worn on them. The front gets the finest mesh. */
  head(at: V3, r: V3, push: (x: number, y: number, z: number) => number | V3, look: Look & { tone?: (x: number, y: number, z: number) => string | null }, bone: [number, number, number] = [B.head, B.head, 0]) {
    const cols = Math.round(60 * (0.34 + 0.66 * this.q)), many = (n: number) => Math.max(2, Math.round(n * (0.3 + 0.7 * this.q))), lat: number[] = [], span = (a: number, b: number, n: number) => { for (let i = 0; i < n; i++) lat.push(a + ((b - a) * i) / n); };
    span(1.5707, 0.52, many(9)); span(0.52, -0.78, many(34)); span(-0.78, -1.5707, many(7)); lat.push(-1.5707);
    const dirs = lat.map((e) => Array.from({ length: cols + 1 }, (_, j): V3 => { const u = (j / cols) * Math.PI * 2, a = u - 0.62 * Math.sin(u); return [-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]; }));
    const main = new THREE.Color(look.c ?? "#ffffff");
    this.grid(dirs.map((row) => row.map(([x, y, z]): V3 => { const k = push(x, y, z); return typeof k === "number" ? [at[0] + x * r[0] * k, at[1] + y * r[1] * k, at[2] + z * r[2] * k] : [at[0] + k[0] * r[0], at[1] + k[1] * r[1], at[2] + k[2] * r[2]]; })), look, () => bone, (i, j) => { const c = look.tone?.(...dirs[i][j]); return c ? new THREE.Color(c) : main; });
    return this;
  }

  /** Any plain shape, fixed to one bone. */
  solid(geo: THREE.BufferGeometry, o: { m: number; c: string; at?: V3; rot?: V3; scale?: V3; b: number }) {
    const g = geo.index ? geo.toNonIndexed() : geo, m = new THREE.Matrix4().compose(new THREE.Vector3(...(o.at ?? [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.rot ?? [0, 0, 0]))), new THREE.Vector3(...(o.scale ?? [1, 1, 1]))), nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3(), n = new THREE.Vector3(), c = new THREE.Color(o.c), base = this.pos.length / 3, seed = Math.abs(Math.sin(++this.parts * 91.7) * 437.5) % 1, s = o.scale ?? [1, 1, 1];
    for (let i = 0; i < g.attributes.position.count; i++) {
      v.fromBufferAttribute(g.attributes.position as THREE.BufferAttribute, i); this.loc.push(v.x * s[0] + v.z * s[2], v.y * s[1], seed); v.applyMatrix4(m); n.fromBufferAttribute(g.attributes.normal as THREE.BufferAttribute, i).applyMatrix3(nm).normalize();
      this.pos.push(v.x, v.y, v.z); this.nor.push(n.x, n.y, n.z); this.mat.push(o.m); this.bone.push(o.b, o.b, 0); this.idx.push(base + i);
      // An eye needs to know which way it looks, so its color holds the direction from its middle.
      if (o.m === P.eye) this.col.push(n.x * 0.5 + 0.5, n.y * 0.5 + 0.5, n.z * 0.5 + 0.5); else this.col.push(c.r, c.g, c.b);
    }
    return this;
  }
  /** A straight rod from one point to another. */
  rod(a: V3, b: V3, r1: number, r2: number, o: { m: number; c: string; b: number }, n = 10) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), e = new THREE.Euler().setFromQuaternion(q);
    return this.solid(new THREE.CylinderGeometry(r2, r1, d.length(), Math.max(5, Math.round(n * (0.5 + 0.5 * this.q))), Math.max(1, Math.round(4 * this.q))), { ...o, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], rot: [e.x, e.y, e.z] });
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), f = (n: string, a: number[], k: number) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
    f("position", this.pos, 3); f("normal", this.nor, 3); f("aCol", this.col, 3); f("aLoc", this.loc, 3); f("aMat", this.mat, 1); f("aBone", this.bone, 3); g.setIndex(this.idx);
    return g;
  }
}

// ---- the shape of a head

const HEAD: V3 = [0, 0.934, 0.004], SKULL: V3 = [0.0505, 0.0705, 0.0605];

/** Bone and flesh of a face, by direction from the middle of the head. */
function face(x: number, y: number, z: number): V3 {
  const ax = Math.abs(x), front = smooth(0.05, 0.55, z);
  let k = 1;
  k += front * 0.215 * bell(x, 0.115 + 0.05 * smooth(0.1, -0.15, y)) * smooth(0.27, -0.13, y) * smooth(-0.255, -0.155, y);
  k += front * 0.05 * bell(ax - 0.135, 0.062) * bell(y + 0.16, 0.055);
  k += front * 0.05 * bell(y - 0.31, 0.085) * bell(ax - 0.27, 0.3);
  k -= front * 0.105 * bell(ax - 0.37, 0.17) * bell(y - 0.13, 0.115);
  k += front * 0.045 * bell(ax - 0.56, 0.19) * bell(y + 0.07, 0.15);
  k += front * 0.055 * bell(x, 0.235) * (bell(y + 0.415, 0.05) * (1 - 0.25 * bell(x, 0.05)) + 1.05 * bell(y + 0.53, 0.05)) - front * 0.05 * bell(x, 0.26) * bell(y + 0.472, 0.022);
  k -= front * 0.035 * bell(x, 0.2) * bell(y + 0.645, 0.05);
  k += front * 0.07 * bell(x, 0.24) * bell(y + 0.82, 0.13);
  // The jaw narrows toward the chin; the back of the skull is fuller above than below.
  const low = smooth(-0.1, -0.98, y), back = smooth(0.1, -0.9, z);
  return [x * k * (1 - low * 0.24 + 0.03 * bell(y + 0.35, 0.25)), y * k * (1 + low * 0.05), z * k * (1 + back * 0.1 * smooth(-0.5, 0.3, y) - back * low * 0.28) + low * 0.06];
}
const skinTone = (x: number, y: number, z: number): string | null => {
  const ax = Math.abs(x); if (z < 0.2) return "#f4e6df";
  const lips = bell(x, 0.2) * Math.max(bell(y + 0.42, 0.045), bell(y + 0.53, 0.05)), rosy = bell(ax - 0.5, 0.2) * bell(y + 0.16, 0.16) + bell(x, 0.12) * bell(y + 0.12, 0.08) * 0.8, shade = bell(ax - 0.37, 0.16) * bell(y - 0.1, 0.12), c = new THREE.Color("#fdf0ea");
  c.lerp(new THREE.Color("#b4605a"), Math.min(1, lips) * 0.75); c.lerp(new THREE.Color("#e8a08e"), rosy * 0.42); c.lerp(new THREE.Color("#a98478"), shade * 0.42); return `#${c.getHexString()}`;
};
/** Something worn over the skull: where the mask falls below zero it sinks under the skin and is not seen. */
const worn = (mask: (x: number, y: number, z: number) => number, thick: number, extra = (_x: number, _y: number, _z: number) => 0) => (x: number, y: number, z: number): V3 => { const f = face(x, y, z), m = smooth(-0.05, 0.12, mask(x, y, z)), k = 1 + (thick + extra(x, y, z)) * m - 0.055 * (1 - m); return [f[0] * k, f[1] * k, f[2] * k]; };
const oval = (x: number, y: number, z: number) => Math.hypot(x / 0.66, (y + 0.12) / 0.86) - 1 + (z < 0.1 ? 2 : 0);

function skull(f: Flesh) {
  f.head(HEAD, SKULL, face, { m: P.skin, tone: skinTone });
  for (const s of [1, -1]) {
    f.solid(new THREE.SphereGeometry(0.0107, 18, 14), { m: P.eye, c: "#ffffff", at: [s * 0.0192, 0.9435, 0.0482], b: B.head });
    f.solid(new THREE.SphereGeometry(0.0117, 18, 8, 0, Math.PI * 2, 0, 1.18), { m: P.skin, c: "#e2c4b6", at: [s * 0.0192, 0.9435, 0.0478], rot: [0.35, 0, s * -0.1], b: B.head });
    f.solid(new THREE.SphereGeometry(0.0114, 16, 6, 0, Math.PI * 2, Math.PI - 0.95, 0.95), { m: P.skin, c: "#e9cdc0", at: [s * 0.0192, 0.9435, 0.0478], rot: [-0.3, 0, 0], b: B.head });
    f.loft([{ at: [s * 0.009, 0.9572, 0.0615], r: [0.0022, 0.0018], b: [2, 2, 0] }, { at: [s * 0.02, 0.9605, 0.0585], r: [0.0033, 0.0026], b: [2, 2, 0] }, { at: [s * 0.0315, 0.9575, 0.0485], r: [0.0014, 0.0014], b: [2, 2, 0] }], { m: P.hair, n: 7, shut: true, u: [0, 1, 0], v: [0, 0, 1] });
    // An ear: a rim around a hollow.
    f.solid(new THREE.TorusGeometry(0.0098, 0.0036, 7, 14), { m: P.skin, c: "#f3d5c8", at: [s * 0.0508, 0.934, -0.002], rot: [0.05, s * 1.25, 0], scale: [0.78, 1.32, 1], b: B.head });
    f.solid(new THREE.SphereGeometry(0.0085, 10, 8), { m: P.skin, c: "#c98f7e", at: [s * 0.0488, 0.934, -0.002], scale: [0.3, 1.25, 0.8], b: B.head });
  }
  f.loft([{ at: [0, 0.895, -0.008], r: [0.034, 0.036], b: [B.chest, B.head, 1] }, { at: [0, 0.868, -0.01], r: [0.032, 0.034], b: [B.chest, B.head, 0.6] }, { at: [0, 0.838, -0.008], r: [0.038, 0.038], b: [B.chest, B.head, 0] }, { at: [0, 0.815, -0.004], r: [0.06, 0.05], b: [B.chest, B.head, 0] }], { m: P.skin, c: "#f1ddd3", n: 16 });
}

/** A hand closed around something, or hanging loosely. */
function hand(f: Flesh, s: 1 | -1) {
  const w = REST[s > 0 ? B.handL : B.handR], b = s > 0 ? B.handL : B.handR, k = (x: number, y: number, z: number): V3 => [w[0] + s * x, w[1] + y, w[2] + z], on: [number, number, number] = [b, b, 0], q = f.q;
  f.loft([{ at: k(0, 0.012, 0), r: [0.0125, 0.0155], b: [b - 1, b, 0.5] }, { at: k(0, -0.004, 0.001), r: [0.0122, 0.0165], b: on }, { at: k(0.001, -0.02, 0.005), r: [0.0125, 0.0215], b: on }, { at: k(0.002, -0.036, 0.009), r: [0.0112, 0.0225], b: on }, { at: k(0.001, -0.043, 0.01), r: [0.008, 0.019], b: on }], { m: P.skin, c: "#f6ded2", n: 12, shut: true });
  if (q < 0.7) { f.loft([{ at: k(0.004, -0.04, 0.011), r: [0.008, 0.021], b: on }, { at: k(0.001, -0.058, 0.012), r: [0.01, 0.021], b: on }, { at: k(-0.011, -0.058, 0.012), r: [0.007, 0.02], b: on }], { m: P.skin, c: "#efd0c2", n: 8, shut: true }); return; }
  for (let i = 0; i < 4; i++) {
    const z = 0.027 - i * 0.0112, len = [0.95, 1.05, 1, 0.84][i], r = 0.0056 - i * 0.0003, p: [number, number][] = [[0.004, -0.036], [0.0085, -0.05 * len - 0.002], [0.002, -0.0635 * len], [-0.0105, -0.0625 * len], [-0.0135, -0.053 * len], [-0.0105, -0.0465 * len]];
    f.loft(p.map(([x, y], n) => ({ at: k(x, y, z), r: [r * (n === 5 ? 0.72 : n === 1 ? 1.1 : 1), r] as [number, number], b: on })), { m: P.skin, c: "#f1d3c5", n: 7, sub: 2, shut: true, u: [s * 0.7, 0.7, 0] });
  }
  f.loft([{ at: k(-0.004, -0.012, 0.018), r: [0.0075, 0.0085], b: on }, { at: k(-0.01, -0.03, 0.031), r: [0.007, 0.0075], b: on }, { at: k(-0.0135, -0.047, 0.032), r: [0.0056, 0.006], b: on }, { at: k(-0.011, -0.058, 0.026), r: [0.0042, 0.0045], b: on }], { m: P.skin, c: "#f1d3c5", n: 7, sub: 2, shut: true });
}

function arm(f: Flesh, s: 1 | -1, o: { m: number; c: string; wide?: number; cuff?: string; long?: boolean }) {
  const a = s > 0 ? B.armL : B.armR, w = o.wide ?? 1, at = (t: number, x = 0, z = 0): V3 => { const j = REST[a], e = REST[a + 1], h = REST[a + 2], p = t < 1 ? [0, 1, 2].map((i) => j[i] + (e[i] - j[i]) * t) : [0, 1, 2].map((i) => e[i] + (h[i] - e[i]) * (t - 1)); return [p[0] + s * x, p[1], p[2] + z]; };
  const end = o.long === false ? 1.42 : 1.93;
  f.loft([
    { at: [s * 0.058, 0.812, -0.008], r: [0.014 * w, 0.026 * w], b: [B.chest, a, 0.05] }, { at: at(0, -0.012), r: [0.032 * w, 0.041 * w], b: [B.chest, a, 0.55] }, { at: at(0.28, 0.002), r: [0.0305 * w, 0.037 * w], b: [B.chest, a, 1] }, { at: at(0.62), r: [0.026 * w, 0.031 * w], b: [a, a + 1, 0] },
    { at: at(0.92, 0, -0.002), r: [0.0245 * w, 0.0275 * w], b: [a, a + 1, 0.34] }, { at: at(1.06, 0, -0.002), r: [0.0245 * w, 0.0275 * w], b: [a, a + 1, 0.72] }, { at: at(1.3), r: [0.0235 * w, 0.0265 * w], b: [a, a + 1, 1] }, { at: at(end - 0.06), r: [0.0195 * w, 0.0215 * w], b: [a, a + 1, 1] }, { at: at(end), r: [0.0215 * w, 0.0235 * w], b: [a, a + 1, 1], c: o.cuff }, { at: at(end + 0.005), r: [0.015, 0.017], b: [a, a + 1, 1], c: o.cuff },
  ], { m: o.m, c: o.c, n: 16, crumple: 0.05 });
  if (o.long === false) f.loft([{ at: at(1.3), r: [0.018, 0.0205], b: [a, a + 1, 1] }, { at: at(1.55), r: [0.0175, 0.02], b: [a, a + 1, 1] }, { at: at(1.98), r: [0.0122, 0.0152], b: [a, a + 1, 1] }], { m: P.skin, c: "#f3dccf", n: 12 });
}

function leg(f: Flesh, s: 1 | -1, o: { m: number; c: string; boot: string; high?: number; wrap?: string; plate?: boolean }) {
  const l = s > 0 ? B.legL : B.legR, x = s * 0.052, top = o.high ?? 0.2;
  f.loft([
    { at: [s * 0.04, 0.54, -0.002], r: [0.052, 0.062], b: [B.hips, l, 0] }, { at: [s * 0.048, 0.49, 0], r: [0.049, 0.057], b: [B.hips, l, 0.6] }, { at: [x, 0.42, 0.002], r: [0.043, 0.048], b: [B.hips, l, 1] }, { at: [x, 0.33, 0.004], r: [0.034, 0.037], b: [l, l + 1, 0.06] },
    { at: [s * 0.054, 0.286, 0.008], r: [0.03, 0.034], b: [l, l + 1, 0.5] }, { at: [s * 0.055, 0.245, 0.002], r: [0.0295, 0.033], b: [l, l + 1, 0.95] }, { at: [s * 0.056, 0.19, -0.004], r: [0.0305, 0.034], b: [l, l + 1, 1] }, { at: [s * 0.056, 0.1, -0.005], r: [0.022, 0.025], b: [l, l + 1, 1] },
  ], { m: o.m, c: o.c, n: 16, crumple: 0.045 });
  const b = l + 1, ft = l + 2;
  // The shaft of the boot, then the foot from heel to toe.
  f.loft([{ at: [s * 0.056, top + 0.004, -0.003], r: [0.031, 0.034], b: [b, ft, 0] }, { at: [s * 0.056, top - 0.006, -0.003], r: [0.0355, 0.0385], b: [b, ft, 0] }, { at: [s * 0.056, top * 0.62, -0.005], r: [0.0305, 0.034], b: [b, ft, 0] }, { at: [s * 0.056, 0.085, -0.005], r: [0.0265, 0.031], b: [b, ft, 0.3] }, { at: [s * 0.057, 0.045, -0.002], r: [0.0265, 0.036], b: [b, ft, 1] }, { at: [s * 0.057, 0.018, 0], r: [0.0255, 0.036], b: [b, ft, 1] }], { m: o.plate ? P.metal : P.leather, c: o.boot, n: 16, crumple: o.plate ? 0 : 0.05 });
  const flat = (a: number) => (Math.sin(a) < 0 ? 1 - 0.42 * Math.sin(a) ** 2 : 1), all: [number, number, number] = [b, ft, 1];
  f.loft([{ at: [s * 0.057, 0.026, -0.04], r: [0.018, 0.022], b: all, f: flat }, { at: [s * 0.057, 0.032, -0.022], r: [0.0265, 0.032], b: all, f: flat }, { at: [s * 0.058, 0.035, 0.018], r: [0.026, 0.036], b: all, f: flat }, { at: [s * 0.06, 0.027, 0.055], r: [0.0285, 0.0265], b: all, f: flat }, { at: [s * 0.062, 0.0215, 0.088], r: [0.0265, 0.0195], b: all, f: flat }, { at: [s * 0.062, 0.018, 0.106], r: [0.017, 0.013], b: all, f: flat }], { m: o.plate ? P.metal : P.leather, c: o.boot, n: 14, shut: true, u: [1, 0, 0], v: [0, 1, 0] });
  f.loft([{ at: [s * 0.057, 0.0055, -0.046], r: [0.017, 0.0055], b: all }, { at: [s * 0.057, 0.0055, -0.02], r: [0.028, 0.0062], b: all }, { at: [s * 0.058, 0.0055, 0.02], r: [0.0265, 0.0062], b: all }, { at: [s * 0.061, 0.0055, 0.06], r: [0.031, 0.0062], b: all }, { at: [s * 0.062, 0.0055, 0.092], r: [0.028, 0.0062], b: all }, { at: [s * 0.062, 0.0065, 0.112], r: [0.015, 0.0055], b: all }], { m: P.leather, c: "#2b1f17", n: 12, shut: true, u: [1, 0, 0], v: [0, 1, 0] });
  if (o.wrap) for (let i = 0; i < 5; i++) f.solid(new THREE.TorusGeometry(0.0335 - i * 0.0015, 0.0028, 5, 18), { m: P.leather, c: o.wrap, at: [s * 0.056, 0.115 + i * 0.024, -0.004], rot: [Math.PI / 2 + (i % 2 ? 0.2 : -0.2), 0, 0], scale: [1, 1.1, 1], b });
}

/** How a skirt or the tail of a tunic follows the legs under it. */
const drape = (top: number, low: number) => (p: V3): [number, number, number] => [B.hips, p[0] >= 0 ? B.legL : B.legR, smooth(top, Math.max(low, 0.34), p[1]) * 0.86 * smooth(0, 0.035, Math.abs(p[0]))];
const hem = (n: number, d: number) => (a: number) => 1 + d * Math.sin(a * n) + d * 0.5 * Math.sin(a * (n + 3) + 1);

/** The body of a garment, from the collar to the waist and on to its hem. */
function coat(f: Flesh, o: { m: number; c: string; to: number; flare?: number; wide?: number; neck?: number; folds?: number; breast?: number; paint?: (p: V3) => string | null }) {
  const w = o.wide ?? 1, k = o.flare ?? 1, d = o.folds ?? 0.035, h = 0.555 - o.to, C: [number, number, number] = [B.hips, B.chest, 1], bust = (n: number) => (a: number) => 1 + (o.breast ?? 0) * n * Math.max(0, Math.sin(a)) * (1 - 0.35 * bell(Math.cos(a), 0.22));
  f.loft([
    { at: [0, 0.853, -0.004], r: [0.043 * (o.neck ?? 1), 0.043 * (o.neck ?? 1)], b: C }, { at: [0, 0.842, -0.004], r: [0.053, 0.048], b: C }, { at: [0, 0.822, -0.006], r: [0.088 * w, 0.056 * w], b: C }, { at: [0, 0.79, -0.004], r: [0.107 * w, 0.0665 * w], b: C }, { at: [0, 0.735, 0.002], r: [0.105 * w, 0.0735 * w], b: C, f: bust(1) }, { at: [0, 0.67, 0.002], r: [0.095 * w, 0.0695 * w], b: C, f: bust(0.55) },
    { at: [0, 0.615, 0], r: [0.0855 * w, 0.0645 * w], b: [B.hips, B.chest, 0.7] }, { at: [0, 0.58, 0], r: [0.0835 * w, 0.0645 * w], b: [B.hips, B.chest, 0.2] },
  ], { m: o.m, c: o.c, n: 28, crumple: 0.02, paint: o.paint });
  f.loft([{ at: [0, 0.59, 0], r: [0.082 * w, 0.0635 * w], b: [0, 0, 0] }, { at: [0, 0.575, 0], r: [0.0865 * w, 0.067 * w], b: [0, 0, 0] }, { at: [0, 0.555 - h * 0.3, 0], r: [0.098 * w, 0.079 * w], b: [0, 0, 0], f: hem(7, d * 0.4) }, { at: [0, 0.555 - h * 0.65, 0.001], r: [0.106 * w * (1 + (k - 1) * 0.5), 0.09 * w * (1 + (k - 1) * 0.6)], b: [0, 0, 0], f: hem(7, d * 0.8) }, { at: [0, o.to, 0.002], r: [0.112 * w * k, 0.097 * w * k], b: [0, 0, 0], f: hem(7, d) }, { at: [0, o.to + 0.002, 0.002], r: [0.106 * w * k, 0.091 * w * k], b: [0, 0, 0], f: hem(7, d) }, { at: [0, 0.54, 0.001], r: [0.07 * w, 0.055 * w], b: [0, 0, 0] }], { m: o.m, c: o.c, n: 34, bones: drape(0.56, o.to), paint: o.paint });
}
function belt(f: Flesh, w: number, c: string, extras = true) {
  const r = (k: number): [number, number] => [0.0855 * w * k, 0.0662 * w * k], b: [number, number, number] = [B.hips, B.chest, 0.15];
  f.loft([{ at: [0, 0.594, 0], r: r(0.98), b }, { at: [0, 0.592, 0], r: r(1.045), b }, { at: [0, 0.572, 0], r: r(1.055), b }, { at: [0, 0.569, 0], r: r(0.99), b }], { m: P.leather, c, n: 28, sub: 1 });
  f.solid(new THREE.TorusGeometry(0.0125, 0.0024, 5, 4), { m: P.metal, c: "#b6924e", at: [0.004, 0.582, 0.0715 * w], rot: [0, 0, Math.PI / 4], b: B.hips }); f.solid(new THREE.BoxGeometry(0.011, 0.042, 0.004), { m: P.leather, c, at: [-0.012, 0.557, 0.0715 * w], rot: [0.12, 0, 0.18], b: B.hips });
  if (!extras) return;
  f.loft([{ at: [-0.062, 0.573, 0.053], r: [0.017, 0.008], b: [0, 0, 0] }, { at: [-0.063, 0.553, 0.056], r: [0.0225, 0.0135], b: [0, 0, 0] }, { at: [-0.064, 0.527, 0.056], r: [0.0215, 0.0145], b: [0, 0, 0] }, { at: [-0.064, 0.515, 0.055], r: [0.012, 0.009], b: [0, 0, 0] }], { m: P.leather, c: "#6b4a2e", n: 12, shut: true, crumple: 0.08 });
}

// ---- whole people and what they wear and carry. Every piece shares the pose of its owner.

const LEATHER = "#5a3f2a", TOOLWOOD = "#7d6243", STEEL = "#aab0b5";
/** Along a shaft held in the right fist: how far forward of the hand, and aside. */
const held = (d: number, x = 0, y = 0): V3 => { const w = REST[B.handR]; return [w[0] + x, w[1] + GRIP[1] + y, w[2] + GRIP[2] + d]; };
const heldL = (d: number, x = 0, y = 0): V3 => { const w = REST[B.handL]; return [w[0] + x, w[1] + GRIP[1] + y, w[2] + GRIP[2] + d]; };
const plate = (f: Flesh, pts: [number, number][], t: number, o: { m: number; c: string; at: V3; rot?: V3; b: number }) => { const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))); const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: true, bevelThickness: t * 0.45, bevelSize: t * 0.5, bevelSegments: 1, steps: 1, curveSegments: 4 }); g.translate(0, 0, -t / 2); return f.solid(g, o); };

export const PEOPLE: Record<string, (f: Flesh) => void> = {
  man(f) {
    skull(f); hand(f, 1); hand(f, -1);
    for (const s of [1, -1] as const) { arm(f, s, { m: P.cloth, c: "#b8aa8c", cuff: "#a39475", wide: 1.02 }); leg(f, s, { m: P.cloth, c: "#5b4a38", boot: "#4a3323", wrap: "#75603f" }); }
    // Undyed shirt at the neck, the colors of the empire over it.
    f.loft([{ at: [0, 0.862, -0.006], r: [0.0405, 0.041], b: [B.chest, B.head, 0.15] }, { at: [0, 0.853, -0.004], r: [0.049, 0.047], b: [B.chest, B.chest, 0] }, { at: [0, 0.832, 0], r: [0.066, 0.055], b: [B.chest, B.chest, 0] }], { m: P.cloth, c: "#c3b597", n: 22, crumple: 0.05 });
    coat(f, { m: P.team, c: "#ffffff", to: 0.4, neck: 1.25, folds: 0.045, flare: 1.04 }); belt(f, 1.02, LEATHER);
  },
  woman(f) {
    skull(f); hand(f, 1); hand(f, -1);
    for (const s of [1, -1] as const) { arm(f, s, { m: P.cloth, c: "#c9bda3", cuff: "#b3a586", wide: 0.9 }); leg(f, s, { m: P.cloth, c: "#6b5a48", boot: "#4f3727", high: 0.13 }); }
    f.loft([{ at: [0, 0.853, -0.004], r: [0.046, 0.045], b: [B.chest, B.chest, 0] }, { at: [0, 0.832, 0], r: [0.066, 0.054], b: [B.chest, B.chest, 0] }], { m: P.cloth, c: "#d0c5ac", n: 22, crumple: 0.05 });
    coat(f, { m: P.team, c: "#ffffff", to: 0.115, wide: 0.92, neck: 1.35, folds: 0.075, flare: 1.42, breast: 0.13 }); belt(f, 0.94, "#6a4c33", false);
    // An apron of plain linen.
    f.loft([{ at: [0, 0.575, 0.006], r: [0.071, 0.0615], b: [0, 0, 0] }, { at: [0, 0.5, 0.01], r: [0.084, 0.08], b: [0, 0, 0] }, { at: [0, 0.38, 0.012], r: [0.1, 0.0975], b: [0, 0, 0] }, { at: [0, 0.255, 0.012], r: [0.112, 0.114], b: [0, 0, 0] }].map((s) => ({ ...s, b: [0, 0, 0] as [number, number, number], r: s.r as [number, number], at: s.at as V3, f: (a: number) => (Math.sin(a) > 0.42 ? 1.035 + 0.05 * Math.sin(a * 7) * smooth(0.55, 0.3, s.at[1]) : 0.8) })), { m: P.cloth, c: "#cfc6b0", n: 40, bones: drape(0.56, 0.115) });
  },
  soldier(f) {
    skull(f); hand(f, 1); hand(f, -1);
    for (const s of [1, -1] as const) { arm(f, s, { m: P.mail, c: "#8a9096", wide: 1.13 }); leg(f, s, { m: P.mail, c: "#7f858b", boot: "#3f3026", high: 0.19 }); f.loft([{ at: [s * 0.056, 0.315, 0.012], r: [0.02, 0.028], b: [s > 0 ? B.shinL : B.shinR, 0, 0] }, { at: [s * 0.055, 0.286, 0.014], r: [0.034, 0.036], b: [s > 0 ? B.shinL : B.shinR, 0, 0] }, { at: [s * 0.055, 0.255, 0.012], r: [0.024, 0.03], b: [s > 0 ? B.shinL : B.shinR, 0, 0] }], { m: P.leather, c: "#4a3727", n: 12, shut: true }); }
    // Mail below, padded edge, and a surcoat in the colors of the empire.
    f.loft([{ at: [0, 0.5, 0], r: [0.1, 0.082], b: [0, 0, 0] }, { at: [0, 0.4, 0.002], r: [0.107, 0.092], b: [0, 0, 0], f: hem(7, 0.03) }, { at: [0, 0.345, 0.002], r: [0.115, 0.101], b: [0, 0, 0], f: hem(7, 0.045) }, { at: [0, 0.348, 0.002], r: [0.108, 0.094], b: [0, 0, 0], f: hem(7, 0.045) }], { m: P.mail, c: "#8a9096", n: 34, bones: drape(0.56, 0.372) });
    coat(f, { m: P.team, c: "#ffffff", to: 0.372, wide: 1.1, neck: 1.15, folds: 0.05, flare: 1.03 }); belt(f, 1.12, "#3d2b1e", false);
    f.rod([0.092, 0.56, 0.02], [0.118, 0.27, -0.09], 0.0115, 0.008, { m: P.leather, c: "#33241a", b: B.hips }); f.rod([0.0905, 0.575, 0.026], [0.084, 0.635, 0.05], 0.0055, 0.006, { m: P.leather, c: "#523722", b: B.hips }); f.solid(new THREE.BoxGeometry(0.012, 0.01, 0.075), { m: P.metal, c: "#9aa0a5", at: [0.091, 0.572, 0.024], rot: [0.4, 0, 0], b: B.hips }); f.solid(new THREE.SphereGeometry(0.0095, 10, 8), { m: P.metal, c: "#b59a56", at: [0.0835, 0.641, 0.0525], b: B.hips });
  },
  ranger(f) {
    skull(f); hand(f, 1); hand(f, -1);
    for (const s of [1, -1] as const) { arm(f, s, { m: P.cloth, c: "#6f6a4c", cuff: "#4b3726", wide: 1 }); leg(f, s, { m: P.cloth, c: "#4b4433", boot: "#443022", high: 0.235 }); const b = s > 0 ? B.foreL : B.foreR, x = s * 0.127; f.loft([{ at: [x, 0.62, -0.009], r: [0.0262, 0.029], b: [b, b, 0] }, { at: [x, 0.545, 0], r: [0.0215, 0.0238], b: [b, b, 0] }], { m: P.leather, c: "#5c412b", n: 14 }); }
    coat(f, { m: P.team, c: "#ffffff", to: 0.415, neck: 1.1, folds: 0.045, wide: 1.01 });
    // A leather jerkin, laced down the front.
    f.loft([{ at: [0, 0.815, -0.005], r: [0.094, 0.0605], b: [B.hips, B.chest, 1] }, { at: [0, 0.785, -0.003], r: [0.11, 0.07], b: [B.hips, B.chest, 1] }, { at: [0, 0.73, 0.002], r: [0.1085, 0.0775], b: [B.hips, B.chest, 1] }, { at: [0, 0.66, 0.002], r: [0.0975, 0.0725], b: [B.hips, B.chest, 0.95] }, { at: [0, 0.6, 0], r: [0.0885, 0.068], b: [B.hips, B.chest, 0.4] }, { at: [0, 0.545, 0], r: [0.1, 0.0805], b: [0, 0, 0] }, { at: [0, 0.5, 0], r: [0.107, 0.089], b: [0, 0, 0] }], { m: P.leather, c: "#6a4d33", n: 28 });
    for (let i = 0; i < 6; i++) f.rod([-0.011, 0.625 + i * 0.03, 0.0735 + bell(i - 3.2, 2) * 0.0065], [0.011, 0.64 + i * 0.03, 0.0735 + bell(i - 3.2, 2) * 0.0065], 0.0016, 0.0016, { m: P.cloth, c: "#cbbd9d", b: B.chest }, 5);
    belt(f, 1.07, "#3b2a1d"); f.rod([-0.075, 0.82, 0.03], [0.09, 0.62, 0.052], 0.006, 0.006, { m: P.leather, c: "#3b2a1d", b: B.chest }, 6);
  },

  hair(f) { f.head(HEAD, SKULL, worn((x, y, z) => (z > 0 ? y - 0.6 + 0.35 * smooth(0.45, 0.8, Math.abs(x)) + 0.05 * Math.sin(x * 9) : y + 0.12 + 0.55 * smooth(0, -0.6, z)), 0.085, (x, y, z) => 0.03 * Math.sin(x * 14 + y * 5) * Math.sin(z * 11 - y * 6)), { m: P.hair, sub: 1 }); },
  beard(f) { f.head(HEAD, SKULL, worn((x, y, z) => (z < 0.12 ? -1 : Math.max(-0.3 - y - 0.5 * smooth(0.55, 0.2, Math.abs(x)) * smooth(-0.62, -0.4, y), 0.09 - Math.abs(y + 0.335) - Math.max(0, Math.abs(x) - 0.3) * 0.4) - 0.9 * bell(x, 0.19) * bell(y + 0.48, 0.05)), 0.1, (x, y) => 0.14 * smooth(-0.6, -0.95, y) * bell(x, 0.4) + 0.025 * Math.sin(x * 23 + y * 6)), { m: P.hair }); },
  locks(f) {
    f.head(HEAD, SKULL, worn((x, y, z) => (z > 0.05 ? y - 0.5 + 0.5 * smooth(0.25, 0.75, Math.abs(x)) : y + 0.75), 0.1, (x, _, z) => 0.025 * Math.sin(x * 16 + z * 9)), { m: P.hair });
    f.loft([{ at: [0.012, 0.9, -0.056], r: [0.02, 0.016], b: [B.head, B.chest, 0] }, { at: [0.022, 0.86, -0.068], r: [0.0165, 0.0145], b: [B.head, B.chest, 0.5] }, { at: [0.03, 0.8, -0.078], r: [0.0165, 0.0145], b: [B.chest, B.chest, 0] }, { at: [0.034, 0.73, -0.084], r: [0.015, 0.0135], b: [B.chest, B.chest, 0] }, { at: [0.034, 0.68, -0.08], r: [0.0115, 0.0105], b: [B.chest, B.chest, 0] }, { at: [0.034, 0.655, -0.078], r: [0.0065, 0.0065], b: [B.chest, B.chest, 0] }].map((s, i) => ({ ...s, at: s.at as V3, r: s.r as [number, number], b: s.b as [number, number, number], f: (a: number) => 1 + 0.16 * Math.sin(a * 2 + i * 1.6) })), { m: P.hair, n: 12, sub: 5, shut: true });
  },
  kerchief(f) {
    f.head(HEAD, SKULL, worn((x, y, z) => (z > 0 ? y - 0.52 + 0.42 * smooth(0.3, 0.8, Math.abs(x)) : y + 0.42 + 0.15 * z), 0.125, (x, y, z) => 0.022 * Math.sin(x * 12 - z * 8 + y * 7)), { m: P.team });
    f.loft([{ at: [0, 0.915, -0.064], r: [0.036, 0.012], b: [B.head, B.head, 0] }, { at: [0, 0.885, -0.076], r: [0.027, 0.011], b: [B.head, B.head, 0] }, { at: [0.003, 0.848, -0.085], r: [0.013, 0.007], b: [B.head, B.chest, 0.4] }], { m: P.team, n: 14, shut: true, crumple: 0.12 });
  },
  hood(f) {
    f.head(HEAD, SKULL, worn((x, y, z) => oval(x * 0.94, y * 0.96 - 0.05, z) * 0.6, 0.17, (x, y, z) => 0.16 * bell(oval(x, y, z) - 0.12, 0.16) * smooth(0, 0.5, z) + 0.16 * smooth(-0.3, -0.95, z) * smooth(-0.2, 0.7, y) + 0.02 * Math.sin(y * 13 + z * 7)), { m: P.team });
    f.loft([{ at: [0, 0.9, -0.012], r: [0.055, 0.056], b: [B.chest, B.head, 0.8] }, { at: [0, 0.862, -0.012], r: [0.055, 0.053], b: [B.chest, B.head, 0.35] }, { at: [0, 0.832, -0.009], r: [0.087, 0.066], b: [B.chest, B.chest, 0] }, { at: [0, 0.79, -0.006], r: [0.132, 0.083], b: [B.chest, B.chest, 0] }, { at: [0, 0.742, -0.004], r: [0.144, 0.0935], b: [B.chest, B.chest, 0], f: hem(9, 0.03) }, { at: [0, 0.744, -0.004], r: [0.137, 0.087], b: [B.chest, B.chest, 0], f: hem(9, 0.03) }], { m: P.team, n: 34, crumple: 0.025 });
  },
  straw(f) {
    const b: [number, number, number] = [B.head, B.head, 0], wavy = (d: number) => (a: number) => 1 + d * Math.sin(a * 3 + 1) + d * 0.6 * Math.sin(a * 7);
    f.loft([{ at: [0, 1.032, -0.012], r: [0.018, 0.02], b }, { at: [0, 1.027, -0.012], r: [0.04, 0.045], b }, { at: [0, 1.0, -0.008], r: [0.0535, 0.0615], b }, { at: [0, 0.977, -0.004], r: [0.0575, 0.067], b }, { at: [0, 0.97, -0.003], r: [0.07, 0.08], b }, { at: [0, 0.965, -0.002], r: [0.096, 0.106], b, f: wavy(0.02) }, { at: [0, 0.957, 0], r: [0.124, 0.135], b, f: wavy(0.04) }, { at: [0, 0.955, 0], r: [0.123, 0.134], b, f: wavy(0.04) }, { at: [0, 0.964, -0.002], r: [0.09, 0.1], b, f: wavy(0.02) }, { at: [0, 0.97, -0.003], r: [0.054, 0.063], b }], { m: P.straw, c: "#b8a67e", n: 40, shut: "top" });
    f.loft([{ at: [0, 0.988, -0.006], r: [0.0572, 0.0655], b }, { at: [0, 0.975, -0.004], r: [0.0605, 0.07], b }], { m: P.team, n: 30, sub: 1 });
  },
  helm(f) {
    // Mail over neck and shoulders, an iron cap with a riveted band and a bar over the nose.
    f.head(HEAD, SKULL, worn((x, y, z) => oval(x, y, z) * 0.7, 0.1), { m: P.mail, c: "#83898f" });
    f.loft([{ at: [0, 0.905, -0.01], r: [0.051, 0.054], b: [B.chest, B.head, 0.9] }, { at: [0, 0.866, -0.01], r: [0.05, 0.05], b: [B.chest, B.head, 0.4] }, { at: [0, 0.835, -0.008], r: [0.083, 0.062], b: [B.chest, B.chest, 0] }, { at: [0, 0.79, -0.006], r: [0.126, 0.08], b: [B.chest, B.chest, 0] }, { at: [0, 0.765, -0.004], r: [0.133, 0.087], b: [B.chest, B.chest, 0], f: hem(11, 0.02) }, { at: [0, 0.768, -0.004], r: [0.127, 0.081], b: [B.chest, B.chest, 0] }], { m: P.mail, c: "#83898f", n: 34 });
    const b: [number, number, number] = [B.head, B.head, 0]; f.loft([{ at: [0, 1.042, -0.008], r: [0.003, 0.003], b }, { at: [0, 1.03, -0.007], r: [0.019, 0.021], b }, { at: [0, 1.005, -0.005], r: [0.042, 0.049], b }, { at: [0, 0.975, -0.002], r: [0.0545, 0.0655], b }, { at: [0, 0.955, 0], r: [0.0575, 0.069], b }, { at: [0, 0.954, 0], r: [0.052, 0.063], b }], { m: P.metal, c: STEEL, n: 32, shut: "top" });
    f.loft([{ at: [0, 0.968, 0], r: [0.0575, 0.069], b }, { at: [0, 0.967, 0], r: [0.0605, 0.072], b }, { at: [0, 0.954, 0], r: [0.0612, 0.0728], b }, { at: [0, 0.952, 0], r: [0.057, 0.068], b }], { m: P.metal, c: "#8d8268", n: 32, sub: 1 }); for (let i = 0; i < 14; i++) { const a = (i / 14) * 6.283; f.solid(new THREE.SphereGeometry(0.0024, 6, 5), { m: P.metal, c: "#d6c48c", at: [Math.cos(a) * 0.061, 0.961, Math.sin(a) * 0.0725], b: B.head }); }
    f.loft([{ at: [0, 0.965, 0.0715], r: [0.0062, 0.0022], b }, { at: [0, 0.94, 0.0765], r: [0.0055, 0.0022], b }, { at: [0, 0.917, 0.0815], r: [0.0068, 0.0022], b }], { m: P.metal, c: STEEL, n: 8, shut: true });
  },
  cloak(f) {
    const b: [number, number, number] = [B.chest, B.hips, 0], back = (a: number) => (Math.sin(a) > 0.1 ? 0.62 : 1);
    f.loft([{ at: [0, 0.846, -0.012], r: [0.066, 0.056], b, f: back }, { at: [0, 0.8, -0.016], r: [0.13, 0.082], b, f: back }, { at: [0, 0.68, -0.02], r: [0.135, 0.096], b, f: back }, { at: [0, 0.5, -0.026], r: [0.145, 0.115], b: [B.chest, B.hips, 0.8], f: (a) => back(a) * hem(9, 0.05)(a) }, { at: [0, 0.29, -0.032], r: [0.158, 0.138], b: [B.chest, B.hips, 1], f: (a) => back(a) * hem(9, 0.08)(a) }], { m: P.cloth, c: "#4a4034", n: 40 });
  },

  axe(f) {
    f.rod(held(-0.13), held(0.3), 0.0072, 0.0085, { m: P.wood, c: TOOLWOOD, b: B.handR }); f.rod(held(0.262), held(0.306), 0.0125, 0.0125, { m: P.metal, c: "#6f757a", b: B.handR }, 8);
    plate(f, [[-0.012, -0.013], [-0.045, -0.017], [-0.078, -0.036], [-0.085, 0], [-0.078, 0.036], [-0.045, 0.015], [-0.012, 0.013]], 0.0075, { m: P.metal, c: STEEL, at: held(0.284), rot: [Math.PI / 2, 0, Math.PI / 2], b: B.handR });
  },
  pick(f) {
    f.rod(held(-0.13), held(0.31), 0.0075, 0.0088, { m: P.wood, c: TOOLWOOD, b: B.handR }); const at = held(0.3), s = (t: number): V3 => [at[0], at[1] + t * 0.125, at[2] - t * t * 0.045];
    f.loft([-1, -0.6, 0, 0.6, 1].map((t) => ({ at: s(t), r: [0.0105 * (1 - Math.abs(t) * 0.8) + 0.0012, 0.0115 * (1 - Math.abs(t) * 0.75) + 0.0012] as [number, number], b: [B.handR, B.handR, 0] as [number, number, number] })), { m: P.metal, c: "#878d92", n: 8, sub: 3, shut: true });
  },
  hammer(f) { f.rod(held(-0.05), held(0.16), 0.0065, 0.0075, { m: P.wood, c: TOOLWOOD, b: B.handR }); f.solid(new THREE.BoxGeometry(0.026, 0.066, 0.028), { m: P.metal, c: "#7c8287", at: held(0.155, 0, -0.006), b: B.handR }); f.solid(new THREE.CylinderGeometry(0.0165, 0.0165, 0.012, 12), { m: P.metal, c: STEEL, at: held(0.155, 0, -0.043), b: B.handR }); },
  hoe(f) { f.rod(held(-0.22), held(0.42), 0.0068, 0.008, { m: P.wood, c: TOOLWOOD, b: B.handR }); f.rod(held(0.41), held(0.43, 0, -0.035), 0.005, 0.005, { m: P.metal, c: "#7c8287", b: B.handR }, 6); plate(f, [[-0.036, 0], [0.036, 0], [0.043, -0.062], [-0.043, -0.062]], 0.004, { m: P.metal, c: "#959b9f", at: held(0.43, 0, -0.03), rot: [0.45, 0, 0], b: B.handR }); },
  spear(f) {
    f.rod(held(-0.62), held(0.7), 0.0078, 0.0068, { m: P.wood, c: "#8a6d49", b: B.handR }); f.rod(held(0.685), held(0.74), 0.0105, 0.0065, { m: P.metal, c: "#878d92", b: B.handR }, 10);
    plate(f, [[0, 0.135], [0.0175, 0.045], [0.009, 0], [-0.009, 0], [-0.0175, 0.045]], 0.0052, { m: P.metal, c: "#c2c8cc", at: held(0.735), rot: [Math.PI / 2, 0, 0], b: B.handR }); for (let i = 0; i < 6; i++) f.solid(new THREE.TorusGeometry(0.0082, 0.0017, 4, 10), { m: P.leather, c: "#3a2a1e", at: held(-0.03 + i * 0.011), b: B.handR });
  },
  shield(f) {
    // Limewood behind painted linen, with a rim and a boss: worn on the left forearm, facing out.
    const c = REST[B.foreL], at: V3 = [c[0] + 0.03, c[1] - 0.05, c[2] + 0.004], b: [number, number, number] = [B.foreL, B.foreL, 0], out = (r: number, d: number) => ({ at: [at[0] + d, at[1], at[2]] as V3, r: [r, r] as [number, number], b });
    const u: V3 = [0, 1, 0], v: V3 = [0, 0, 1]; f.loft([out(0.004, 0.03), out(0.05, 0.028), out(0.1, 0.021), out(0.142, 0.01)], { m: P.team, n: 40, u, v, shut: "top" }); f.loft([out(0.14, 0.001), out(0.004, 0.006)], { m: P.wood, c: "#6d5439", n: 40, u, v }); f.solid(new THREE.TorusGeometry(0.142, 0.0062, 7, 44), { m: P.metal, c: "#7f7560", at: [at[0] + 0.006, at[1], at[2]], rot: [0, Math.PI / 2, 0], b: B.foreL });
    f.solid(new THREE.SphereGeometry(0.03, 20, 9, 0, Math.PI * 2, 0, 1.45), { m: P.metal, c: STEEL, at: [at[0] + 0.026, at[1], at[2]], rot: [0, 0, -Math.PI / 2], b: B.foreL }); for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; f.solid(new THREE.SphereGeometry(0.0036, 6, 5), { m: P.metal, c: "#c8b67c", at: [at[0] + 0.015, at[1] + Math.cos(a) * 0.127, at[2] + Math.sin(a) * 0.127], b: B.foreL }); }
    // Four spokes of plain color, so that no shield is one flat disc.
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.785; f.rod([at[0] + 0.0265, at[1] + Math.cos(a) * 0.034, at[2] + Math.sin(a) * 0.034], [at[0] + 0.0135, at[1] + Math.cos(a) * 0.133, at[2] + Math.sin(a) * 0.133], 0.0055, 0.0085, { m: P.cloth, c: "#d8cdb0", b: B.foreL }, 6); }
  },
  bow(f) {
    const c = heldL(0), b: [number, number, number] = [B.handL, B.handL, 0], pts: V3[] = []; for (let i = -6; i <= 6; i++) { const t = i / 6; pts.push([c[0], c[1] + (0.055 * t * t - 0.004), c[2] + t * 0.36]); }
    f.loft(pts.map((p, i) => ({ at: p, r: [0.0088 - Math.abs(i - 6) * 0.0008, 0.0068 - Math.abs(i - 6) * 0.0006] as [number, number], b })), { m: P.wood, c: "#6a4326", n: 9, sub: 2, shut: true, u: [1, 0, 0], v: [0, 1, 0] }); f.rod(heldL(-0.03), heldL(0.03), 0.0102, 0.0102, { m: P.leather, c: "#3c2a1d", b: B.handL }, 10);
  },
  quiver(f) {
    const o = { b: B.chest }; f.rod([0.06, 0.61, -0.095], [-0.055, 0.855, -0.11], 0.021, 0.027, { m: P.leather, c: "#5b3f29", ...o }, 14); f.rod([-0.05, 0.845, -0.1095], [-0.057, 0.86, -0.1103], 0.0285, 0.0285, { m: P.leather, c: "#3a281b", ...o }, 14);
    for (let i = 0; i < 7; i++) { const a = i * 2.4, x = -0.055 + Math.cos(a) * 0.014, z = -0.11 + Math.sin(a) * 0.014; f.rod([x, 0.84, z], [x - 0.025, 0.905 + (i % 3) * 0.008, z - 0.003], 0.0022, 0.0022, { m: P.wood, c: "#b59a6e", ...o }, 5); for (const r of [0, 2.09, 4.18]) f.solid(new THREE.BoxGeometry(0.0012, 0.03, 0.0095), { m: P.cloth, c: i % 2 ? "#d9d0bd" : "#a5432f", at: [x - 0.022 + Math.cos(r) * 0.004, 0.895 + (i % 3) * 0.008, z - 0.003 + Math.sin(r) * 0.004], rot: [0, -r + 1.57, 0.36], ...o }); }
  },
  arrow(f) { f.rod(held(-0.02), held(0.36), 0.0024, 0.0024, { m: P.wood, c: "#c2a676", b: B.handR }, 5); f.solid(new THREE.ConeGeometry(0.0062, 0.026, 6), { m: P.metal, c: "#c2c8cc", at: held(0.372), rot: [Math.PI / 2, 0, 0], b: B.handR }); for (const r of [0, 2.09, 4.18]) f.solid(new THREE.BoxGeometry(0.0012, 0.0095, 0.035), { m: P.cloth, c: "#d9d0bd", at: held(0.005, Math.cos(r) * 0.005, Math.sin(r) * 0.005), rot: [0, 0, r + 1.57], b: B.handR }); },
  dagger(f) { f.rod(held(-0.035), held(0.03), 0.0062, 0.0062, { m: P.leather, c: "#2c2019", b: B.handR }, 8); f.solid(new THREE.BoxGeometry(0.04, 0.0085, 0.0085), { m: P.metal, c: "#8d8268", at: held(0.034), b: B.handR }); plate(f, [[0, 0.135], [0.0095, 0.09], [0.0095, 0], [-0.0095, 0], [-0.0095, 0.09]], 0.0036, { m: P.metal, c: "#c6ccd0", at: held(0.038), rot: [Math.PI / 2, 0, 0], b: B.handR }); },
  logs(f) {
    // On the right shoulder: three lengths of split trunk, bark on, tied with rope.
    const bark = { m: P.bark, c: "#5d4835", b: B.chest }, y = 0.868, x = -0.095; ([[0, 0, 0.034], [-0.052, 0.008, 0.03], [-0.024, 0.052, 0.031]] as const).forEach(([dx, dy, r], i) => { const a: V3 = [x + dx, y + dy, -0.21 + i * 0.012], b: V3 = [x + dx + 0.004, y + dy + 0.03, 0.2 + i * 0.02]; f.rod(a, b, r, r * 0.95, bark, 14); for (const [p, s] of [[a, -1], [b, 1]] as const) f.solid(new THREE.CircleGeometry(r * 0.97, 16), { m: P.wood, c: "#b98d58", at: [p[0], p[1], p[2] + s * 0.0015], rot: [s < 0 ? Math.PI : 0, 0, 0], b: B.chest }); });
    for (const z of [-0.1, 0.11]) f.solid(new THREE.TorusGeometry(0.063, 0.0048, 6, 22), { m: P.cloth, c: "#a08a5c", at: [x - 0.025, y + 0.034 + z * 0.07, z], scale: [1.02, 0.92, 1], b: B.chest });
  },
  sack(f) {
    const b: [number, number, number] = [B.chest, B.chest, 0]; f.loft([{ at: [0.03, 0.905, -0.075], r: [0.022, 0.02], b }, { at: [0.03, 0.885, -0.085], r: [0.016, 0.015], b }, { at: [0.025, 0.855, -0.115], r: [0.062, 0.05], b }, { at: [0.02, 0.775, -0.14], r: [0.098, 0.079], b }, { at: [0.016, 0.69, -0.142], r: [0.103, 0.083], b }, { at: [0.014, 0.635, -0.13], r: [0.075, 0.062], b }, { at: [0.014, 0.62, -0.126], r: [0.03, 0.026], b }], { m: P.cloth, c: "#a3916a", n: 24, shut: true, crumple: 0.075 });
    f.solid(new THREE.TorusGeometry(0.0175, 0.004, 6, 14), { m: P.leather, c: "#4a3524", at: [0.03, 0.886, -0.085], rot: [1.2, 0, 0], b: B.chest });
  },
  basket(f) {
    // Held against the belly with both arms; what lies in it is its own piece.
    const b: [number, number, number] = [B.chest, B.chest, 0], weave = (a: number) => 1 + 0.012 * Math.sin(a * 24); f.loft([{ at: [0, 0.688, 0.185], r: [0.112, 0.082], b, f: weave }, { at: [0, 0.645, 0.183], r: [0.106, 0.077], b, f: weave }, { at: [0, 0.59, 0.18], r: [0.09, 0.064], b, f: weave }, { at: [0, 0.588, 0.18], r: [0.02, 0.02], b }], { m: P.straw, c: "#9a7a48", n: 48, sub: 3 }); f.loft([{ at: [0, 0.688, 0.185], r: [0.105, 0.075], b }, { at: [0, 0.62, 0.183], r: [0.095, 0.067], b }], { m: P.straw, c: "#6b5330", n: 30 }); f.solid(new THREE.TorusGeometry(0.11, 0.0068, 6, 36), { m: P.straw, c: "#8a6b3d", at: [0, 0.688, 0.185], rot: [Math.PI / 2, 0, 0], scale: [1.02, 0.74, 1], b: B.chest });
  },
  rocks(f) { for (let i = 0; i < 11; i++) { const a = i * 2.4, r = 0.075 * Math.sqrt(i / 11), g = new THREE.IcosahedronGeometry(0.029 + (i % 3) * 0.004, 1); f.solid(g, { m: P.stone, c: ["#8d867a", "#7c756a", "#9b9284"][i % 3], at: [Math.cos(a) * r, 0.684 + (1 - r / 0.075) * 0.024, 0.185 + Math.sin(a) * r * 0.72], rot: [a, a * 2, 0], scale: [1, 0.8, 1.15], b: B.chest }); } },
  ore(f) { for (let i = 0; i < 11; i++) { const a = i * 2.4, r = 0.075 * Math.sqrt(i / 11); f.solid(new THREE.IcosahedronGeometry(0.027 + (i % 3) * 0.004, 0), { m: i % 2 ? P.stone : P.metal, c: i % 2 ? "#5d4a40" : "#8d6b52", at: [Math.cos(a) * r, 0.684 + (1 - r / 0.075) * 0.024, 0.185 + Math.sin(a) * r * 0.72], rot: [a, a * 2, 0], b: B.chest }); } },
  nuggets(f) { for (let i = 0; i < 13; i++) { const a = i * 2.4, r = 0.075 * Math.sqrt(i / 13); f.solid(new THREE.IcosahedronGeometry(0.021 + (i % 3) * 0.005, 0), { m: P.metal, c: i % 3 ? "#e0b13c" : "#b8862a", at: [Math.cos(a) * r, 0.684 + (1 - r / 0.075) * 0.022, 0.185 + Math.sin(a) * r * 0.72], rot: [a, a * 2, 0], b: B.chest }); } },
  fruit(f) { for (let i = 0; i < 26; i++) { const a = i * 2.4, r = 0.082 * Math.sqrt(i / 26); f.solid(new THREE.SphereGeometry(0.0145, 9, 7), { m: P.leather, c: ["#a3243a", "#7d1c3a", "#b8402f"][i % 3], at: [Math.cos(a) * r, 0.684 + (1 - r / 0.082) * 0.022 + (i % 2) * 0.005, 0.185 + Math.sin(a) * r * 0.72], b: B.chest }); } },
  loot(f) { const b: [number, number, number] = [B.chest, B.chest, 0]; f.loft([{ at: [0.05, 0.86, -0.082], r: [0.014, 0.013], b }, { at: [0.045, 0.825, -0.11], r: [0.05, 0.042], b }, { at: [0.036, 0.755, -0.128], r: [0.074, 0.062], b }, { at: [0.03, 0.695, -0.12], r: [0.055, 0.047], b }], { m: P.cloth, c: "#6d5f43", n: 20, shut: true, crumple: 0.08 }); },
};
