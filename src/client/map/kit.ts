import * as THREE from "three";
import { patch } from "./glsl.ts";

/**
 * Buildings, people, beasts and boats, modelled in code. One material draws them all: each part
 * carries a material number, and the shader paints stone courses, planks or thatch on it.
 */
export const M = { plain: 0, stone: 1, wood: 2, thatch: 3, plaster: 4, tile: 5, metal: 6, cloth: 7, crop: 8, glass: 9, skin: 10, ember: 11, team: 12, leaf: 13, linen: 14, rock: 15 } as const;

type V3 = [number, number, number];
interface Part { m?: number; c: string; at?: V3; rot?: V3; scale?: V3; /** How the surface pattern lies: around a round wall, or along a sloping slab. */ lay?: "wrap" | "slab"; /** Joint and how far it swings: legs and arms. */ joint?: V3; swing?: number; act?: number }

/** The same part with fewer corners. Only a few pixels of it will be seen. */
function simpler(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const o = (g as THREE.BufferGeometry & { parameters?: Record<string, never> }).parameters as Record<string, number> | undefined; if (!o) return g;
  const round = (r: number, n: number) => Math.min(n, r > 0.3 ? 8 : r > 0.07 ? 6 : 4);
  switch (g.type) {
    case "CylinderGeometry": return new THREE.CylinderGeometry(o.radiusTop, o.radiusBottom, o.height, round(Math.max(o.radiusTop, o.radiusBottom), o.radialSegments), 1, !!o.openEnded, o.thetaStart, o.thetaLength);
    case "ConeGeometry": return new THREE.ConeGeometry(o.radius, o.height, round(o.radius, o.radialSegments), 1, !!o.openEnded, o.thetaStart, o.thetaLength);
    case "SphereGeometry": return new THREE.SphereGeometry(o.radius, Math.min(o.widthSegments, o.radius > 0.1 ? 7 : 5), Math.min(o.heightSegments, o.radius > 0.1 ? 4 : 3), o.phiStart, o.phiLength, o.thetaStart, o.thetaLength);
    case "CapsuleGeometry": return new THREE.CapsuleGeometry(o.radius, o.height, 1, 5);
    case "TorusGeometry": return new THREE.TorusGeometry(o.radius, o.tube, 3, Math.min(o.tubularSegments, 8), o.arc);
    case "CircleGeometry": return new THREE.CircleGeometry(o.radius, Math.min(o.segments, 6), o.thetaStart, o.thetaLength);
    case "IcosahedronGeometry": return new THREE.IcosahedronGeometry(o.radius, 0);
    case "DodecahedronGeometry": return new THREE.DodecahedronGeometry(o.radius, 0);
    default: return g;
  }
}

/** Collects simple shapes into one mesh; from afar (1), or from high above (2), a plainer one that leaves out whatever would be too small to see. */
export class Shape {
  constructor(readonly afar: 0 | 1 | 2 = 0) {}
  pos: number[] = []; nor: number[] = []; col: number[] = []; loc: number[] = []; mat: number[] = []; joint: number[] = [];
  private m = new THREE.Matrix4(); private parts = 0;
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  within(at: V3, yaw: number, scale: number, fn: () => void) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(scale, scale, scale));
    this.stack.push(this.stack.at(-1)!.clone().multiply(m)); fn(); this.stack.pop();
    return this;
  }
  add(geo: THREE.BufferGeometry, p: Part) {
    if (this.afar) {
      geo.computeBoundingBox(); const b = geo.boundingBox!.getSize(new THREE.Vector3()), k = this.stack.at(-1)!.getMaxScaleOnAxis(), s = p.scale ?? [1, 1, 1], [, y, x] = [b.x * s[0] * k, b.y * s[1] * k, b.z * s[2] * k].sort((i, j) => i - j);
      if (this.afar > 1 ? x * y < 0.05 || y < 0.05 : x * y < 0.0065 || y < 0.018) return this; geo = simpler(geo);
    }
    const g = geo.index ? geo.toNonIndexed() : geo, pos = g.attributes.position, nor = g.attributes.normal, c = new THREE.Color(p.c);
    const own = new THREE.Matrix4().compose(new THREE.Vector3(...(p.at ?? [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(p.rot ?? [0, 0, 0]))), new THREE.Vector3(...(p.scale ?? [1, 1, 1])));
    this.m.copy(this.stack.at(-1)!).multiply(own);
    const nm = new THREE.Matrix3().getNormalMatrix(this.m), v = new THREE.Vector3(), n = new THREE.Vector3(), s = p.scale ?? [1, 1, 1];
    const j = new THREE.Vector3(...(p.joint ?? [0, 0, 0])).applyMatrix4(this.stack.at(-1)!);
    const uv = g.attributes.uv, girth = p.lay === "wrap" ? new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute).max.x * s[0] * 6.283 : 0, seed = Math.abs(Math.sin(++this.parts * 91.7) * 437.5) % 1;
    for (let i = 0; i < pos.count; i++) {
      const f = i - (i % 3), nx = Math.abs(nor.getX(f) + nor.getX(f + 1) + nor.getX(f + 2)), ny = Math.abs(nor.getY(f) + nor.getY(f + 1) + nor.getY(f + 2)), nz = Math.abs(nor.getZ(f) + nor.getZ(f + 1) + nor.getZ(f + 2)), flat = ny > nx && ny > nz && p.lay !== "slab" && (p.lay !== "wrap" || ny > 2.7);
      v.fromBufferAttribute(pos, i); const X = v.x * s[0], Y = v.y * s[1], Z = v.z * s[2];
      if (flat || p.lay === "slab") this.loc.push(X, Z, seed); else if (p.lay === "wrap") this.loc.push(uv.getX(i) * girth, Y, seed); else if (nx > nz) this.loc.push(Z, Y, seed); else this.loc.push(X, Y, seed);
      v.applyMatrix4(this.m); n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      this.pos.push(v.x, v.y, v.z); this.nor.push(n.x, n.y, n.z); this.col.push(c.r, c.g, c.b);
      this.mat.push(p.m ?? 0, p.swing ?? 0, p.act ?? 0); this.joint.push(j.x, j.y, j.z);
    }
    return this;
  }
  box(w: number, h: number, d: number, p: Part) { return this.add(new THREE.BoxGeometry(w, h, d), p); }
  tube(r1: number, r2: number, h: number, p: Part, n = 8) { return this.add(new THREE.CylinderGeometry(r1, r2, h, n), { lay: "wrap", ...p }); }
  ball(r: number, p: Part, n = 8) { return this.add(new THREE.SphereGeometry(r, n, Math.max(4, Math.round(n * 0.7))), p); }
  pill(r: number, h: number, p: Part) { return this.add(new THREE.CapsuleGeometry(r, h, 2, 7), p); }
  /** A gabled roof along x: w long, d deep, h high, with thick eaves. */
  gable(w: number, h: number, d: number, p: Part) {
    const l = Math.hypot(h, d / 2), a = Math.atan2(h, d / 2), t = 0.045, [x, y, z] = p.at ?? [0, 0, 0], yaw = p.rot?.[1] ?? 0;
    return this.within([x, y, z], yaw, 1, () => { for (const s of [1, -1]) this.box(w, t, l + 0.05, { lay: "slab", ...p, at: [0, h / 2, (s * d) / 4], rot: [s * a, 0, 0] }); });
  }
  /** The wall that fills the end of a gable. */
  ends(w: number, h: number, d: number, p: Part) {
    const g = new THREE.BufferGeometry(), a = [-w / 2, w / 2].flatMap((x, i) => (i ? [x, 0, d / 2, x, 0, -d / 2, x, h, 0] : [x, 0, -d / 2, x, 0, d / 2, x, h, 0]));
    g.setAttribute("position", new THREE.Float32BufferAttribute(a, 3)); g.computeVertexNormals();
    return this.add(g, p);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), f = (n: string, a: number[], k: number) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
    f("position", this.pos, 3); f("normal", this.nor, 3); f("aCol", this.col, 3); f("aLoc", this.loc, 3); f("aMat", this.mat, 3); f("aJoint", this.joint, 3);
    return g;
  }
}

const ASHLAR = "#a89d8b", RUBBLE = "#8b8072", COURSE = "#756b5f", OAK = "#5f4833", BEAM = "#54443a", STRAW = "#a88f5a", CLAY = "#97543b", SLATE = "#61708a", LIME = "#bcae95", OCHRE = "#b9a27d", IRON = "#777d83", SOOT = "#2a2624", WHITE = "#ffffff", LINEN = "#c9bea6", PANE = "#1d2429", TURF = "#4c5a2c";
/** Kept under the old names for beasts, boats and tools. */
const DARK = BEAM;
const TEAM: Pick<Part, "m" | "c"> = { m: M.team, c: WHITE };
const wood = (c = BEAM): Pick<Part, "m" | "c"> => ({ m: M.wood, c }), stone = (c = ASHLAR): Pick<Part, "m" | "c"> => ({ m: M.stone, c });

/*
 * Buildings are drawn to one scale: a tile is about five and a half metres, a person a third of a
 * tile, a storey a little under half. Doors and windows are sized for those people, so a keep
 * looks as big as it is. Everything has footings below ground for uneven land.
 */
type Roof = "thatch" | "tile" | "slate" | "shingle";
type Wall = "stone" | "timber" | "plaster" | "plank";
const SKY: Record<Roof, Pick<Part, "m" | "c">> = { thatch: { m: M.thatch, c: STRAW }, tile: { m: M.tile, c: CLAY }, slate: { m: M.tile, c: SLATE }, shingle: { m: M.tile, c: "#806549" } };
const SKIN: Record<Wall, Pick<Part, "m" | "c">> = { stone: stone(RUBBLE), timber: { m: M.plaster, c: LIME }, plaster: { m: M.plaster, c: OCHRE }, plank: wood("#6e553c") };
const STOREY = 0.4;

function roof(s: Shape, w: number, h: number, d: number, kind: Roof, at: V3) {
  const l = Math.hypot(h, d / 2), a = Math.atan2(h, d / 2), t = kind === "thatch" ? 0.07 : 0.032, over = kind === "thatch" ? 0.09 : 0.06;
  s.within(at, 0, 1, () => {
    for (const q of [1, -1]) {
      s.box(w + over * 2, t, l + over, { ...SKY[kind], lay: "slab", at: [0, h / 2 - (Math.sin(a) * over) / 2, q * (d / 4 + (Math.cos(a) * over) / 2)], rot: [q * a, 0, 0] });
      for (const x of [-1, 1]) s.box(0.022, 0.045, l + over, { ...wood(), at: [x * (w / 2 + over - 0.01), h / 2 - (Math.sin(a) * over) / 2 - 0.02, q * (d / 4 + (Math.cos(a) * over) / 2)], rot: [q * a, 0, 0] });
    }
    s.box(w + over * 2 + 0.01, 0.035, 0.05, { ...SKY[kind], at: [0, h + t * 0.45, 0] });
  });
}
/** A roof with four slopes over a rectangle, ending in a ridge or a point. */
function hip(s: Shape, w: number, h: number, d: number, kind: Roof, at: V3, ridge = 0) {
  const W = w / 2 + 0.05, D = d / 2 + 0.05, R = ridge / 2, q: V3[] = [[-W, 0, D], [W, 0, D], [W, 0, -D], [-W, 0, -D], [-R, h, 0], [R, h, 0]], f = [[0, 1, 5], [0, 5, 4], [1, 2, 5], [2, 3, 4], [2, 4, 5], [3, 0, 4]], pos = f.flatMap((t) => t.flatMap((i) => q[i])), g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); s.add(g, { ...SKY[kind], at });
}
function pane(s: Shape, x: number, y: number, z: number, w = 0.075, h = 0.11, shutters = false) {
  s.box(w, h, 0.014, { m: M.glass, c: PANE, at: [x, y, z] }); s.box(w + 0.035, 0.018, 0.035, { ...wood(), at: [x, y - h / 2 - 0.006, z + 0.006] }); s.box(w + 0.03, 0.018, 0.026, { ...wood(), at: [x, y + h / 2 + 0.006, z + 0.005] }); s.box(0.009, h, 0.022, { ...wood(), at: [x, y, z + 0.002] });
  if (shutters) for (const q of [-1, 1]) s.box(w * 0.5, h, 0.012, { ...wood("#57503f"), at: [x + q * w * 0.8, y, z + 0.012] });
}
/** A tall pointed window. */
function lancet(s: Shape, x: number, y: number, z: number, w = 0.06, h = 0.2) {
  s.box(w, h, 0.014, { m: M.glass, c: PANE, at: [x, y, z] }); s.box(w * 0.71, w * 0.71, 0.013, { m: M.glass, c: PANE, at: [x, y + h / 2, z], rot: [0, 0, 0.785] });
  s.box(w + 0.05, 0.022, 0.03, { ...stone(COURSE), at: [x, y - h / 2 - 0.01, z + 0.006] }); for (const q of [-1, 1]) s.box(0.018, h, 0.024, { ...stone(ASHLAR), at: [x + q * (w / 2 + 0.008), y, z + 0.004] });
}
function door(s: Shape, x: number, z: number, w = 0.15, h = 0.31, frame: Pick<Part, "m" | "c"> = wood()) {
  s.box(w, h, 0.016, { ...wood("#33261c"), at: [x, h / 2, z + 0.004] }); for (const q of [-1, 1]) s.box(0.03, h + 0.02, 0.035, { ...frame, at: [x + q * (w / 2 + 0.01), h / 2, z + 0.006] }); s.box(w + 0.07, 0.035, 0.04, { ...frame, at: [x, h + 0.015, z + 0.008] }); s.box(w + 0.08, 0.03, 0.07, { ...stone(COURSE), at: [x, 0.012, z + 0.035] });
}
/** Posts, rails and braces over plastered walls. */
function framing(s: Shape, w: number, h: number, d: number, y: number) {
  const t = 0.026, side = (len: number, off: number) => {
    const n = Math.max(2, Math.round(len / 0.17)); for (let i = 0; i <= n; i++) s.box(t, h, t, { ...wood(), at: [-len / 2 + (i * len) / n, y + h / 2, off] });
    for (const k of [0.02, 0.55, 0.98]) s.box(len + t, t, t * 0.9, { ...wood(), at: [0, y + h * k, off] });
    for (const q of [-1, 1]) s.box(t * 0.8, h * 0.56, t * 0.8, { ...wood(), at: [q * (len / 2 - len / n / 2), y + h * 0.29, off], rot: [0, 0, q * 0.42] });
  };
  for (const q of [0, 1]) { s.within([0, 0, 0], q * Math.PI, 1, () => side(w, d / 2)); s.within([0, 0, 0], Math.PI / 2 + q * Math.PI, 1, () => side(d, w / 2)); }
}
interface House { w: number; d: number; floors?: number; wall?: Wall; upper?: Wall; roof: Roof; pitch?: number; jetty?: number; chimney?: number; door?: number | null; shutters?: boolean; dormers?: number }
/** A house of any size with its long side to the south. Returns the height of its ridge. */
function block(s: Shape, o: House): number {
  const floors = o.floors ?? 1, { w, d } = o; let y = 0, W = w, D = d;
  s.box(w + 0.05, 0.5, d + 0.05, { ...stone(COURSE), at: [0, -0.2, 0] });
  for (let f = 0; f < floors; f++) {
    const kind = f ? o.upper ?? o.wall ?? "timber" : o.wall ?? "timber"; if (f && o.jetty) { W += o.jetty; D += o.jetty; s.box(W, 0.03, D, { ...wood(), at: [0, y + 0.005, 0] }); }
    s.box(W, STOREY, D, { ...SKIN[kind], at: [0, y + STOREY / 2, 0] }); if (kind === "timber") framing(s, W, STOREY, D, y);
    const n = Math.max(1, Math.round(W / 0.3)); for (const q of [0, 1]) s.within([0, 0, 0], q * Math.PI, 1, () => { for (let i = 0; i < n; i++) { const x = -W / 2 + ((i + 0.5) * W) / n; if (!f && !q && o.door !== null && Math.abs(x - (o.door ?? 0) * W) < 0.15) continue; pane(s, x, y + STOREY * 0.6, D / 2 + 0.006, 0.075, 0.12, o.shutters); } });
    y += STOREY;
  }
  if (o.door !== null) s.within([(o.door ?? 0) * w, 0, d / 2], 0, 1, () => door(s, 0, 0));
  const h = D * (o.pitch ?? 0.68), top = o.upper ?? o.wall ?? "timber"; s.ends(W, h, D, { ...SKIN[top], at: [0, y, 0] });
  for (const q of [0, 1]) s.within([0, y, 0], Math.PI / 2 + q * Math.PI, 1, () => { pane(s, 0, h * 0.3, W / 2 + 0.006, 0.07, 0.1); if (top === "timber") { s.box(0.024, h, 0.024, { ...wood(), at: [0, h / 2, W / 2 - 0.002] }); s.box(D * 0.52, 0.024, 0.024, { ...wood(), at: [0, h * 0.47, W / 2] }); } });
  roof(s, W, h, D, o.roof, [0, y, 0]);
  for (let i = 0; i < (o.dormers ?? 0); i++) { const x = -W / 2 + ((i + 0.5) * W) / o.dormers!; s.within([x, y + h * 0.3, D * 0.3], Math.PI / 2, 1, () => { s.box(D * 0.34, 0.16, 0.15, { ...SKIN[top], at: [0, 0.08, 0] }); s.ends(D * 0.34, 0.1, 0.15, { ...SKIN[top], at: [0, 0.16, 0] }); roof(s, D * 0.3, 0.1, 0.17, o.roof, [0, 0.155, 0]); }); s.box(0.07, 0.09, 0.012, { m: M.glass, c: PANE, at: [x, y + h * 0.3 + 0.085, D * 0.47 + 0.006] }); }
  if (o.chimney !== undefined) { const x = o.chimney * W; s.box(0.13, h + 0.28, 0.11, { ...stone(RUBBLE), at: [x, y + (h + 0.28) / 2, -D * 0.12] }); s.box(0.155, 0.03, 0.135, { ...stone(COURSE), at: [x, y + h + 0.24, -D * 0.12] }); for (const q of [-0.03, 0.03]) s.tube(0.018, 0.022, 0.07, { m: M.tile, c: CLAY, at: [x + q, y + h + 0.31, -D * 0.12] }, 6); }
  return y + h;
}
function flag(s: Shape, x: number, y: number, z: number, h: number, k = 1) {
  s.tube(0.007, 0.011, h, { ...wood(), at: [x, y + h / 2, z] }, 5); s.ball(0.014, { m: M.metal, c: "#9c8a5a", at: [x, y + h, z] }, 5);
  const g = new THREE.PlaneGeometry(0.34 * k, 0.15 * k, 8, 2).translate(0.17 * k, 0, 0), q = g.attributes.position; for (let i = 0; i < q.count; i++) { const t = q.getX(i) / (0.34 * k); if (t > 0.99 && Math.abs(q.getY(i)) < 0.01 * k) q.setX(i, 0.23 * k); q.setY(i, q.getY(i) * (1 - t * 0.3)); } s.add(g, { ...TEAM, m: M.cloth, at: [x + 0.008, y + h - 0.1 * k, z] }); s.add(new THREE.PlaneGeometry(0.05 * k, 0.142 * k, 2, 2), { m: M.cloth, c: "#cfc3a4", at: [x + 0.07 * k, y + h - 0.1 * k, z + 0.004] }); s.add(new THREE.PlaneGeometry(0.05 * k, 0.142 * k, 2, 2), { m: M.cloth, c: "#cfc3a4", at: [x + 0.07 * k, y + h - 0.1 * k, z - 0.004] });
}
function hanging(s: Shape, x: number, y: number, z: number, w: number, h: number) { s.box(w + 0.03, 0.014, 0.014, { ...wood(), at: [x, y + h / 2, z + 0.004] }); const g = new THREE.PlaneGeometry(w, h, 2, 6), q = g.attributes.position; for (let i = 0; i < q.count; i++) if (q.getY(i) < -h * 0.49 && Math.abs(q.getX(i)) < 0.001) q.setY(i, -h * 0.5 - w * 0.42); s.add(g, { ...TEAM, m: M.cloth, at: [x, y, z + 0.012] }); if (w > 0.05) { s.box(w * 0.98, 0.012, 0.004, { m: M.linen, c: "#cfc3a4", at: [x, y + h * 0.32, z + 0.014] }); s.box(w * 0.3, w * 0.3, 0.004, { m: M.linen, c: "#cfc3a4", at: [x, y + h * 0.05, z + 0.014], rot: [0, 0, 0.785] }); } }
function barrel(s: Shape, x: number, z: number, r = 0.04) { s.tube(r * 0.86, r * 0.86, r * 2.5, { ...wood("#6c5138"), at: [x, r * 1.25, z] }, 9); s.tube(r, r, r * 1.3, { ...wood("#6c5138"), at: [x, r * 1.25, z] }, 9); }
function logs(s: Shape, x: number, z: number, n = 3) { for (let r = 0; r < n; r++) for (let i = 0; i < n - r; i++) s.tube(0.026, 0.028, 0.3, { ...wood("#75583c"), at: [x, 0.026 + r * 0.044, z + (i - (n - r - 1) / 2) * 0.053], rot: [0, 0, Math.PI / 2] }, 7); }
function sacks(s: Shape, x: number, z: number) { for (const [a, b, y] of [[0, 0, 0], [0.07, 0.02, 0], [0.03, 0.02, 0.06], [-0.03, 0.06, 0]]) s.ball(0.04, { m: M.linen, c: "#a8966f", at: [x + a, 0.032 + y, z + b], scale: [1, 0.9, 0.8] }, 7); }
function crates(s: Shape, x: number, z: number) { for (const [a, b, y, r] of [[0, 0, 0, 0.1], [0.12, 0.03, 0, 0.5], [0.05, 0.01, 0.1, 0.3]]) s.box(0.1, 0.095, 0.1, { ...wood("#7b6146"), at: [x + a, 0.048 + y, z + b], rot: [0, r, 0] }); }
function cart(s: Shape, x: number, z: number, yaw: number) {
  s.within([x, 0, z], yaw, 1, () => { s.box(0.2, 0.02, 0.36, { ...wood(OAK), at: [0, 0.13, 0] }); for (const q of [-1, 1]) { s.box(0.014, 0.08, 0.36, { ...wood(OAK), at: [q * 0.1, 0.17, 0], rot: [0, 0, q * -0.15] }); s.add(new THREE.TorusGeometry(0.085, 0.012, 5, 14), { ...wood(), at: [q * 0.13, 0.09, 0], rot: [0, Math.PI / 2, 0] }); for (let i = 0; i < 4; i++) s.box(0.01, 0.16, 0.01, { ...wood(), at: [q * 0.13, 0.09, 0], rot: [i * 0.785, 0, 0] }); s.box(0.014, 0.014, 0.3, { ...wood(OAK), at: [q * 0.07, 0.11, 0.32], rot: [0.12, 0, 0] }); } });
}
function rail(s: Shape, x0: number, z0: number, x1: number, z1: number, h = 0.13) {
  const L = Math.hypot(x1 - x0, z1 - z0), a = -Math.atan2(z1 - z0, x1 - x0), n = Math.max(1, Math.round(L / 0.24));
  s.within([(x0 + x1) / 2, 0, (z0 + z1) / 2], a, 1, () => { for (let i = 0; i <= n; i++) s.box(0.018, h + 0.24, 0.018, { ...wood(OAK), at: [-L / 2 + (i * L) / n, h / 2 - 0.1, 0] }); for (const y of [0.45, 0.88]) s.box(L, 0.012, 0.012, { ...wood(OAK), at: [0, h * y, 0.01] }); });
}
/** Battlements along x, facing +z, on top of a wall. */
function battlements(s: Shape, len: number, y: number, z: number, t = 0.05) { const n = Math.max(2, Math.round(len / 0.15)); s.box(len, 0.06, t, { ...stone(), at: [0, y + 0.03, z] }); for (let i = 0; i < n; i++) s.box((len / n) * 0.56, 0.085, t, { ...stone(), at: [-len / 2 + ((i + 0.5) * len) / n, y + 0.1, z] }); }
/** The small arches that carry a projecting parapet. */
function corbels(s: Shape, len: number, y: number, z: number) { const n = Math.max(3, Math.round(len / 0.09)); for (let i = 0; i < n; i++) s.box(0.026, 0.055, 0.045, { ...stone(COURSE), at: [-len / 2 + ((i + 0.5) * len) / n, y, z] }); }
/** A round tower with a battered foot, slits, a jutting parapet and, if wanted, a steep cap. */
function drum(s: Shape, x: number, z: number, r: number, h: number, cap = 0, pennon = 0, seg = 18) {
  s.within([x, 0, z], 0, 1, () => {
    s.tube(r * 1.02, r * 1.3, 0.34, { ...stone(RUBBLE), at: [0, 0.17, 0] }, seg); s.tube(r * 1.3, r * 1.3, 0.5, { ...stone(RUBBLE), at: [0, -0.25, 0] }, seg); s.tube(r, r * 1.03, h, { ...stone(), at: [0, h / 2, 0] }, seg);
    for (const k of [0.42, 0.74]) s.tube(r * 1.05, r * 1.05, 0.025, { ...stone(COURSE), at: [0, h * k, 0] }, seg);
    const n = Math.max(9, Math.round(r * 62)); for (let i = 0; i < n; i++) { const a = (i / n) * 6.2832; s.box(0.028, 0.07, 0.05, { ...stone(COURSE), at: [Math.sin(a) * r * 1.06, h - 0.045, Math.cos(a) * r * 1.06], rot: [0, a, 0] }); }
    s.tube(r * 1.19, r * 1.15, 0.09, { ...stone(), at: [0, h + 0.035, 0] }, seg); const m = Math.max(7, Math.round(r * 34)); for (let i = 0; i < m; i++) { const a = (i / m) * 6.2832; s.box(((r * 1.19 * 6.2832) / m) * 0.56, 0.1, 0.045, { ...stone(), at: [Math.sin(a) * r * 1.1, h + 0.12, Math.cos(a) * r * 1.1], rot: [0, a, 0] }); }
    for (const [a, k] of [[0.1, 0.3], [2.2, 0.55], [4.3, 0.36], [5.4, 0.86], [1.3, 0.86], [3.3, 0.85], [0.2, 0.62]]) s.box(0.022, 0.12, 0.02, { m: M.glass, c: PANE, at: [Math.sin(a) * r * 1.01, h * k, Math.cos(a) * r * 1.01], rot: [0, a, 0] });
    if (cap) { s.tube(r * 0.94, r * 0.94, 0.16, { ...stone(RUBBLE), at: [0, h + 0.13, 0] }, seg); s.tube(0.004, r * 1.12, cap, { ...SKY.slate, at: [0, h + 0.2 + cap / 2, 0] }, seg); s.tube(0.008, 0.012, 0.1, { m: M.metal, c: "#8f8158", at: [0, h + 0.22 + cap, 0] }, 5); if (pennon) flag(s, 0, h + 0.18 + cap, 0, 0.3, pennon); }
    else if (pennon) flag(s, 0, h + 0.05, 0, 0.62, pennon);
  });
}
/** A square tower with corner buttresses and battlements. */
function square(s: Shape, x: number, z: number, w: number, h: number, cap: { kind: Roof; h: number } | null = null) {
  s.within([x, 0, z], 0, 1, () => {
    s.box(w * 1.12, 0.62, w * 1.12, { ...stone(RUBBLE), at: [0, -0.19, 0] }); s.box(w, h, w, { ...stone(), at: [0, h / 2, 0] }); for (const k of [0.4, 0.72]) s.box(w * 1.04, 0.025, w * 1.04, { ...stone(COURSE), at: [0, h * k, 0] });
    for (const a of [-1, 1]) for (const b of [-1, 1]) { s.box(0.06, h * 0.8, 0.06, { ...stone(RUBBLE), at: [a * w * 0.5, h * 0.4, b * w * 0.5] }); s.box(0.08, h * 0.36, 0.08, { ...stone(RUBBLE), at: [a * w * 0.51, h * 0.18, b * w * 0.51] }); }
    for (let q = 0; q < 4; q++) s.within([0, 0, 0], (q * Math.PI) / 2, 1, () => { corbels(s, w, h - 0.03, w / 2 + 0.015); battlements(s, w * 1.1, h, w / 2 + 0.012); lancet(s, 0, h * 0.58, w / 2 + 0.006, 0.05, 0.16); lancet(s, 0, h * 0.86, w / 2 + 0.006, 0.05, 0.12); });
    if (cap) { s.box(w * 0.82, 0.16, w * 0.82, { ...stone(RUBBLE), at: [0, h + 0.08, 0] }); hip(s, w * 0.86, cap.h, w * 0.86, cap.kind, [0, h + 0.15, 0]); s.tube(0.006, 0.01, 0.16, { m: M.metal, c: "#8f8158", at: [0, h + 0.2 + cap.h, 0] }, 5); }
  });
}
/** A stretch of castle wall along x with its walk, battlements outside and buttresses. */
function curtain(s: Shape, x: number, z: number, yaw: number, len: number, h: number) {
  s.within([x, 0, z], yaw, 1, () => {
    s.box(len, h, 0.15, { ...stone(), at: [0, h / 2, 0] }); s.box(len, 0.72, 0.21, { ...stone(RUBBLE), at: [0, -0.14, 0.02] }); s.box(len, 0.025, 0.17, { ...stone(COURSE), at: [0, h * 0.62, 0] }); s.box(len, 0.03, 0.23, { ...stone(COURSE), at: [0, h, 0] });
    corbels(s, len, h - 0.035, 0.095); battlements(s, len, h + 0.01, 0.1); s.box(len, 0.05, 0.02, { ...wood(OAK), at: [0, h + 0.05, -0.11] });
    const n = Math.max(1, Math.round(len / 0.55)); for (let i = 0; i < n; i++) { const u = -len / 2 + ((i + 0.5) * len) / n; s.box(0.09, h * 0.7, 0.09, { ...stone(RUBBLE), at: [u, h * 0.35, 0.1] }); s.box(0.09, 0.05, 0.1, { ...stone(COURSE), at: [u, h * 0.7, 0.09], rot: [0.5, 0, 0] }); }
  });
}
/** A bell tower with a spire. */
function steeple(s: Shape, x: number, z: number, w: number, h: number, spire: number, kind: Roof = "slate") {
  s.within([x, 0, z], 0, 1, () => {
    s.box(w * 1.1, 0.7, w * 1.1, { ...stone(RUBBLE), at: [0, -0.2, 0] }); s.box(w, h, w, { ...stone(), at: [0, h / 2, 0] }); for (const k of [0.36, 0.7, 1]) s.box(w * 1.08, 0.028, w * 1.08, { ...stone(COURSE), at: [0, h * k, 0] });
    for (let q = 0; q < 4; q++) s.within([0, 0, 0], (q * Math.PI) / 2, 1, () => { for (const u of [-0.22, 0.22]) lancet(s, u * w, h * 0.84, w / 2 + 0.006, w * 0.2, h * 0.14); lancet(s, 0, h * 0.5, w / 2 + 0.006, 0.05, 0.14); s.box(0.05, h * 0.66, 0.05, { ...stone(RUBBLE), at: [w / 2, h * 0.33, w / 2] }); });
    s.tube(0.004, w * 0.62, spire, { ...SKY[kind], at: [0, h + spire / 2, 0] }, 8); for (const a of [-1, 1]) for (const b of [-1, 1]) s.tube(0.003, 0.03, 0.16, { ...stone(), at: [a * w * 0.46, h + 0.08, b * w * 0.46] }, 5);
    s.box(0.012, 0.15, 0.012, { m: M.metal, c: "#8f8158", at: [0, h + spire + 0.05, 0] }); s.box(0.07, 0.012, 0.012, { m: M.metal, c: "#8f8158", at: [0, h + spire + 0.075, 0] });
  });
}
/** A long stone hall with buttresses and pointed windows: church, great hall, infirmary. */
function nave(s: Shape, w: number, d: number, h: number, kind: Roof, pitch = 0.95) {
  const bays = Math.max(2, Math.round(w / 0.26)), rh = d * pitch; s.box(w + 0.06, 0.6, d + 0.06, { ...stone(RUBBLE), at: [0, -0.22, 0] }); s.box(w, h, d, { ...stone(), at: [0, h / 2, 0] }); s.box(w + 0.03, 0.025, d + 0.03, { ...stone(COURSE), at: [0, h, 0] }); s.ends(w, rh, d, { ...stone(), at: [0, h, 0] }); roof(s, w, rh, d, kind, [0, h, 0]);
  for (const q of [0, 1]) s.within([0, 0, 0], q * Math.PI, 1, () => { for (let i = 0; i < bays; i++) lancet(s, -w / 2 + ((i + 0.5) * w) / bays, h * 0.55, d / 2 + 0.006, 0.07, h * 0.42); for (let i = 0; i <= bays; i++) { const u = -w / 2 + (i * w) / bays; s.box(0.05, h * 0.84, 0.085, { ...stone(RUBBLE), at: [u, h * 0.42, d / 2 + 0.035] }); s.box(0.05, 0.06, 0.12, { ...stone(COURSE), at: [u, h * 0.85, d / 2 + 0.02], rot: [0.75, 0, 0] }); } });
  return h + rh;
}
function rose(s: Shape, y: number, z: number, r: number) { s.add(new THREE.CylinderGeometry(r, r, 0.014, 18), { m: M.glass, c: PANE, at: [0, y, z], rot: [Math.PI / 2, 0, 0] }); s.add(new THREE.TorusGeometry(r, 0.014, 5, 20), { ...stone(), at: [0, y, z + 0.004] }); for (let i = 0; i < 4; i++) s.box(r * 2, 0.009, 0.012, { ...stone(), at: [0, y, z + 0.008], rot: [0, 0, i * 0.785] }); }
/** A field tent, long along x. */
function tent(s: Shape, w: number, h: number, d: number) {
  const l = Math.hypot(h, d / 2), a = Math.atan2(h, d / 2); for (const q of [1, -1]) s.box(w, 0.012, l, { m: M.linen, c: LINEN, lay: "slab", at: [0, h / 2, (q * d) / 4], rot: [q * a, 0, 0] }); s.ends(w * 0.98, h * 0.98, d * 0.96, { m: M.linen, c: "#9f927a" });
  s.box(w + 0.06, 0.014, 0.014, { ...wood(), at: [0, h, 0] }); for (const x of [-1, 1]) { s.box(0.014, h + 0.05, 0.014, { ...wood(), at: [x * (w / 2 + 0.01), h / 2, 0] }); s.box(0.1, h * 0.7, 0.012, { m: M.linen, c: "#5b5142", at: [x * (w / 2 - 0.004), h * 0.34, 0], rot: [0, Math.PI / 2, 0] }); for (const q of [-1, 1]) s.box(0.004, 0.004, d * 0.36, { ...wood("#8a7a5c"), at: [x * w * 0.46, 0.09, q * d * 0.62], rot: [q * 0.75, 0, 0] }); }
}
/** A round pavilion for whoever is in charge. */
function pavilion(s: Shape, r: number, h: number) { s.tube(r, r * 1.03, h, { m: M.linen, c: LINEN, at: [0, h / 2, 0] }, 14); s.tube(0.01, r * 1.16, r * 1.25, { m: M.linen, c: LINEN, at: [0, h + r * 0.6, 0] }, 14); s.tube(r * 1.17, r * 1.17, 0.045, { ...TEAM, m: M.cloth, at: [0, h - 0.01, 0] }, 14); s.box(0.12, h * 0.86, 0.014, { m: M.linen, c: "#4d4437", at: [0, h * 0.42, r * 1.01] }); flag(s, 0, h + r * 1.2, 0, 0.34, 0.8); }

/** Each building sits on the ground plane, centred on its tiles, front to the south. */
export const BUILDS: Record<string, (s: Shape) => void> = {
  camp(s) {
    s.within([-0.12, 0, -0.38], 0.2, 1, () => pavilion(s, 0.3, 0.38));
    for (const [x, z, r, k] of [[-0.74, -0.02, 1.2, 1], [0.58, -0.44, -0.5, 1], [0.7, 0.2, -1.3, 0.9], [-0.55, 0.62, 2.2, 0.86]]) s.within([x, 0, z], r, k, () => tent(s, 0.52, 0.34, 0.42));
    for (let i = 0; i < 10; i++) { const a = i * 0.628; s.ball(0.026, { ...stone(COURSE), at: [0.08 + Math.cos(a) * 0.1, 0.012, 0.34 + Math.sin(a) * 0.1] }, 5); } for (let i = 0; i < 5; i++) s.tube(0.009, 0.013, 0.17, { m: M.ember, c: "#c9501c", at: [0.08, 0.055, 0.34], rot: [0.95, i * 1.257, 0] }, 5);
    for (const q of [-1, 1]) s.box(0.012, 0.26, 0.012, { ...wood(), at: [0.08 + q * 0.13, 0.12, 0.34] }); s.box(0.3, 0.012, 0.012, { ...wood(), at: [0.08, 0.25, 0.34] }); s.ball(0.04, { m: M.metal, c: "#2e2c2b", at: [0.08, 0.15, 0.34], scale: [1, 0.85, 1] }, 8);
    for (let i = 0; i < 26; i++) { const a = 2.5 + i * 0.121; s.tube(0.012, 0.02, 0.4 + (i % 3) * 0.03, { ...wood(OAK), at: [Math.cos(a) * 1.02, 0.14, Math.sin(a) * 1.0], rot: [0, i, 0.05] }, 5); }
    cart(s, 0.52, 0.72, 0.9); logs(s, -0.2, 0.78, 4); sacks(s, 0.3, -0.12); barrel(s, 0.4, -0.05); barrel(s, 0.33, 0.02); crates(s, -0.4, 0.28);
  },
  /** Three kinds of house share one street. */
  house(s) { s.within([0, 0, -0.02], Math.PI / 2, 1, () => block(s, { w: 0.78, d: 0.54, floors: 2, wall: "stone", upper: "timber", jetty: 0.06, roof: "tile", pitch: 0.82, chimney: -0.28, door: null })); s.within([0, 0, 0.375], 0, 1, () => { door(s, -0.1, 0); pane(s, 0.12, 0.23, 0.006, 0.09, 0.13, true); }); s.box(0.62, 0.022, 0.012, { ...TEAM, at: [0, 0.415, 0.41] }); barrel(s, 0.36, 0.32, 0.034); logs(s, -0.42, -0.1, 2); },
  house2(s) { block(s, { w: 0.82, d: 0.5, floors: 1, wall: "plaster", roof: "thatch", pitch: 0.92, chimney: 0.32, door: -0.12, shutters: true }); s.within([0.1, 0, -0.36], 0, 1, () => { s.box(0.5, 0.26, 0.22, { ...SKIN.plank, at: [0, 0.13, 0] }); s.box(0.56, 0.05, 0.3, { ...SKY.thatch, lay: "slab", at: [0, 0.31, -0.01], rot: [-0.42, 0, 0] }); }); s.box(0.3, 0.02, 0.012, { ...TEAM, at: [-0.1, 0.35, 0.262] }); rail(s, -0.45, 0.45, 0.45, 0.45); rail(s, -0.45, 0.45, -0.45, -0.1); logs(s, 0.36, 0.36, 3); },
  house3(s) { s.within([-0.06, 0, -0.1], 0, 1, () => block(s, { w: 0.74, d: 0.46, floors: 2, wall: "timber", jetty: 0.05, roof: "shingle", pitch: 0.8, chimney: 0.34, door: -0.2 })); s.within([0.17, 0, 0.2], Math.PI / 2, 1, () => block(s, { w: 0.42, d: 0.38, floors: 1, wall: "stone", roof: "shingle", pitch: 0.8, door: null })); s.box(0.012, 0.022, 0.34, { ...TEAM, at: [-0.44, 0.42, -0.1] }); hanging(s, 0.17, 0.27, 0.42, 0.1, 0.2); barrel(s, -0.32, 0.26, 0.034); sacks(s, -0.2, 0.3); },
  storehouse(s) {
    s.within([0, 0, -0.12], 0, 1, () => { const h = nave(s, 1.62, 0.98, 0.62, "tile", 0.72); s.box(0.1, 0.14, 0.1, { ...wood(), at: [0, h + 0.03, 0] }); hip(s, 0.12, 0.12, 0.12, "tile", [0, h + 0.1, 0]); });
    for (const x of [-0.4, 0.4]) s.within([x, 0, 0.42], Math.PI / 2, 1, () => { s.box(0.3, 0.62, 0.42, { ...SKIN.stone, at: [0, 0.31, 0] }); s.ends(0.3, 0.26, 0.42, { ...SKIN.stone, at: [0, 0.62, 0] }); roof(s, 0.3, 0.26, 0.42, "tile", [0, 0.62, 0]); });
    for (const x of [-0.4, 0.4]) { s.box(0.28, 0.46, 0.02, { ...wood("#392a1f"), at: [x, 0.23, 0.575] }); s.box(0.012, 0.46, 0.026, { ...wood(), at: [x, 0.23, 0.578] }); s.box(0.36, 0.03, 0.03, { ...wood(), at: [x, 0.475, 0.58] }); } hanging(s, 0, 0.36, 0.39, 0.16, 0.34);
    logs(s, -0.86, 0.62, 5); logs(s, -0.86, 0.34, 4); sacks(s, 0.02, 0.7); sacks(s, 0.12, 0.82); crates(s, 0.74, 0.7); crates(s, 0.82, 0.86); barrel(s, 0.08, 0.6); barrel(s, -0.06, 0.62); cart(s, 0.3, 0.84, 1.3);
  },
  village(s) {
    s.within([-0.1, 0, -0.78], 0, 1, () => { nave(s, 1.1, 0.54, 0.62, "slate"); steeple(s, -0.72, 0, 0.38, 1.5, 1.2); s.within([0.55, 0, 0], Math.PI / 2, 1, () => rose(s, 0.72, 0.006, 0.1)); s.box(0.34, 0.34, 0.3, { ...stone(), at: [0.1, 0.17, 0.38] }); roof(s, 0.34, 0.2, 0.3, "slate", [0.1, 0.34, 0.38]); });
    const homes: [number, number, number, House][] = [
      [1.02, -0.96, 1.5, { w: 0.7, d: 0.46, floors: 2, wall: "stone", upper: "timber", jetty: 0.05, roof: "tile", pitch: 0.8, chimney: 0.3 }], [1.16, -0.14, 1.42, { w: 0.64, d: 0.44, floors: 3, wall: "stone", upper: "timber", jetty: 0.04, roof: "tile", pitch: 0.85, chimney: -0.3 }], [-1.16, -0.16, 1.62, { w: 0.68, d: 0.44, floors: 2, wall: "timber", jetty: 0.05, roof: "tile", pitch: 0.85, chimney: -0.3 }],
      [-1.1, 0.62, 1.5, { w: 0.62, d: 0.42, floors: 2, wall: "plaster", upper: "timber", jetty: 0.05, roof: "shingle", pitch: 0.8, chimney: 0.3 }], [-0.92, 1.24, 0.08, { w: 0.7, d: 0.42, floors: 1, wall: "plaster", roof: "thatch", pitch: 0.95, chimney: 0.3, shutters: true }], [1.18, 0.6, -1.52, { w: 0.6, d: 0.42, floors: 2, wall: "plaster", upper: "timber", jetty: 0.05, roof: "tile", pitch: 0.8 }],
      [0.98, 1.24, 0.12, { w: 0.72, d: 0.42, floors: 1, wall: "stone", roof: "tile", pitch: 0.9, chimney: -0.32, dormers: 2 }], [0.12, 1.2, -0.06, { w: 0.62, d: 0.42, floors: 2, wall: "stone", upper: "timber", jetty: 0.05, roof: "shingle", pitch: 0.8, chimney: 0.32 }],
    ];
    for (const [x, z, r, o] of homes) s.within([x, 0, z], r, 1, () => block(s, o));
    for (let i = 0; i < 3; i++) s.tube(0.22 - i * 0.05, 0.22 - i * 0.05, 0.035, { ...stone(), at: [0.1, 0.015 + i * 0.035, 0.32] }, 8); s.tube(0.024, 0.034, 0.56, { ...stone(), at: [0.1, 0.38, 0.32] }, 8); s.box(0.16, 0.03, 0.03, { ...stone(), at: [0.1, 0.58, 0.32] });
    s.tube(0.1, 0.11, 0.12, { ...stone(RUBBLE), at: [-0.42, 0.06, 0.5] }, 12); for (const x of [-0.1, 0.1]) s.box(0.016, 0.34, 0.016, { ...wood(), at: [-0.42 + x, 0.17, 0.5] }); roof(s, 0.22, 0.09, 0.2, "shingle", [-0.42, 0.33, 0.5]);
    for (const [x, z, r] of [[0.56, 0.16, 0.3], [0.52, 0.6, -0.2]]) s.within([x, 0, z], r, 1, () => { for (const a of [-0.16, 0.16]) for (const b of [-0.1, 0.1]) s.box(0.013, 0.34, 0.013, { ...wood(), at: [a, 0.16, b] }); s.box(0.4, 0.012, 0.3, { m: M.linen, c: z > 0.4 ? "#7f6a4a" : "#8a5a44", lay: "slab", at: [0, 0.34, 0], rot: [0.25, 0, 0] }); s.box(0.34, 0.13, 0.14, { ...wood(OAK), at: [0, 0.075, 0.03] }); });
    cart(s, -0.2, 0.86, 0.6); sacks(s, 0.7, 0.36); barrel(s, -0.66, 0.4); barrel(s, -0.72, 0.46); crates(s, 0.62, 0.84); logs(s, -0.5, 1.5, 4); rail(s, -1.35, 1.52, -0.7, 1.52); flag(s, 0.42, 0, -0.02, 1.25, 1.3);
  },
  keep(s) {
    const R = 2.2, H = 1.12, yard = 0.42;
    s.box(5.0, 0.7, 5.0, { ...stone(COURSE), at: [0, -0.31, 0] });
    // The outer wall with its towers and the gate between two of them.
    curtain(s, 0, -R, Math.PI, 4.1, H); curtain(s, -R, 0, -Math.PI / 2, 4.1, H); curtain(s, R, 0, Math.PI / 2, 4.1, H); for (const q of [-1, 1]) curtain(s, q * 1.3, R, 0, 1.6, H);
    for (const [x, z, p] of [[-R, -R, 1], [R, -R, 1], [-R, R, 1], [R, R, 1]]) drum(s, x, z, 0.36, 2.15, 1.05, p, 22); for (const q of [-1, 1]) { drum(s, q * (R + 0.05), -0.75, 0.25, 1.75, 0.7); drum(s, q * (R + 0.05), 0.8, 0.25, 1.75, 0.7); drum(s, q * 0.78, -R - 0.05, 0.25, 1.75, 0.7); }
    for (const q of [-1, 1]) drum(s, q * 0.42, R + 0.1, 0.27, 2.05, 0.8, 1, 20); s.box(0.6, 1.62, 0.56, { ...stone(), at: [0, 0.81, R] }); s.within([0, 0, R], 0, 1, () => { corbels(s, 0.42, 1.58, 0.3); battlements(s, 0.42, 1.62, 0.31); });
    s.box(0.32, 0.52, 0.02, { ...wood("#1d1713"), at: [0, 0.26, R + 0.285] }); s.box(0.226, 0.226, 0.02, { ...wood("#1d1713"), at: [0, 0.52, R + 0.284], rot: [0, 0, 0.785] }); for (let i = 0; i < 7; i++) s.box(0.012, 0.6, 0.016, { m: M.metal, c: "#4d5054", at: [-0.13 + i * 0.043, 0.32, R + 0.302] }); for (let i = 0; i < 5; i++) s.box(0.3, 0.012, 0.016, { m: M.metal, c: "#4d5054", at: [0, 0.1 + i * 0.11, R + 0.302] });
    s.box(0.44, 0.05, 0.6, { ...wood(OAK), at: [0, 0.02, R + 0.56], rot: [0.05, 0, 0] }); hanging(s, 0, 1.14, R + 0.29, 0.22, 0.6);
    // The inner ward stands on a terrace, and the great tower on that.
    s.within([0, 0, -0.62], 0, 1, () => {
      s.box(2.9, yard + 0.5, 2.2, { ...stone(RUBBLE), at: [0, yard / 2 - 0.25, 0] }); s.box(2.96, 0.04, 2.26, { ...stone(COURSE), at: [0, yard, 0] }); for (let i = 0; i < 9; i++) for (const q of [-1, 1]) s.box(0.12, yard * 0.9, 0.14, { ...stone(RUBBLE), at: [-1.3 + i * 0.325, yard * 0.45, q * 1.14] });
      for (let i = 0; i < 9; i++) s.box(0.62, 0.05, 0.08, { ...stone(), at: [0.72, yard - 0.02 - i * 0.047, 1.17 + i * 0.075] });
      s.within([0, yard, 0], 0, 1, () => {
        s.within([-0.55, 0, -0.1], 0, 1, () => {
          const w = 1.36, d = 1.24, h = 3.05; s.box(w * 1.09, 0.42, d * 1.09, { ...stone(RUBBLE), at: [0, 0.2, 0] }); s.box(w, h, d, { ...stone(), at: [0, h / 2, 0] }); for (const k of [0.24, 0.46, 0.68, 0.88]) s.box(w + 0.04, 0.032, d + 0.04, { ...stone(COURSE), at: [0, h * k, 0] });
          for (const [yaw, len, off] of [[0, w, d / 2], [Math.PI, w, d / 2], [Math.PI / 2, d, w / 2], [-Math.PI / 2, d, w / 2]]) s.within([0, 0, 0], yaw, 1, () => { corbels(s, len * 0.78, h - 0.035, off + 0.025); battlements(s, len * 0.78, h, off + 0.025, 0.06); for (const x of [-0.36, 0, 0.36]) { lancet(s, x, h * 0.78, off + 0.006, 0.075, 0.26); lancet(s, x, h * 0.57, off + 0.006, 0.075, 0.3); lancet(s, x, h * 0.35, off + 0.006, 0.055, 0.18); } for (const x of [-0.18, 0.18]) { s.box(0.09, h * 0.95, 0.07, { ...stone(RUBBLE), at: [x, h * 0.475, off + 0.015] }); s.box(0.11, h * 0.4, 0.1, { ...stone(RUBBLE), at: [x, h * 0.2, off + 0.025] }); } });
          for (const a of [-1, 1]) for (const b of [-1, 1]) drum(s, (a * w) / 2, (b * d) / 2, 0.17, h + (a < 0 && b < 0 ? 1.0 : 0.42), 0.68, a < 0 && b < 0 ? 1.3 : 0, 16);
          s.box(w * 0.74, 0.3, d * 0.74, { ...stone(RUBBLE), at: [0, h + 0.15, 0] }); for (let q = 0; q < 4; q++) s.within([0, 0, 0], (q * Math.PI) / 2, 1, () => { for (const x of [-0.2, 0, 0.2]) pane(s, x, h + 0.18, (q % 2 ? w : d) * 0.37 + 0.004, 0.07, 0.14); }); hip(s, w * 0.78, 1.15, d * 0.78, "slate", [0, h + 0.28, 0], 0.34); for (const x of [-0.17, 0.17]) s.tube(0.005, 0.01, 0.2, { m: M.metal, c: "#8f8158", at: [x, h + 1.5, 0] }, 5); flag(s, 0, h + 1.38, 0, 0.8, 2.4); for (const x of [-0.42, 0.42]) hanging(s, x, h * 0.6, d / 2 + 0.05, 0.2, 0.95);
          s.within([0, 0, d / 2 + 0.2], 0, 1, () => { s.box(0.46, 0.72, 0.42, { ...stone(), at: [0, 0.36, 0] }); s.within([0, 0.72, 0], Math.PI / 2, 1, () => { s.ends(0.42, 0.3, 0.46, { ...stone(), at: [0, 0, 0] }); roof(s, 0.42, 0.3, 0.46, "slate", [0, 0, 0]); }); s.box(0.2, 0.4, 0.02, { ...wood("#241b15"), at: [0, 0.2, 0.215] }); s.box(0.14, 0.14, 0.018, { ...wood("#241b15"), at: [0, 0.4, 0.214], rot: [0, 0, 0.785] }); });
        });
        // The great hall and its kitchen, set across the ward.
        s.within([0.84, 0, -0.18], Math.PI / 2, 1, () => { nave(s, 1.62, 0.72, 1.02, "slate", 1.0); for (const x of [-0.55, 0.55]) { s.box(0.13, 0.95, 0.13, { ...stone(RUBBLE), at: [x, 1.5, -0.2] }); s.box(0.16, 0.035, 0.16, { ...stone(COURSE), at: [x, 1.97, -0.2] }); } s.box(0.16, 0.2, 0.16, { ...wood(), at: [0, 1.78, 0] }); s.tube(0.004, 0.13, 0.42, { ...SKY.slate, at: [0, 2.08, 0] }, 8); });
        for (const q of [-1, 1]) drum(s, q * 1.42, 1.06, 0.17, 0.86, 0.46, 0, 14); drum(s, 1.42, -1.06, 0.17, 0.98, 0.5, 0, 14); s.within([-0.72, 0, 1.08], 0, 1, () => battlements(s, 1.2, 0, 0)); s.within([1.22, 0, 1.08], 0, 1, () => battlements(s, 0.26, 0, 0));
      });
    });
    // Chapel, stables, barracks and workshops along the lower yard.
    s.within([-1.5, 0, 1.12], Math.PI / 2, 1, () => { nave(s, 1.02, 0.46, 0.66, "slate", 1.1); steeple(s, 0.62, 0, 0.24, 1.0, 0.62); }); s.within([1.58, 0, 1.22], -Math.PI / 2, 1, () => block(s, { w: 1.08, d: 0.46, floors: 2, wall: "stone", upper: "timber", jetty: 0.05, roof: "tile", pitch: 0.8, chimney: 0.3, dormers: 3 }));
    s.within([0.86, 0, 1.62], 0.05, 1, () => block(s, { w: 0.6, d: 0.38, floors: 1, wall: "plaster", roof: "thatch", pitch: 0.95, chimney: -0.3 })); s.within([-0.72, 0, 1.68], -0.04, 1, () => { s.box(0.66, 0.34, 0.34, { ...SKIN.plank, at: [0, 0.17, 0] }); s.ends(0.66, 0.26, 0.34, { ...SKIN.plank, at: [0, 0.34, 0] }); roof(s, 0.66, 0.26, 0.34, "shingle", [0, 0.34, 0]); s.box(0.4, 0.26, 0.012, { ...wood("#231b15"), at: [0, 0.13, -0.176] }); });
    s.tube(0.1, 0.11, 0.13, { ...stone(RUBBLE), at: [0.12, 0.08, 1.22] }, 12); for (const x of [-0.1, 0.1]) s.box(0.016, 0.34, 0.016, { ...wood(), at: [0.12 + x, 0.19, 1.22] }); roof(s, 0.22, 0.09, 0.2, "shingle", [0.12, 0.34, 1.22]);
    cart(s, 0.4, 1.5, 0.5); cart(s, -0.3, 1.36, 2.2); barrel(s, 1.16, 1.36); barrel(s, 1.24, 1.42); barrel(s, -1.12, 1.62); sacks(s, 0.56, 1.88); crates(s, 1.2, 0.86); crates(s, -1.1, 0.72); logs(s, -0.72, 1.98, 3); flag(s, 0.3, 0, 0.86, 1.0, 1.2);
  },
  farm(s) {
    s.within([0.56, 0, 0.3], 0, 1, () => block(s, { w: 0.62, d: 0.42, floors: 1, wall: "timber", roof: "thatch", pitch: 0.95, chimney: -0.3, shutters: true })); s.within([-0.45, 0, 0.7], 0, 1, () => { s.box(0.78, 0.4, 0.4, { ...SKIN.plank, at: [0, 0.2, 0] }); s.box(0.82, 0.4, 0.44, { ...stone(COURSE), at: [0, -0.14, 0] }); s.ends(0.78, 0.36, 0.4, { ...SKIN.plank, at: [0, 0.4, 0] }); roof(s, 0.78, 0.36, 0.4, "thatch", [0, 0.4, 0]); s.box(0.24, 0.3, 0.016, { ...wood("#2f241b"), at: [0, 0.15, 0.204] }); s.box(0.5, 0.018, 0.012, { ...TEAM, at: [0, 0.37, 0.206] }); });
    for (const [x, z, k] of [[0.32, 0.78, 1], [0.54, 0.84, 0.8]]) { s.tube(0.1 * k, 0.12 * k, 0.16 * k, { m: M.thatch, c: "#a08a55", at: [x, 0.08 * k, z] }, 10); s.tube(0.01, 0.12 * k, 0.13 * k, { m: M.thatch, c: "#a08a55", at: [x, 0.22 * k, z] }, 10); }
    rail(s, -0.97, -0.97, 0.97, -0.97); rail(s, -0.97, -0.97, -0.97, 0.97); rail(s, 0.97, -0.97, 0.97, 0.6); rail(s, 0.1, 0.0, 0.1, 0.44); cart(s, 0.8, 0.76, 0.3); sacks(s, 0.1, 0.62);
  },
  market(s) {
    // A hall on posts over an open trading floor, with stalls around it.
    s.within([0, 0, -0.32], 0, 1, () => {
      const w = 1.18, d = 0.62; for (let i = 0; i < 6; i++) for (const q of [-1, 0, 1]) { const x = -w / 2 + 0.04 + (i * (w - 0.08)) / 5; s.box(0.045, 0.56, 0.045, { ...wood(), at: [x, 0.2, (q * (d - 0.06)) / 2] }); if (q) for (const t of [-1, 1]) s.box(0.02, 0.13, 0.02, { ...wood(), at: [x + t * 0.05, 0.4, (q * (d - 0.06)) / 2], rot: [0, 0, t * -0.8] }); } s.box(w + 0.1, 0.4, d + 0.1, { ...stone(COURSE), at: [0, -0.17, 0] });
      s.within([0, 0.46, 0], 0, 1, () => { s.box(w + 0.08, 0.04, d + 0.08, { ...wood(), at: [0, 0.01, 0] }); s.box(w + 0.06, STOREY, d + 0.06, { ...SKIN.timber, at: [0, 0.03 + STOREY / 2, 0] }); framing(s, w + 0.06, STOREY, d + 0.06, 0.03); for (const q of [0, 1]) s.within([0, 0, 0], q * Math.PI, 1, () => { for (let i = 0; i < 6; i++) pane(s, -0.5 + i * 0.2, 0.27, d / 2 + 0.036, 0.08, 0.14); }); s.ends(w + 0.06, 0.52, d + 0.06, { ...SKIN.timber, at: [0, 0.43, 0] }); roof(s, w + 0.06, 0.52, d + 0.06, "tile", [0, 0.43, 0]); });
      s.box(0.2, 0.3, 0.2, { ...SKIN.timber, at: [0, 1.46, 0] }); s.within([0, 1.32, 0], 0, 1, () => framing(s, 0.2, 0.28, 0.2, 0)); hip(s, 0.22, 0.42, 0.22, "slate", [0, 1.6, 0]); flag(s, 0, 1.98, 0, 0.34, 0.9); hanging(s, -0.3, 0.68, d / 2 + 0.05, 0.13, 0.3); hanging(s, 0.3, 0.68, d / 2 + 0.05, 0.13, 0.3); for (const x of [-0.4, 0, 0.35]) { s.box(0.24, 0.1, 0.14, { ...wood(OAK), at: [x, 0.08, 0.02] }); sacks(s, x + 0.15, -0.12); }
    });
    ([[-0.68, 0.34, 0.5, "#7a5542"], [-0.18, 0.56, 0.1, "#676a52"], [0.38, 0.52, -0.2, "#8d7f68"], [0.8, 0.26, -0.7, "#7d7052"]] as const).forEach(([x, z, r, c], i) => s.within([x, 0, z], r, 1, () => {
      for (const a of [-0.19, 0.19]) for (const b of [-0.12, 0.12]) s.box(0.014, b > 0 ? 0.36 : 0.44, 0.014, { ...wood(), at: [a, b > 0 ? 0.16 : 0.2, b] }); s.box(0.46, 0.012, 0.36, { m: M.linen, c, lay: "slab", at: [0, 0.375, 0.02], rot: [0.27, 0, 0] }); s.box(0.46, 0.05, 0.008, { ...TEAM, m: M.cloth, at: [0, 0.3, 0.195] });
      s.box(0.4, 0.014, 0.17, { ...wood(OAK), at: [0, 0.16, 0.06] }); s.box(0.38, 0.13, 0.012, { ...wood(OAK), at: [0, 0.09, 0.13] }); for (let k = 0; k < 12; k++) s.ball(0.018, { m: M.plain, c: ["#8f3a28", "#a97a35", "#66742f", "#c1b28e"][(k + i) % 4], at: [-0.17 + (k % 6) * 0.067, 0.18, 0.03 + Math.floor(k / 6) * 0.05] }, 5);
    }));
    crates(s, -0.48, 0.8); barrel(s, 0.1, 0.84); barrel(s, 0.18, 0.88); cart(s, 0.62, 0.82, 1.1); sacks(s, -0.02, 0.78);
  },
  armory(s) {
    s.within([-0.2, 0, -0.38], 0, 1, () => { nave(s, 1.3, 0.66, 0.78, "slate", 0.72); for (const x of [-0.42, 0.42]) hanging(s, x, 0.52, 0.4, 0.14, 0.42); s.within([0, 0, 0.34], 0, 1, () => { s.box(0.34, 0.62, 0.16, { ...stone(), at: [0, 0.31, 0.04] }); s.box(0.2, 0.36, 0.02, { ...wood("#2c211a"), at: [0, 0.18, 0.125] }); s.box(0.14, 0.14, 0.018, { ...wood("#2c211a"), at: [0, 0.36, 0.124], rot: [0, 0, 0.785] }); battlements(s, 0.34, 0.62, 0.1); }); });
    square(s, 0.7, -0.42, 0.44, 1.72, { kind: "slate", h: 0.5 }); flag(s, 0.7, 2.36, -0.42, 0.36, 1.1);
    curtain(s, -0.88, 0.3, -Math.PI / 2, 0.9, 0.4); curtain(s, 0.88, 0.32, Math.PI / 2, 0.9, 0.4);
    for (let i = 0; i < 9; i++) { s.tube(0.006, 0.006, 0.44, { ...wood(OAK), at: [-0.62 + i * 0.045, 0.2, 0.42], rot: [0.2, 0, 0] }, 4); s.tube(0.001, 0.012, 0.05, { m: M.metal, c: IRON, at: [-0.62 + i * 0.045, 0.43, 0.467], rot: [0.2, 0, 0] }, 4); } s.box(0.42, 0.014, 0.014, { ...wood(), at: [-0.44, 0.28, 0.41] }); for (const x of [-0.65, -0.23]) s.box(0.016, 0.3, 0.016, { ...wood(), at: [x, 0.14, 0.4] });
    for (const x of [0.12, 0.4, 0.66]) { s.box(0.014, 0.32, 0.014, { ...wood(), at: [x, 0.15, 0.74] }); s.tube(0.09, 0.09, 0.03, { m: M.thatch, c: "#9d8a5a", at: [x, 0.25, 0.76], rot: [1.45, 0, 0] }, 14); s.tube(0.035, 0.035, 0.034, { ...TEAM, at: [x, 0.25, 0.762], rot: [1.45, 0, 0] }, 10); } for (const x of [-0.2, -0.44]) { s.box(0.016, 0.34, 0.016, { ...wood(), at: [x, 0.16, 0.76] }); s.box(0.18, 0.014, 0.014, { ...wood(), at: [x, 0.24, 0.76] }); s.tube(0.04, 0.05, 0.15, { m: M.linen, c: "#8d7d5c", at: [x, 0.22, 0.76] }, 8); }
    barrel(s, 0.66, 0.1); crates(s, 0.5, 0.16);
  },
  blacksmith(s) {
    s.within([-0.36, 0, -0.32], 0, 1, () => block(s, { w: 0.92, d: 0.68, floors: 2, wall: "stone", upper: "timber", jetty: 0.05, roof: "slate", pitch: 0.7, door: -0.2 }));
    s.within([0.52, 0, -0.38], 0, 1, () => { s.box(0.42, 0.9, 0.42, { ...stone(RUBBLE), at: [0, 0.25, 0] }); s.box(0.3, 0.3, 0.3, { ...stone(RUBBLE), at: [0, 0.82, 0] }); s.box(0.22, 1.0, 0.22, { ...stone(RUBBLE), at: [0, 1.4, 0] }); s.box(0.27, 0.04, 0.27, { ...stone(COURSE), at: [0, 1.88, 0] }); s.box(0.22, 0.15, 0.03, { m: M.ember, c: "#c4501e", at: [0, 0.24, 0.212] }); s.box(0.32, 0.04, 0.06, { ...stone(COURSE), at: [0, 0.34, 0.23] }); });
    for (const [x, z] of [[0.18, 0.42], [0.9, 0.42], [0.9, -0.1], [0.18, -0.02]]) s.box(0.035, 0.76, 0.035, { ...wood(), at: [x, 0.28, z] }); s.box(0.88, 0.035, 0.78, { ...SKY.shingle, lay: "slab", at: [0.54, 0.67, 0.13], rot: [0.2, 0, 0] });
    s.tube(0.05, 0.06, 0.12, { ...wood(), at: [0.5, 0.06, 0.16] }, 8); s.box(0.14, 0.035, 0.05, { m: M.metal, c: "#3f4347", at: [0.5, 0.15, 0.16] }); s.add(new THREE.ConeGeometry(0.02, 0.08, 6), { m: M.metal, c: "#3f4347", at: [0.6, 0.155, 0.16], rot: [0, 0, -1.57] }); s.tube(0.07, 0.06, 0.1, { ...wood("#4a3a2c"), at: [0.74, 0.05, 0.3] }, 10);
    s.box(0.3, 0.02, 0.1, { ...wood(OAK), at: [0.3, 0.17, 0.36] }); for (let i = 0; i < 6; i++) s.box(0.012, 0.18, 0.02, { m: M.metal, c: IRON, at: [-0.34 + i * 0.05, 0.12, 0.14], rot: [0.25, 0, 0.05 * i] }); for (let i = 0; i < 6; i++) s.box(0.26, 0.022, 0.035, { m: M.metal, c: "#5b6066", at: [-0.58 + (i % 2) * 0.03, 0.016 + Math.floor(i / 2) * 0.024, 0.44 + (i % 2) * 0.045], rot: [0, i * 0.05, 0] });
    hanging(s, -0.02, 0.62, 0.08, 0.13, 0.3); barrel(s, 0.82, 0.62); logs(s, -0.2, 0.7, 4); for (let i = 0; i < 9; i++) s.ball(0.045, { m: M.plain, c: SOOT, at: [0.2 + (i % 4) * 0.055, 0.02 + Math.floor(i / 5) * 0.04, 0.7 + (i % 3) * 0.05] }, 5);
  },
  hospital(s) {
    s.within([0.06, 0, -0.44], 0, 1, () => { nave(s, 1.3, 0.56, 0.72, "tile", 0.95); steeple(s, -0.78, 0.02, 0.34, 1.42, 0.8, "tile"); s.within([0.65, 0, 0], Math.PI / 2, 1, () => rose(s, 0.8, 0.006, 0.1)); });
    // The cloister, open to the south.
    s.within([0.62, 0, 0.26], Math.PI / 2, 1, () => block(s, { w: 0.74, d: 0.4, floors: 2, wall: "stone", upper: "plaster", roof: "tile", pitch: 0.75, chimney: 0.3 })); s.within([-0.72, 0, 0.3], Math.PI / 2, 1, () => block(s, { w: 0.66, d: 0.36, floors: 1, wall: "stone", roof: "tile", pitch: 0.8 }));
    for (let i = 0; i < 7; i++) s.box(0.028, 0.32, 0.028, { ...stone(), at: [-0.44 + i * 0.13, 0.14, 0.0] }); s.box(0.9, 0.03, 0.05, { ...stone(COURSE), at: [-0.05, 0.31, 0.0] }); s.box(0.94, 0.03, 0.26, { ...SKY.tile, lay: "slab", at: [-0.05, 0.38, -0.08], rot: [0.55, 0, 0] });
    for (const x of [-0.26, 0.16]) for (const z of [0.3, 0.52]) s.box(0.22, 0.03, 0.12, { m: M.leaf, c: TURF, at: [x, 0.012, z] }); s.tube(0.06, 0.065, 0.08, { ...stone(RUBBLE), at: [-0.05, 0.04, 0.41] }, 10);
    s.box(0.24, 0.36, 0.01, { m: M.linen, c: "#cfc6b4", at: [0.0, 0.66, -0.135] }); s.box(0.04, 0.24, 0.014, { m: M.linen, c: "#86261f", at: [0.0, 0.66, -0.132] }); s.box(0.16, 0.04, 0.014, { m: M.linen, c: "#86261f", at: [0.0, 0.69, -0.132] });
    s.box(0.3, 0.26, 0.012, { m: M.linen, c: "#bfb5a0", at: [-0.05, 0.22, 0.78], rot: [-0.9, 0, 0] }); for (const x of [-0.16, 0.08]) { s.box(0.11, 0.03, 0.24, { ...wood(OAK), at: [x, 0.05, 0.72] }); s.box(0.1, 0.025, 0.23, { m: M.linen, c: "#cfc6b4", at: [x, 0.075, 0.72] }); } hanging(s, 0.38, 0.3, 0.26, 0.012, 0.012); flag(s, 0.32, 0, 0.8, 0.7, 0.9); barrel(s, 0.36, 0.7);
  },
  tower(s) {
    drum(s, 0, 0, 0.25, 2.1, 0, 0, 20); s.tube(0.27, 0.27, 0.36, { ...SKIN.plank, at: [0, 2.34, 0] }, 14); for (let i = 0; i < 8; i++) { const a = i * 0.785; s.box(0.08, 0.1, 0.02, { m: M.glass, c: PANE, at: [Math.sin(a) * 0.268, 2.4, Math.cos(a) * 0.268], rot: [0, a, 0] }); } s.tube(0.004, 0.36, 0.62, { ...SKY.slate, at: [0, 2.82, 0] }, 16); flag(s, 0, 3.08, 0, 0.36, 1);
    door(s, 0, 0.3, 0.13, 0.28, stone()); hanging(s, 0, 1.5, 0.265, 0.13, 0.52); crates(s, 0.32, 0.26); s.within([-0.3, 0, -0.2], 0.8, 1, () => { s.box(0.32, 0.28, 0.24, { ...SKIN.stone, at: [0, 0.14, 0] }); s.box(0.38, 0.03, 0.32, { ...SKY.shingle, lay: "slab", at: [0, 0.32, 0], rot: [0.3, 0, 0] }); });
  },
  dock(s) {
    for (let i = 0; i < 26; i++) s.box(1.8, 0.022, 0.062, { ...wood(["#6d5742", "#614c39", "#75604a"][i % 3]), at: [((i * 7) % 5) * 0.006, 0.2, -0.88 + i * 0.07] }); for (const x of [-0.84, -0.28, 0.28, 0.84]) for (const z of [-0.84, -0.28, 0.28, 0.84]) s.tube(0.028, 0.034, 1.3 + ((x + z) % 0.3), { ...wood(), at: [x, -0.32, z] }, 7); for (const z of [-0.6, 0, 0.6]) s.box(1.76, 0.04, 0.04, { ...wood(), at: [0, 0.16, z] });
    s.within([-0.36, 0.2, -0.46], 0, 1, () => { s.box(0.9, STOREY + 0.06, 0.56, { ...SKIN.plank, at: [0, 0.22, 0] }); s.ends(0.9, 0.42, 0.56, { ...SKIN.plank, at: [0, 0.45, 0] }); roof(s, 0.9, 0.42, 0.56, "shingle", [0, 0.45, 0]); s.box(0.3, 0.34, 0.016, { ...wood("#2f251c"), at: [0.1, 0.17, 0.285] }); pane(s, -0.26, 0.26, 0.287); });
    s.within([0.52, 0.2, 0.22], 0.5, 1, () => { s.box(0.22, 0.24, 0.22, { ...wood(OAK), at: [0, 0.12, 0] }); s.box(0.05, 1.05, 0.05, { ...wood(), at: [0, 0.52, 0] }); s.box(0.86, 0.04, 0.04, { ...wood(), at: [0.26, 1.08, 0], rot: [0, 0, 0.36] }); s.box(0.03, 0.5, 0.03, { ...wood(), at: [0.18, 0.86, 0], rot: [0, 0, -0.7] }); s.box(0.006, 0.7, 0.006, { m: M.linen, c: "#8d7a56", at: [0.64, 0.88, 0] }); s.box(0.12, 0.1, 0.12, { ...wood("#7b6146"), at: [0.64, 0.5, 0] }); });
    s.within([0, 0.2, 0], 0, 1, () => { crates(s, -0.68, 0.24); barrel(s, -0.4, 0.3); barrel(s, -0.3, 0.26); sacks(s, 0.05, 0.62); barrel(s, 0.7, -0.6); s.add(new THREE.TorusGeometry(0.06, 0.016, 5, 12), { m: M.linen, c: "#8d7a56", at: [0.3, 0.02, 0.7], rot: [Math.PI / 2, 0, 0] }); s.add(new THREE.PlaneGeometry(0.5, 0.26, 5, 2), { m: M.linen, c: "#77705e", at: [0.34, 0.16, -0.62], rot: [-0.5, 0.3, 0] }); }); flag(s, -0.82, 0.2, 0.78, 0.85, 1);
  },
};
/** These four stand on three-tile plots: a larger main building, with yards, sheds and stores filling the rest. */
/** How much larger the field is than the shape it was drawn as, and what stands on it, as rectangles around the middle of the plot. */
export const FIELD = 1.42;
export const YARD: [number, number, number, number][] = [[0.56 * FIELD, 0.3 * FIELD, 0.31 * FIELD, 0.21 * FIELD], [-0.45 * FIELD, 0.7 * FIELD, 0.39 * FIELD, 0.2 * FIELD], [1.02, 0.98, 0.17, 0.17]];
function grain(s: Shape) {
  // Standing grain, row by row, as ragged curtains of stalks.
  const pos: number[] = [], rnd = (n: number) => { const v = Math.sin(n * 127.1) * 43758.5; return v - Math.floor(v); };
  for (let r = 0; r < 15; r++) for (let i = 0; i < 74; i++) { const x = -0.9 + i * 0.0216, z = -0.9 + r * 0.088 + (rnd(i + r * 91) - 0.5) * 0.03, h = 0.1 + rnd(i * 3 + r * 17) * 0.055, lean = (rnd(i * 7 + r) - 0.5) * 0.03, k = i % 2; if (x > 0.12 && z > 0.02) continue; pos.push(x - 0.02, 0, z - k * 0.014, x + 0.02, 0, z + k * 0.014, x + lean, h, z + lean); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => [0.1, 0.8, 0.58][i % 3]), 3)); s.add(g, { m: M.crop, c: "#a08748" });
}
const grand = (type: "farm" | "market" | "armory" | "hospital", k: number, at: V3, more: (s: Shape) => void) => { const core = BUILDS[type]!; BUILDS[type] = (s) => { s.within(at, 0, k, () => core(s)); more(s); }; };
grand("farm", FIELD, [0, 0, 0], (s) => {
  s.within([1.02, 0, 0.98], -0.3, 1, () => { s.tube(0.16, 0.17, 0.62, { ...stone(RUBBLE), at: [0, 0.31, 0] }, 14); s.tube(0.004, 0.22, 0.3, { ...SKY.shingle, at: [0, 0.77, 0] }, 14); });
  for (const [x, z] of [[0.62, 1.2], [0.8, 1.24], [0.7, 1.08]]) s.tube(0.07, 0.09, 0.14, { m: M.thatch, c: "#a08a55", at: [x, 0.07, z] }, 10);
});
grand("market", 1.34, [0, 0, -0.1], (s) => {
  for (const [x, z, r, c] of [[-1.14, -0.62, 1.4, "#7d7052"], [1.18, -0.5, -1.5, "#7a5542"], [-0.62, 1.2, 0.2, "#8d7f68"], [0.24, 1.26, -0.1, "#676a52"]] as const) s.within([x, 0, z], r, 1.15, () => {
    for (const a of [-0.19, 0.19]) for (const b of [-0.12, 0.12]) s.box(0.014, b > 0 ? 0.36 : 0.44, 0.014, { ...wood(), at: [a, b > 0 ? 0.16 : 0.2, b] }); s.box(0.46, 0.012, 0.36, { m: M.linen, c, lay: "slab", at: [0, 0.375, 0.02], rot: [0.27, 0, 0] }); s.box(0.4, 0.014, 0.17, { ...wood(OAK), at: [0, 0.16, 0.06] }); sacks(s, -0.1, -0.02); crates(s, 0.1, -0.02);
  });
  cart(s, 1.1, 0.96, 2.4); barrel(s, 1.26, 0.6); barrel(s, 1.34, 0.66); crates(s, -1.22, 0.24); flag(s, -1.28, 0, 1.24, 0.9, 1.1); flag(s, 1.3, 0, 1.26, 0.9, 1.1);
});
grand("armory", 1.36, [0, 0, -0.06], (s) => {
  s.within([-1.0, 0, 0.92], 0.5, 1, () => { s.tube(0.24, 0.27, 0.3, { m: M.linen, c: "#b9ae97", at: [0, 0.15, 0] }, 12); s.tube(0.01, 0.31, 0.28, { m: M.linen, c: "#b9ae97", at: [0, 0.44, 0] }, 12); s.box(0.12, 0.22, 0.014, { ...TEAM, m: M.cloth, at: [0, 0.13, 0.265] }); });
  square(s, -1.12, -1.02, 0.36, 1.5, { kind: "slate", h: 0.46 }); flag(s, -1.12, 1.98, -1.02, 0.34, 1.1); cart(s, 1.12, 0.92, 1.2); crates(s, 1.2, 0.36); barrel(s, 0.98, 0.5); logs(s, 0.1, 1.3, 3); flag(s, 1.3, 0, 1.28, 0.9, 1.1);
});
grand("hospital", 1.36, [0, 0, -0.06], (s) => {
  for (const x of [-1.24, -1.0, 1.02, 1.24]) for (const z of [0.86, 1.16]) { s.box(0.17, 0.05, 0.24, { ...wood(), at: [x, 0.02, z] }); for (let i = 0; i < 4; i++) s.ball(0.035, { m: M.leaf, c: ["#5d6b3a", "#71733f", "#4e6040"][(i + (x > 0 ? 1 : 0)) % 3], at: [x + ((i % 2) - 0.5) * 0.08, 0.06, z + (i > 1 ? 0.06 : -0.06)] }, 6); }
  s.tube(0.09, 0.1, 0.13, { ...stone(RUBBLE), at: [0.62, 0.06, 1.2] }, 12); cart(s, -0.5, 1.24, 1.7); logs(s, 1.28, -0.5, 3); rail(s, -1.4, 1.38, -0.3, 1.38); rail(s, 0.3, 1.38, 1.4, 1.38);
});
/** Where smoke leaves each building, from its centre. */
/** The field without its grain, for when real stalks stand there. */
BUILDS.yard = BUILDS.farm; { const yard = BUILDS.farm!; BUILDS.farm = (s) => { s.within([0, 0, 0], 0, FIELD, () => grain(s)); yard(s); }; }

export const SMOKE: Record<string, V3> = { camp: [0.08, 0.26, 0.34], house: [0.06, 1.42, 0.22], house2: [0.26, 0.98, -0.06], house3: [0.19, 1.34, -0.16], village: [1.05, 1.5, -0.32], keep: [0.64, 2.42, -1.35], farm: [0.53, 1.39, 0.36], armory: [-0.68, 2.04, -0.6], blacksmith: [0.52, 1.95, -0.38], hospital: [0.78, 1.74, 0.0] };
export const HOUSES = ["house", "house2", "house3"];

interface Look { tunic?: string; legs?: string; helm?: "iron" | "hood" | "straw" | "none"; mail?: boolean }
const FLESH = "#a5795a", LEATHER = "#3f2f23";
/** A grown person one unit tall, about seven heads high, facing south (+z). Swing moves limbs with each step; act raises the arm to strike or work. */
function person(s: Shape, o: Look, seated = false) {
  const legs = o.legs ?? "#4b4238", cloth: Pick<Part, "m" | "c"> = o.tunic ? { m: M.linen, c: o.tunic } : TEAM, spin = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 10);
  if (!seated) for (const x of [-0.055, 0.055]) {
    const q = { joint: [x, 0.5, 0] as V3, swing: x < 0 ? 1 : -1 };
    s.tube(0.048, 0.032, 0.42, { m: o.mail ? M.metal : M.linen, c: o.mail ? "#5e6368" : legs, at: [x, 0.29, 0], ...q }, 7); s.box(0.055, 0.05, 0.125, { m: M.plain, c: LEATHER, at: [x, 0.025, 0.022], ...q }); s.tube(0.038, 0.034, 0.13, { m: M.plain, c: LEATHER, at: [x, 0.11, 0], ...q }, 7);
  } else for (const x of [-0.13, 0.13]) { s.pill(0.042, 0.24, { m: o.mail ? M.metal : M.linen, c: o.mail ? "#5e6368" : legs, at: [x, 0.4, 0.06], rot: [0.5, 0, x * 1.4] }); s.box(0.05, 0.05, 0.12, { m: M.plain, c: LEATHER, at: [x * 1.25, 0.24, 0.13] }); }
  if (o.mail) s.add(spin([[0.128, 0.36], [0.112, 0.46], [0.1, 0.55], [0.12, 0.7], [0.128, 0.78], [0.07, 0.845], [0.05, 0.87]]), { m: M.metal, c: "#666b70", at: [0, 0, 0], scale: [1.02, 1, 0.7] });
  s.add(spin([[0.135, 0.4], [0.118, 0.48], [0.096, 0.56], [0.112, 0.68], [0.124, 0.765], [0.088, 0.825], [0.045, 0.85]]), { ...cloth, at: [0, 0, 0], scale: [o.mail ? 0.98 : 1.04, 1, o.mail ? 0.76 : 0.72] }); s.tube(0.104, 0.106, 0.026, { m: M.plain, c: LEATHER, at: [0, 0.555, 0], scale: [1.02, 1, 0.76] }, 10); s.box(0.03, 0.05, 0.02, { m: M.plain, c: LEATHER, at: [0.07, 0.525, 0.065] });
  s.tube(0.03, 0.036, 0.06, { m: M.skin, c: FLESH, at: [0, 0.862, 0] }, 7); s.ball(0.058, { m: M.skin, c: FLESH, at: [0, 0.925, 0.004], scale: [0.88, 1.2, 1] }, 10); s.box(0.014, 0.024, 0.02, { m: M.skin, c: FLESH, at: [0, 0.918, 0.06] });
  if (o.helm === "iron") { s.add(new THREE.SphereGeometry(0.068, 11, 6, 0, 6.284, 0, 1.62), { m: M.metal, c: "#7d838a", at: [0, 0.94, 0], scale: [0.98, 1.24, 1.06] }); s.tube(0.07, 0.07, 0.014, { m: M.metal, c: "#5d6268", at: [0, 0.937, 0], scale: [0.99, 1, 1.07] }, 11); s.box(0.012, 0.06, 0.014, { m: M.metal, c: "#5d6268", at: [0, 0.915, 0.068] }); s.add(new THREE.CylinderGeometry(0.066, 0.1, 0.09, 10, 1, true), { m: M.metal, c: "#5e6368", at: [0, 0.875, -0.008], scale: [1, 1, 0.86] }); }
  else if (o.helm === "hood") { s.add(new THREE.SphereGeometry(0.073, 10, 7, 0, 6.284, 0, 1.9), { m: M.linen, c: o.tunic ?? "#4a4a36", at: [0, 0.932, -0.012], scale: [0.95, 1.16, 1.06] }); s.add(new THREE.CylinderGeometry(0.06, 0.128, 0.09, 10, 1, true), { m: M.linen, c: o.tunic ?? "#4a4a36", at: [0, 0.835, 0], scale: [1, 1, 0.74] }); }
  else if (o.helm === "straw") { s.tube(0.045, 0.115, 0.03, { m: M.thatch, c: "#a48d5c", at: [0, 0.972, 0] }, 12); s.ball(0.056, { m: M.thatch, c: "#a48d5c", at: [0, 0.985, 0], scale: [1, 0.8, 1] }, 8); }
  else s.add(new THREE.SphereGeometry(0.063, 9, 6, 0, 6.284, 0, 1.6), { m: M.plain, c: "#35261b", at: [0, 0.938, -0.008], scale: [0.95, 1.15, 1.02] });
}
const arm = (s: Shape, x: number, c: Pick<Part, "m" | "c">, swing: number, act: number) => {
  const q = { joint: [x * 0.86, 0.79, 0] as V3, swing, act }; s.tube(0.036, 0.03, 0.19, { ...c, at: [x * 0.92, 0.71, 0], ...q }, 7); s.tube(0.029, 0.023, 0.17, { ...c, at: [x * 0.95, 0.55, 0.02], rot: [-0.22, 0, 0], ...q }, 7); s.ball(0.026, { m: M.skin, c: FLESH, at: [x * 0.95, 0.45, 0.042], ...q }, 6);
};
function shield(s: Shape, x: number, y: number, z: number, k = 1) {
  s.tube(0.15 * k, 0.15 * k, 0.02, { ...TEAM, at: [x, y, z], rot: [Math.PI / 2, 0, 0] }, 16); s.add(new THREE.TorusGeometry(0.15 * k, 0.009, 5, 18), { m: M.metal, c: "#5f6469", at: [x, y, z + 0.006] }); s.ball(0.034 * k, { m: M.metal, c: "#7d838a", at: [x, y, z + 0.012] }, 8);
}
function horse(s: Shape, coat: string, armored: boolean) {
  const hide: Pick<Part, "m" | "c"> = { m: M.skin, c: coat }, mane: Pick<Part, "m" | "c"> = { m: M.plain, c: "#1f1a17" };
  s.ball(0.17, { ...hide, at: [0, 0.78, 0.24], scale: [0.92, 1.1, 1.1] }, 11); s.ball(0.175, { ...hide, at: [0, 0.79, -0.28], scale: [0.98, 1.06, 1.1] }, 11); s.add(new THREE.CapsuleGeometry(0.155, 0.42, 3, 10), { ...hide, at: [0, 0.77, -0.02], rot: [Math.PI / 2, 0, 0], scale: [0.98, 1, 1.06] });
  s.add(new THREE.CylinderGeometry(0.062, 0.125, 0.44, 9), { ...hide, at: [0, 1.0, 0.44], rot: [0.62, 0, 0], scale: [0.72, 1, 1] }); s.ball(0.075, { ...hide, at: [0, 1.17, 0.57], scale: [0.72, 1, 1.1] }, 9); s.add(new THREE.CylinderGeometry(0.036, 0.062, 0.25, 8), { m: armored ? M.metal : M.skin, c: armored ? "#6d7278" : coat, at: [0, 1.11, 0.7], rot: [2.05, 0, 0], scale: [0.82, 1, 1] });
  for (const x of [-0.03, 0.03]) s.add(new THREE.ConeGeometry(0.017, 0.07, 5), { ...hide, at: [x, 1.265, 0.55], rot: [-0.1, 0, x * -4] }); s.box(0.018, 0.4, 0.07, { ...mane, at: [0, 1.06, 0.38], rot: [0.62, 0, 0] }); s.add(new THREE.CylinderGeometry(0.018, 0.045, 0.46, 7), { ...mane, at: [0, 0.62, -0.5], rot: [0.16, 0, 0] });
  ([[-0.09, 0.3, 1], [0.09, 0.3, -1], [-0.095, -0.32, -0.9], [0.095, -0.32, 0.9]] as const).forEach(([x, z, w]) => { const q = { joint: [x, 0.7, z] as V3, swing: w }, back = z < 0 ? -0.03 : 0; s.tube(0.062, 0.034, 0.32, { ...hide, at: [x, 0.54, z], ...q }, 7); s.tube(0.03, 0.022, 0.34, { ...hide, at: [x, 0.23, z + back], ...q }, 7); s.tube(0.026, 0.038, 0.06, { ...mane, at: [x, 0.035, z + back + 0.008], ...q }, 7); });
  for (const x of [-0.047, 0.047]) { s.ball(0.0135, { m: M.metal, c: "#120d0a", at: [x, 1.185, 0.622] }, 7); s.ball(0.007, { m: M.plain, c: "#1a1310", at: [x * 0.55, 1.055, 0.812] }, 5); }
  for (const [y, z, r] of [[1.085, 0.75, 0.056], [1.155, 0.62, 0.071]] as const) s.add(new THREE.TorusGeometry(r, 0.006, 4, 12), { m: M.plain, c: LEATHER, at: [0, y, z], rot: [0.48, 0, 0], scale: [0.86, 1, 1] });
  for (const x of [-1, 1]) { s.tube(0.0045, 0.0045, 0.6, { m: M.plain, c: LEATHER, at: [x * 0.068, 1.08, 0.48], rot: [1.72, 0, x * -0.05] }, 4); s.tube(0.005, 0.005, 0.3, { m: M.plain, c: LEATHER, at: [x * 0.192, 0.8, 0.045] }, 4); s.add(new THREE.TorusGeometry(0.028, 0.006, 4, 10), { m: M.metal, c: "#6d7278", at: [x * 0.194, 0.64, 0.05] }); }
  s.box(0.25, 0.03, 0.3, { m: M.plain, c: LEATHER, at: [0, 0.95, -0.02] }); s.box(0.2, 0.09, 0.04, { m: M.plain, c: LEATHER, at: [0, 0.99, -0.18] });
  if (armored) { s.add(new THREE.CylinderGeometry(0.212, 0.25, 0.42, 20, 1, true), { ...TEAM, m: M.team, at: [0, 0.7, -0.01], scale: [0.98, 1, 2.3] }); s.add(new THREE.SphereGeometry(0.217, 20, 9, 0, 6.284, 0, 1.6), { ...TEAM, at: [0, 0.8, -0.01], scale: [0.96, 0.86, 2.26] }); s.add(new THREE.CylinderGeometry(0.098, 0.17, 0.36, 14, 1, true), { ...TEAM, at: [0, 0.98, 0.43], rot: [0.62, 0, 0], scale: [0.8, 1, 1.16] }); }
}
function hull(s: Shape, L: number, W: number, H: number, c: string) {
  const n = 10, pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n, z = (t - 0.5) * L, k = Math.pow(Math.sin(Math.PI * Math.min(0.985, 0.09 + t * 0.9)), 0.62), up = Math.pow(Math.abs(t - 0.5) * 2, 2.6) * H * 0.75; for (const [x, y] of [[-W * k, H + up], [-W * 0.72 * k, H * 0.25 + up * 0.4], [0, -H * 0.35 + up * 0.6], [W * 0.72 * k, H * 0.25 + up * 0.4], [W * k, H + up]]) pos.push(x / 2, y, z); }
  for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) { const a = i * 5 + j, b = a + 5; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); const f = g.toNonIndexed(); f.computeVertexNormals(); s.add(f, { m: M.wood, c });
  for (let i = 1; i < n; i++) { const t = i / n, k = Math.pow(Math.sin(Math.PI * (0.09 + t * 0.9)), 0.62); s.box(W * k * 0.96, 0.02, (L / n) * 1.02, { m: M.wood, c: "#8d6a45", at: [0, H * 0.55, (t - 0.5) * L] }); }
}

export const FOLK: Record<string, (s: Shape) => void> = {
  villager(s) { person(s, { helm: "straw" }); arm(s, -0.15, { m: M.linen, c: "#a3957a" }, -0.8, 0); arm(s, 0.15, { m: M.linen, c: "#a3957a" }, 0.8, 1); s.tube(0.008, 0.01, 0.5, { ...wood(OAK), at: [0.145, 0.48, 0.18], rot: [1.2, 0, 0], joint: [0.13, 0.79, 0], swing: 0.8, act: 1 }, 5); s.box(0.014, 0.06, 0.09, { m: M.metal, c: "#6a7076", at: [0.145, 0.41, 0.4], joint: [0.13, 0.79, 0], swing: 0.8, act: 1 }); },
  spearman(s) { person(s, { helm: "iron", mail: true }); arm(s, -0.155, { m: M.metal, c: "#5e6368" }, -0.3, 0); arm(s, 0.155, { m: M.metal, c: "#5e6368" }, 0.3, 0.5); s.tube(0.009, 0.009, 1.5, { ...wood(OAK), at: [0.17, 0.75, 0.06], rot: [0.06, 0, 0], joint: [0.13, 0.79, 0], act: 0.62 }, 5); s.add(new THREE.ConeGeometry(0.019, 0.13, 5), { m: M.metal, c: "#a7adb3", at: [0.17, 1.56, 0.11], rot: [0.06, 0, 0], joint: [0.13, 0.79, 0], act: 0.62 }); shield(s, -0.14, 0.62, 0.12, 1.1); },
  archer(s) { person(s, { helm: "hood" }); arm(s, -0.15, { m: M.linen, c: "#4a4a36" }, -0.4, -0.95); arm(s, 0.15, { m: M.linen, c: "#4a4a36" }, 0.4, 0.55); s.add(new THREE.TorusGeometry(0.36, 0.009, 5, 14, 2.3), { ...wood("#5b3d26"), at: [-0.19, 0.62, -0.05], rot: [0, Math.PI / 2, 0.42], joint: [-0.13, 0.79, 0], act: -0.18 }); s.tube(0.034, 0.026, 0.3, { m: M.plain, c: LEATHER, at: [0.05, 0.72, -0.105], rot: [0.16, 0, 0.32] }, 7); for (const x of [0, 0.02, -0.02]) s.box(0.012, 0.06, 0.012, { m: M.plain, c: "#b9ae97", at: [x + 0.0, 0.89, -0.13] }); },
  steed(s) { horse(s, "#5f4430", false); },
  charger(s) { horse(s, "#2f2722", true); },
  scout(s) { horse(s, "#5f4430", false); s.within([0, 0.5, -0.04], 0, 0.95, () => { person(s, { helm: "hood" }, true); arm(s, -0.15, { m: M.linen, c: "#4e4636" }, 0, 0); arm(s, 0.15, { m: M.linen, c: "#4e4636" }, 0, 0.4); s.add(new THREE.CylinderGeometry(0.1, 0.18, 0.4, 9, 1, true, 1.7, 2.9), { ...TEAM, m: M.cloth, at: [0, 0.66, -0.015] }); }); },
  knight(s) { horse(s, "#2f2722", true); s.within([0, 0.52, -0.04], 0, 0.98, () => { person(s, { helm: "iron", mail: true }, true); arm(s, -0.16, { m: M.metal, c: "#7d838a" }, 0, 0); arm(s, 0.16, { m: M.metal, c: "#7d838a" }, 0, 0.35); for (const x of [-0.12, 0.12]) s.ball(0.05, { m: M.metal, c: "#7d838a", at: [x, 0.79, 0], scale: [1, 0.8, 1] }, 8); s.tube(0.01, 0.014, 1.75, { ...wood("#8a7a60"), at: [0.18, 0.66, 0.5], rot: [1.3, 0, 0], joint: [0.13, 0.79, 0], act: 0.2 }, 6); s.add(new THREE.ConeGeometry(0.018, 0.1, 5), { m: M.metal, c: "#a7adb3", at: [0.18, 0.9, 1.38], rot: [1.3, 0, 0], joint: [0.13, 0.79, 0], act: 0.2 }); s.add(new THREE.PlaneGeometry(0.22, 0.1).rotateY(Math.PI / 2), { ...TEAM, m: M.cloth, at: [0.18, 0.79, 1.16], joint: [0.13, 0.79, 0], act: 0.2 }); shield(s, -0.19, 0.6, 0.06, 1.05); }); },
  thief(s) { person(s, { tunic: "#2a2728", helm: "hood", legs: "#231f1d" }); arm(s, -0.145, { m: M.linen, c: "#2a2728" }, -0.7, 0); arm(s, 0.145, { m: M.linen, c: "#2a2728" }, 0.7, 0.8); s.ball(0.1, { m: M.linen, c: "#6f5e42", at: [0.02, 0.74, -0.15], scale: [1, 1.15, 0.85] }, 9); s.box(0.1, 0.018, 0.17, { ...TEAM, at: [0, 0.815, 0.0] }); s.box(0.009, 0.014, 0.14, { m: M.metal, c: "#a7adb3", at: [0.137, 0.44, 0.11], joint: [0.13, 0.79, 0], swing: 0.7, act: 0.8 }); },
  ram(s) {
    for (const x of [-0.42, 0.42]) for (const z of [-0.5, 0.5]) { s.tube(0.19, 0.19, 0.07, { m: M.wood, c: DARK, at: [x, 0.19, z], rot: [0, 0, Math.PI / 2] }, 12); }
    s.box(0.7, 0.07, 1.4, { m: M.wood, c: OAK, at: [0, 0.3, 0] }); for (const x of [-0.34, 0.34]) for (const z of [-0.6, 0.6]) s.box(0.06, 0.6, 0.06, { m: M.wood, c: DARK, at: [x, 0.6, z] });
    s.within([0, 0.86, 0], Math.PI / 2, 1, () => { s.gable(1.6, 0.34, 0.98, { m: M.wood, c: "#5f4c39" }); s.gable(0.24, 0.35, 1.0, { ...TEAM, m: M.cloth, at: [0, 0.03, 0] }); });
    s.tube(0.1, 0.1, 1.75, { m: M.wood, c: "#5f4027", at: [0, 0.55, 0.25], rot: [Math.PI / 2, 0, 0], act: 0.12, joint: [0, 1.1, 0.2] }, 9); s.add(new THREE.ConeGeometry(0.13, 0.26, 8), { m: M.metal, c: "#6e747a", at: [0, 0.55, 1.22], rot: [Math.PI / 2, 0, 0], act: 0.12, joint: [0, 1.1, 0.2] });
  },
  fisher(s) { hull(s, 1.35, 0.5, 0.2, "#5d4532"); s.within([0, 0.1, -0.28], 0, 0.62, () => { person(s, { helm: "straw" }); arm(s, -0.15, { m: M.linen, c: "#a3957a" }, 0, 0.4); arm(s, 0.15, { m: M.linen, c: "#a3957a" }, 0, 0.4); }); s.tube(0.014, 0.018, 0.95, { m: M.wood, c: DARK, at: [0, 0.55, 0.16] }, 5); s.add(new THREE.PlaneGeometry(0.52, 0.5, 4, 4), { m: M.cloth, c: "#b9ac90", at: [0, 0.72, 0.18] }); s.add(new THREE.PlaneGeometry(0.52, 0.1, 4, 1), { ...TEAM, m: M.cloth, at: [0, 0.72, 0.186] }); s.ball(0.1, { m: M.cloth, c: "#857350", at: [0, 0.2, 0.42], scale: [1.4, 0.6, 1] }, 7); },
  galley(s) {
    hull(s, 2.35, 0.72, 0.34, "#53402f"); s.tube(0.024, 0.032, 1.65, { m: M.wood, c: DARK, at: [0, 1.05, 0.12] }, 7); s.box(1.12, 0.03, 0.03, { m: M.wood, c: DARK, at: [0, 1.66, 0.13] });
    s.add(new THREE.PlaneGeometry(1.08, 0.92, 8, 6), { ...TEAM, m: M.cloth, at: [0, 1.18, 0.17] }); for (const x of [-0.27, 0.27]) s.add(new THREE.PlaneGeometry(0.15, 0.92, 2, 6), { m: M.linen, c: "#b9ac90", at: [x, 1.18, 0.182] });
    for (let i = 0; i < 6; i++) for (const q of [-1, 1]) { const z = -0.72 + i * 0.27; s.box(0.62, 0.015, 0.025, { m: M.wood, c: "#7c644a", at: [q * 0.56, 0.2, z], rot: [0, 0, q * -0.42], joint: [q * 0.34, 0.33, z], swing: 0.5 }); shield(s, q * 0.37, 0.42, z + 0.12, 0.62); }
    s.box(0.42, 0.26, 0.34, { m: M.wood, c: OAK, at: [0, 0.5, -0.86] }); flag(s, 0, 0.6, -0.95, 0.6);
    for (const z of [-0.3, 0.55]) s.within([0, 0.2, z], 0.3, 0.62, () => person(s, { helm: "iron" }));
  },
};

/** A weathered rock, half sunk in the ground. */
function boulder(s: Shape, x: number, z: number, r: number, k: number, c: string) {
  const g = new THREE.IcosahedronGeometry(r, 2), q = g.attributes.position; for (let i = 0; i < q.count; i++) { const a = q.getX(i) / r, b = q.getY(i) / r, d = q.getZ(i) / r, m = 1 + 0.2 * Math.sin(a * 2.3 + k * 1.7) * Math.cos(d * 2.1 + k) + 0.11 * Math.sin(b * 5.1 + a * 3.7 + k * 3) + 0.05 * Math.sin(d * 11 + b * 7 + k); q.setXYZ(i, a * r * m, b * r * m * 0.8, d * r * m); } g.computeVertexNormals(); const o = g.attributes.normal; for (let i = 0; i < q.count; i++) { const v = new THREE.Vector3(q.getX(i), q.getY(i) * 1.3, q.getZ(i)).normalize().multiplyScalar(0.7).add(new THREE.Vector3(o.getX(i), o.getY(i), o.getZ(i)).multiplyScalar(0.35)).normalize(); o.setXYZ(i, v.x, v.y, v.z); }
  s.add(g, { m: M.rock, c, at: [x, r * 0.42, z] });
}
/** A berry bush: a dark heart under a coat of small leaves, with fruit at the tips. */
function shrub(s: Shape, x: number, z: number, r: number, k: number) {
  s.ball(r * 0.74, { m: M.leaf, c: "#1f2c14", at: [x, r * 0.72, z], scale: [1, 0.86, 1] }, 7);
  for (let i = 0; i < 74; i++) {
    const y = 1 - (i / 74) * 1.45, w = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996 + k, far = 0.82 + (((i * 37 + k * 11) % 17) / 17) * 0.34, g = new THREE.CircleGeometry(r * (0.2 + ((i * 7) % 5) * 0.022), 4);
    s.add(g, { m: M.leaf, c: ["#3c5223", "#4b612a", "#2f441e"][i % 3], at: [x + Math.cos(a) * w * r * far, r * 0.74 + y * r * 0.86 * far, z + Math.sin(a) * w * r * far], rot: [-Math.asin(Math.max(-1, Math.min(1, y))) + ((i % 7) - 3) * 0.13, 1.5708 - a + ((i % 5) - 2) * 0.16, i], scale: [0.72, 1.25, 1] });
    if (i % 5 === 2) for (let j = 0; j < 3; j++) s.ball(0.0125, { m: M.plain, c: j ? "#9a2433" : "#741a2b", at: [x + Math.cos(a + j * 0.09) * w * r * far * 1.04, r * 0.7 + y * r * 0.86 * far - j * 0.016, z + Math.sin(a + j * 0.09) * w * r * far * 1.04] }, 4);
  }
}
/** The same bush from an arm's length: small folded leaves, many more of them, and round fruit in clusters. */
function bramble(s: Shape, x: number, z: number, r: number, k: number) {
  s.ball(r * 0.76, { m: M.leaf, c: "#18220f", at: [x, r * 0.72, z], scale: [1, 0.86, 1] }, 10);
  for (let i = 0; i < 330; i++) {
    const y = 1 - (i / 330) * 1.5, w = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996 + k, far = 0.78 + (((i * 37 + k * 11) % 17) / 17) * 0.4, l = r * (0.105 + ((i * 7) % 5) * 0.013), b = l * 0.52, g = new THREE.BufferGeometry();
    const p = [[0, -l, 0], [b, -l * 0.25, l * 0.2], [0, -l * 0.2, 0], [b * 0.8, l * 0.35, l * 0.2], [0, l * 0.4, l * 0.02], [0, l, -l * 0.22], [-b, -l * 0.25, l * 0.2], [-b * 0.8, l * 0.35, l * 0.2]], f = [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 0, 2, 6, 2, 7, 6, 2, 4, 7, 4, 5, 7];
    g.setAttribute("position", new THREE.Float32BufferAttribute(f.flatMap((v) => p[v]), 3)); g.computeVertexNormals();
    s.add(g, { m: M.leaf, c: ["#3c5223", "#4b612a", "#2f441e", "#566a2c"][i % 4], at: [x + Math.cos(a) * w * r * far, r * 0.74 + y * r * 0.86 * far, z + Math.sin(a) * w * r * far], rot: [-Math.asin(Math.max(-1, Math.min(1, y))) * 0.8 + ((i % 7) - 3) * 0.2, 1.5708 - a + ((i % 5) - 2) * 0.24, i * 1.3] });
    if (i % 13 === 4 && y > -0.35) for (let j = 0; j < 5; j++) s.ball(0.0085 + (j % 3) * 0.001, { m: M.metal, c: ["#9a2433", "#741a2b", "#b03038"][j % 3], at: [x + Math.cos(a + (j % 3) * 0.07) * w * r * far * 1.05, r * 0.72 + y * r * 0.86 * far - (j >> 1) * 0.014, z + Math.sin(a + (j % 3) * 0.07) * w * r * far * 1.05 + (j % 2) * 0.008] }, 8);
  }
}
/** Node props: berry bushes, ore, stones and fish rings share the same material. */
export const PROPS: Record<string, (s: Shape) => void> = {
  berries(s) { ([[0, 0, 0.24, 1], [0.25, 0.13, 0.17, 2], [-0.21, 0.18, 0.19, 3]] as const).forEach(([x, z, r, k]) => shrub(s, x, z, r, k)); },
  bramble(s) { ([[0, 0, 0.24, 1], [0.25, 0.13, 0.17, 2], [-0.21, 0.18, 0.19, 3]] as const).forEach(([x, z, r, k]) => bramble(s, x, z, r, k)); },
  stone(s) { ([[0, 0, 0.3, 1], [0.32, 0.16, 0.2, 2], [-0.27, 0.16, 0.21, 3], [0.06, -0.31, 0.18, 4]] as const).forEach(([x, z, r, k]) => boulder(s, x, z, r, k, "#8e887e")); },
  iron(s) { ([[0, 0, 0.29, 5], [0.3, 0.15, 0.19, 6], [-0.27, 0.12, 0.21, 7]] as const).forEach(([x, z, r, k]) => { boulder(s, x, z, r, k, "#6a5145"); for (let i = 0; i < 4; i++) { const a = i * 1.7 + k; s.add(new THREE.OctahedronGeometry(r * 0.17, 0), { m: M.metal, c: "#5b6167", at: [x + Math.cos(a) * r * 0.72, r * (0.45 + (i % 3) * 0.16), z + Math.sin(a) * r * 0.72], rot: [a, a * 2, 0], scale: [1, 1.5, 0.8] }); } }); },
  gold(s) { ([[0, 0, 0.29, 8], [0.3, 0.15, 0.19, 9], [-0.27, 0.12, 0.21, 10]] as const).forEach(([x, z, r, k]) => { boulder(s, x, z, r, k, "#80766a"); for (let i = 0; i < 7; i++) { const a = i * 1.1 + k; s.add(new THREE.OctahedronGeometry(r * 0.13, 0), { m: M.metal, c: "#b98b34", at: [x + Math.cos(a) * r * 0.76, r * (0.35 + (i % 4) * 0.15), z + Math.sin(a) * r * 0.76], rot: [a, a * 2, 0], scale: [1.3, 0.8, 0.7] }); } }); },
  fish(s) { for (const [x, z, a] of [[0, 0, 0.4], [0.24, 0.16, 1.5], [-0.2, 0.2, 2.9]]) s.within([x, -0.02, z], a, 1, () => { s.ball(0.07, { m: M.metal, c: "#a9bcc6", at: [0, 0.03, 0], scale: [0.5, 0.75, 1.9] }, 8); s.add(new THREE.ConeGeometry(0.05, 0.1, 4), { m: M.metal, c: "#a9bcc6", at: [0, 0.03, -0.17], rot: [1.57, 0, 0], scale: [0.4, 1, 1] }); }); },
  chain(s) { for (let i = -3; i <= 3; i++) s.add(new THREE.TorusGeometry(0.085, 0.026, 5, 9), { m: M.metal, c: "#c4ccd2", at: [i * 0.13, 0.05, Math.sin(i * 1.3) * 0.07], rot: [i % 2 ? 1.57 : 0.5, 0, 0.2] }); for (const x of [-0.45, 0.45]) s.add(new THREE.ConeGeometry(0.05, 0.22, 5), { ...TEAM, at: [x, 0.1, 0] }); },
  arrow(s) { s.box(0.03, 0.03, 0.62, { m: M.wood, c: "#8d7a5b" }); s.add(new THREE.ConeGeometry(0.045, 0.14, 4), { m: M.metal, c: "#dfe5e9", at: [0, 0, 0.37], rot: [1.57, 0, 0] }); s.box(0.12, 0.02, 0.14, { ...TEAM, at: [0, 0, -0.26] }); s.box(0.02, 0.12, 0.14, { ...TEAM, at: [0, 0, -0.26] }); },
  sheep(s) {
    // A fleece is many small curls over one round body.
    s.ball(0.088, { m: M.linen, c: "#9c917d", at: [0, 0.172, -0.01], scale: [0.9, 0.86, 1.5] }, 10);
    for (let i = 0; i < 46; i++) { const y = 1 - (i + 0.5) / 23, a = i * 2.39996, r = Math.sqrt(1 - Math.min(1, y * y)); if (y < -0.72) continue; s.ball(0.029 + (i % 5) * 0.003, { m: M.linen, c: i % 3 ? "#b8ad98" : "#a89d88", at: [Math.cos(a) * r * 0.072, 0.175 + y * 0.07, -0.01 + Math.sin(a) * r * 0.12] }, 6); }
    s.tube(0.03, 0.042, 0.08, { m: M.linen, c: "#a89d88", at: [0, 0.205, 0.125], rot: [0.9, 0, 0] }, 8); s.ball(0.033, { m: M.skin, c: "#3a3029", at: [0, 0.222, 0.168], scale: [0.8, 0.95, 1.1] }, 9); s.tube(0.015, 0.027, 0.07, { m: M.skin, c: "#3a3029", at: [0, 0.2, 0.205], rot: [2.05, 0, 0] }, 8);
    for (const x of [-1, 1]) { s.ball(0.014, { m: M.skin, c: "#4a3d33", at: [x * 0.036, 0.226, 0.155], scale: [1.5, 0.5, 0.8] }, 6); s.ball(0.005, { m: M.metal, c: "#0f0b09", at: [x * 0.0245, 0.23, 0.188] }, 5); for (const z of [-0.085, 0.075]) s.tube(0.011, 0.009, 0.12, { m: M.skin, c: "#3a3029", at: [x * 0.045, 0.06, z], joint: [x * 0.045, 0.11, z], swing: x * z > 0 ? 1 : -1 }, 6); }
  },
  deer(s) { const c = "#6b4a30"; s.add(new THREE.CapsuleGeometry(0.062, 0.2, 3, 8), { m: M.skin, c, at: [0, 0.31, 0], rot: [1.57, 0, 0], scale: [0.85, 1, 1.1] }); s.add(new THREE.CylinderGeometry(0.022, 0.045, 0.19, 7), { m: M.skin, c, at: [0, 0.42, 0.16], rot: [0.55, 0, 0] }); s.ball(0.032, { m: M.skin, c, at: [0, 0.51, 0.225], scale: [0.75, 0.85, 1.7] }, 7); for (const x of [-1, 1]) { s.box(0.008, 0.13, 0.008, { m: M.plain, c: "#8b7a5e", at: [x * 0.03, 0.59, 0.18], rot: [-0.3, 0, x * -0.35] }); s.box(0.007, 0.06, 0.007, { m: M.plain, c: "#8b7a5e", at: [x * 0.052, 0.61, 0.2], rot: [0.7, 0, 0] }); } for (const x of [-0.035, 0.035]) for (const z of [-0.12, 0.12]) s.tube(0.016, 0.009, 0.28, { m: M.skin, c: "#5a3d28", at: [x, 0.14, z], joint: [x, 0.28, z], swing: x * z > 0 ? 1 : -1 }, 5); s.ball(0.02, { m: M.linen, c: "#cfc4ae", at: [0, 0.34, -0.17] }, 5); },
  /** Faces along x, so that its wings beat about its own length. */
  bird(s) { s.ball(0.03, { m: M.plain, c: "#26221f", at: [0, 0, 0], scale: [2.1, 0.8, 0.8] }, 7); s.ball(0.018, { m: M.plain, c: "#26221f", at: [0.07, 0.008, 0], scale: [1.4, 1, 1] }, 6); s.box(0.06, 0.005, 0.045, { m: M.plain, c: "#2c2825", at: [-0.075, 0, 0] }); for (const q of [-1, 1]) { s.box(0.06, 0.006, 0.12, { m: M.plain, c: "#312c28", at: [0, 0.004, q * 0.075], joint: [0, 0, q * 0.015], swing: q }); s.box(0.042, 0.005, 0.11, { m: M.plain, c: "#1f1c1a", at: [-0.012, 0.004, q * 0.185], joint: [0, 0, q * 0.015], swing: q * 1.25 }); } },
  stump(s) { s.tube(0.08, 0.12, 0.14, { m: M.wood, c: "#8a6238", at: [0, 0.06, 0] }, 8); },
  scaffold(s) { for (const x of [-0.5, 0, 0.5]) for (const z of [-0.5, 0.5]) s.tube(0.013, 0.013, 1.1, { m: M.wood, c: "#7f6a4c", at: [x, 0.5, z] }, 4); for (const y of [0.35, 0.75]) for (const z of [-0.5, 0.5]) s.box(1.12, 0.02, 0.07, { m: M.wood, c: "#7f6a4c", at: [0, y, z] }); for (const y of [0.35, 0.75]) for (const x of [-0.5, 0.5]) s.box(0.07, 0.02, 1.0, { m: M.wood, c: "#7f6a4c", at: [x, y, 0] }); },
};

/** Instance data. iPos: place and scale. iTurn: yaw, step phase, stride, blow. iTint: color, ghost. iMore: height built so far, damage, fallen, lamps lit. */
export const KIT_VERTEX = {
  vPars: /* glsl */ `attribute vec3 aCol, aLoc, aMat, aJoint; attribute vec4 iPos, iTurn, iTint, iMore;
    varying vec3 vCol, vLoc, vLn; varying vec4 vTint, vMore; varying float vMat, vTop;
    mat3 yawed(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
    mat3 pitched(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }`,
  vNormal: /* glsl */ `float bend = sin(iTurn.y) * aMat.y * iTurn.z - aMat.z * iTurn.w; mat3 limb = pitched(bend); mat3 whole = yawed(iTurn.x) * pitched(-iMore.z * 1.5);
    vLn = normal; vec3 kn = limb * normal; objectNormal = whole * kn;`,
  vMain: /* glsl */ `vec3 q = aJoint + limb * (position - aJoint);
    if (aMat.x > 6.5 && aMat.x < 7.5) { float fl = sin(uTime * 1.9 + iPos.x * 2.0 + position.x * 7.0 + position.y * 3.0) * uWind; q.z += fl * 0.02 * smoothstep(0.0, 0.3, abs(aLoc.x) + abs(aLoc.y) * 0.4); }
    vCol = aCol; vLoc = aLoc; vTint = iTint; vMore = iMore; vMat = aMat.x; vTop = q.y;
    transformed = iPos.xyz + whole * q * iPos.w;`,
};
const KIT_FRAG = /* glsl */ `varying vec3 vCol, vLoc, vLn; varying vec4 vTint, vMore; varying float vMat, vTop; float kGlow, kH;`;
const KIT_COLOR = /* glsl */ `
  if (vTop > vMore.x + (n1(vLoc.xy * 0.7) - 0.5) * 0.25) discard;
  if (int(vMat + 0.5) == 13 && inTheWay(vWp, 0.5)) discard;
  if (vTint.a < 0.99) { ivec2 g = ivec2(gl_FragCoord.xy) % 2; if (vTint.a < (float(g.x + g.y * 2) + 0.5) * 0.25) discard; }
  vec2 u = vLoc.xy, uo = u + vLoc.z * vec2(37.0, 11.0);
  float kp = length(fwidth(u)), fine = 1.0 - smoothstep(0.010, 0.042, kp), grain = n1(uo * 0.9), small = n1(uo * 3.7), tiny = n1(uo * 11.0), soak = n1(vec2(uo.x * 2.6, uo.y * 0.22));
  vec3 c = vCol; int m = int(vMat + 0.5); kGlow = 0.0; kH = 0.0; bool wall = false;
  if (m == 1) { // coursed stone, no two alike
    vec2 b = u * vec2(12.0, 22.0); float row = floor(b.y); b.x = b.x * (0.8 + fract(sin(row * 12.7) * 91.3) * 0.5) + fract(sin(row * 41.3) * 57.1); vec2 f = fract(b), id = vec2(floor(b.x), row); float e = (small - 0.5) * 0.14, j = min(min(f.x, 1.0 - f.x) * 1.9, min(f.y, 1.0 - f.y)) + e, tone = fract(sin(dot(id, vec2(12.9, 78.2))) * 43758.5), joint = smoothstep(0.02, 0.16, j);
    c *= mix(1.0, mix(0.80, 1.0, joint) * (0.80 + tone * 0.34), fine) * (0.62 + grain * 0.42 + small * 0.2 + tiny * 0.14); c = mix(c, c * vec3(1.10, 0.96, 0.80), smoothstep(0.55, 0.9, tone) * 0.55 * fine); kH = (joint * 0.8 + tiny * 0.45 + tone * 0.3) * 0.011 * fine; c = mix(c, vec3(0.075, 0.085, 0.04), smoothstep(0.56, 0.82, n1(uo * 0.55)) * 0.45); wall = true; }
  else if (m == 2) { vec2 b = u.yx * vec2(17.0, 1.0); float f = fract(b.x), id = floor(b.x), gap = smoothstep(0.02, 0.14, min(f, 1.0 - f)), fibre = n1(vec2(uo.x * 0.7, uo.y * 9.0)); c *= mix(1.0, mix(0.66, 1.0, gap) * (0.76 + fract(sin(id * 91.7) * 437.5) * 0.42), fine) * (0.55 + fibre * 0.6 + small * 0.18); c = mix(c, vec3(dot(c, vec3(0.33))) * vec3(1.02, 1.0, 0.95), 0.3); kH = (gap + fibre * 0.6) * 0.006 * fine; }
  else if (m == 3) { float reed = n1(vec2(u.x * 9.0, u.y * 0.6)); c *= 0.42 + reed * 0.62 + (n1(vec2(u.x * 1.5, u.y * 1.3)) - 0.5) * 0.5 + small * 0.18; c = mix(c, vec3(0.13, 0.13, 0.08), smoothstep(0.48, 0.78, n1(vWp.xz * 0.4 + u * 0.3)) * 0.6); c *= 1.0 - 0.25 * smoothstep(0.42, 0.5, abs(fract(u.y * 3.2) - 0.5)) * fine; kH = reed * 0.013 * fine; }
  else if (m == 4) { c *= 0.66 + grain * 0.36 + small * 0.14 + tiny * 0.08; c = mix(c, vec3(0.20, 0.155, 0.10), smoothstep(0.6, 0.95, grain * 0.5 + small * 0.6) * 0.5); kH = (small + tiny) * 0.004 * fine; wall = true; }
  else if (m == 5) { vec2 b = u * vec2(25.0, 22.0); b.x += floor(b.y) * 0.5; vec2 f = fract(b), id = floor(b); float tone = fract(sin(dot(id, vec2(41.3, 17.9))) * 9758.5); c *= 0.80 + vLoc.z * 0.34; c *= mix(1.0, mix(0.66, 1.05, f.y) * (0.72 + tone * 0.46) * mix(0.7, 1.0, smoothstep(0.0, 0.14, min(f.x, 1.0 - f.x))), fine) * (0.66 + grain * 0.42 + small * 0.18); c = mix(c, vec3(0.115, 0.115, 0.065), smoothstep(0.54, 0.8, n1(vWp.xz * 0.5 + u * 0.35)) * 0.6); kH = (f.y * 0.8 + tone * 0.5) * 0.010 * fine; }
  else if (m == 6) { c *= 0.62 + small * 0.45 + tiny * 0.2; }
  else if (m == 7 || m == 12) { if (m == 12 || (vCol.r > 0.99 && vCol.g > 0.99)) { c = vTint.rgb; c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, 0.78) * 0.50; } c *= 0.66 + grain * 0.34 + small * 0.2 + tiny * 0.1; if (m == 7) { float fold = sin(u.x * 52.0 + sin(u.y * 9.0 + vLoc.z * 20.0) * 1.6 + uTime * 0.9); c *= 0.80 + 0.26 * fold; kH = (fold + tiny * 0.6) * 0.004; } }
  else if (m == 8) { c = mix(vec3(0.075, 0.11, 0.025), vec3(0.42, 0.30, 0.10), smoothstep(0.0, 0.13, vTop + uAutumn * 0.08) * (0.5 + uAutumn * 0.5)) * (0.6 + small * 0.7); c = mix(c, vec3(0.19, 0.14, 0.09), smoothstep(0.2, 0.7, uSnow)); }
  else if (m == 9) { kGlow = uNight * vMore.w * (0.8 + 0.2 * sin(uTime * 5.0 + vWp.x * 9.0)) * step(0.32, fract(sin(dot(floor(vWp * 7.0), vec3(12.9, 78.2, 37.7))) * 4375.5)); }
  else if (m == 10) { c *= 0.72 + small * 0.3 + tiny * 0.14; }
  else if (m == 11) { kGlow = 1.1 + 0.3 * sin(uTime * 6.0 + vLoc.x * 30.0); }
  else if (m == 13) { c *= 0.45 + small * 1.1; if (uNear > 0.0) { float vein = abs(fract((u.y - abs(u.x) * 0.9) * 95.0) - 0.5); c *= 1.0 + uNear * (smoothstep(0.0011, 0.0002, abs(u.x)) * 0.55 - smoothstep(0.36, 0.5, vein) * 0.2) * fine; } }
  else if (m == 14) { c *= 0.6 + grain * 0.4 + small * 0.24 + tiny * 0.12; }
  else if (m == 15) { vec2 w2 = vWp.xz * 1.7 + vWp.y; float r1 = n1(w2), r2 = n1(w2 * 4.1); c *= 0.42 + r1 * 0.62 + r2 * 0.3; c = mix(c, vec3(0.08, 0.095, 0.03), smoothstep(0.5, 0.8, r1) * smoothstep(0.2, 0.9, vLn.y) * 0.7); kH = r2 * 0.02; }
  // Rain runs down the walls and mud splashes up them.
  if (wall) { c *= 0.80 + soak * 0.32; c = mix(c, vec3(0.13, 0.10, 0.065), smoothstep(0.2, 0.0, vTop + (small - 0.5) * 0.14) * 0.55); }
  c = mix(c, vec3(0.025, 0.02, 0.018), smoothstep(0.42, 0.95, grain * 0.75 + small * 0.2 + vMore.y * 0.42) * step(0.05, vMore.y) * 0.9);
  c = mix(c, vec3(0.56, 0.61, 0.70), smoothstep(0.45, 0.8, vLn.y) * smoothstep(0.35, 0.7, uSnow) * step(0.5, vMore.w + float(m == 13)) * 0.92);
  diffuseColor.rgb = c;`;
/** Raises joints, tiles and planks a little so that low light catches them. */
const KIT_NORMAL = /* glsl */ `if (kH > 0.0) { float hx = dFdx(kH), hy = dFdy(kH); vec3 bx = dFdx(-vViewPosition), by = dFdy(-vViewPosition), r1 = cross(by, normal), r2 = cross(normal, bx); float bd = dot(bx, r1) * faceDirection; kH = 0.0; float face = smoothstep(0.08, 0.4, abs(dot(normal, normalize(vViewPosition)))); normal = normalize(abs(bd) * normal - sign(bd) * (hx * r1 + hy * r2) * 0.8 * face); }`;

/** The painted look of people and things, plus the matching shadow material. */
export function kitMaterials() {
  const lit = patch(new THREE.MeshPhongMaterial({ color: 0xffffff, side: THREE.DoubleSide, shininess: 34, specular: 0x000000 }), {
    ...KIT_VERTEX, key: "kit", fPars: KIT_FRAG, fColor: KIT_COLOR, fNormal: KIT_NORMAL,
    fLight: `outgoingLight += vec3(4.6, 1.95, 0.52) * kGlow; if (int(vMat + 0.5) == 6) { vec3 kv = normalize(uEye - vWp), kr = reflect(-kv, inverseTransformDirection(normal, viewMatrix)); outgoingLight += diffuseColor.rgb * (skyColor(normalize(kr)) * 0.5 + uSunCol * pow(max(dot(kr, uSun), 0.0), 26.0) * 0.6 * cloudShade(vWp.xz)); }`,
  });
  const dark = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), { ...KIT_VERTEX, key: "kit" }, true);
  return { lit, dark };
}

/** Layer of whatever only throws a shadow. The picture itself is drawn from layer 0. */
export const SHADE = 1;
/** What the camera and the sun can see this frame, and how large things appear. */
export class View {
  readonly frustum = new THREE.Frustum(); readonly eye = new THREE.Vector3(); focal = 1000;
  /** 1 as intended; less makes things plain sooner. */
  rich = 1;
  /** Whether a ball can throw a shadow into the picture. */
  lit: (x: number, y: number, z: number, r: number) => boolean = () => true;
  /** Where the light falls, as numbers that change when it does. */
  lamp: number[] = [];
  private ball = new THREE.Sphere();
  sees(x: number, y: number, z: number, r: number) { this.ball.center.set(x, y, z); this.ball.radius = r; return this.frustum.intersectsSphere(this.ball); }
}
/** Pixels to a tile from which a thing is drawn with all it has, and below which only its bulk is left. */
const WHOLE = 36, BULK = 12;

/** Copies of one mesh. Rebuilt every frame from plain arrays. */
class Batch {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();
  private data: Record<"iPos" | "iTurn" | "iTint" | "iMore", THREE.InstancedBufferAttribute>;
  n = 0;
  constructor(shape: THREE.BufferGeometry, mats: ReturnType<typeof kitMaterials>, private cap: number, shade: boolean) {
    for (const k in shape.attributes) this.geo.setAttribute(k, shape.attributes[k]);
    this.data = this.make(cap);
    this.mesh = new THREE.Mesh(this.geo, mats.lit); this.mesh.customDepthMaterial = mats.dark;
    this.mesh.frustumCulled = false; this.mesh.castShadow = shade; this.mesh.receiveShadow = true; this.mesh.layers.set(shade ? SHADE : 0);
  }
  private make(cap: number) {
    const f = (k: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(k, a); return a; };
    return { iPos: f("iPos"), iTurn: f("iTurn"), iTint: f("iTint"), iMore: f("iMore") };
  }
  start() { this.n = 0; }
  add(x: number, y: number, z: number, scale: number, yaw: number, phase: number, stride: number, blow: number, tint: THREE.Color, solid: number, built = 99, burnt = 0, fallen = 0, lamps = 1) {
    if (this.n >= this.cap) { const old = this.data; this.geo.dispose(); this.cap *= 2; this.data = this.make(this.cap); for (const k of ["iPos", "iTurn", "iTint", "iMore"] as const) (this.data[k].array as Float32Array).set(old[k].array as Float32Array); }
    const i = this.n++ * 4, { iPos: p, iTurn: t, iTint: c, iMore: m } = this.data;
    p.array[i] = x; p.array[i + 1] = y; p.array[i + 2] = z; p.array[i + 3] = scale;
    t.array[i] = yaw; t.array[i + 1] = phase; t.array[i + 2] = stride; t.array[i + 3] = blow;
    c.array[i] = tint.r; c.array[i + 1] = tint.g; c.array[i + 2] = tint.b; c.array[i + 3] = solid;
    m.array[i] = built; m.array[i + 1] = burnt; m.array[i + 2] = fallen; m.array[i + 3] = lamps;
  }
  finish() {
    this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0;
    if (this.n) for (const a of Object.values(this.data)) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 4); a.needsUpdate = true; }
  }
}

/** One shape drawn many times: in full where it is close, plainer where it is far or only throws a shadow, and not at all where nobody would see it. */
export class Crowd {
  readonly meshes: THREE.Mesh[]; private all: Batch[]; private near: Batch; private far: Batch; private bulk: Batch; private shade: Batch | null; private dusk: Batch | null; private mid: number; private r: number;
  constructor(shape: THREE.BufferGeometry, plain: THREE.BufferGeometry, block: THREE.BufferGeometry, mats: ReturnType<typeof kitMaterials>, private view: View, cap = 64, shadow = true) {
    shape.computeBoundingBox(); const b = shape.boundingBox!; this.mid = (b.max.y + b.min.y) / 2; this.r = Math.hypot(Math.max(-b.min.x, b.max.x), (b.max.y - b.min.y) / 2, Math.max(-b.min.z, b.max.z)) * 1.08;
    this.near = new Batch(shape, mats, cap, false); this.far = new Batch(plain, mats, cap, false); this.bulk = new Batch(block, mats, cap, false); this.shade = shadow ? new Batch(plain, mats, cap, true) : null; this.dusk = shadow ? new Batch(block, mats, cap, true) : null;
    this.all = [this.near, this.far, this.bulk, ...(this.shade ? [this.shade, this.dusk!] : [])]; this.meshes = this.all.map((q) => q.mesh);
  }
  start() { for (const b of this.all) b.start(); }
  add(x: number, y: number, z: number, scale: number, yaw: number, phase: number, stride: number, blow: number, tint: THREE.Color, solid: number, built = 99, burnt = 0, fallen = 0, lamps = 1) {
    const v = this.view, r = this.r * scale, m = y + this.mid * scale;
    const seen = v.sees(x, m, z, r), lit = !!this.shade && v.lit(x, m, z, r); if (!seen && !lit) return;
    const px = (v.focal * scale * v.rich) / Math.max(0.2, Math.hypot(x - v.eye.x, m - v.eye.y, z - v.eye.z) - r);
    if (seen) (px > WHOLE ? this.near : px > BULK ? this.far : this.bulk).add(x, y, z, scale, yaw, phase, stride, blow, tint, solid, built, burnt, fallen, lamps);
    if (lit) (px > BULK * 1.6 ? this.shade! : this.dusk!).add(x, y, z, scale, yaw, phase, stride, blow, tint, solid, built, burnt, fallen, lamps);
  }
  finish() { for (const b of this.all) b.finish(); }
}
