import * as THREE from "three";
import { BUILDINGS, SIZE, TPS, UNITS, isBoat } from "../../engine/rules.ts";
import type { Building, Fx, Unit, World } from "../../engine/types.ts";
import { N, T } from "../../engine/types.ts";
import { COMMON, shared } from "./glsl.ts";
import { BUILDS, Crowd, FOLK, HOUSES, PROPS, SMOKE, Shape, kitMaterials } from "./kit.ts";
import { footing, heightAt, type Land } from "./land.ts";
import { TINCTURES } from "./palette.ts";

/** Where the others of a band stand around the one the engine moves: sideways and forward, in tiles. */
const FOOT: [number, number][] = [[0.21, -0.03], [-0.2, 0.02], [0.1, -0.23], [-0.11, -0.22], [0.02, 0.2]], HORSE: [number, number][] = [[0.36, -0.14], [-0.35, -0.12], [0.02, -0.5]];
const BAND: Record<string, [number, number][] | undefined> = Object.fromEntries(Object.entries(UNITS).filter(([k, d]) => k !== "scout" && (d.kind === "foot" || d.kind === "cavalry")).map(([k, d]) => [k, d.kind === "foot" ? FOOT : HORSE]));

/** Smoke, dust, sparks and spray: soft cards that always face the viewer. */
class Puffs {
  readonly mesh: THREE.Mesh;
  private live: { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; s0: number; s1: number; r: number; g: number; b: number; a: number; glow: number; spin: number }[] = [];
  private geo = new THREE.InstancedBufferGeometry(); private A: THREE.InstancedBufferAttribute; private B: THREE.InstancedBufferAttribute; private C: THREE.InstancedBufferAttribute;
  constructor(private cap = 1600) {
    const q = new THREE.PlaneGeometry(1, 1); this.geo.index = q.index; this.geo.setAttribute("position", q.attributes.position);
    const f = (n: string, k: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * k), k); a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a); return a; };
    this.A = f("iA", 4); this.B = f("iB", 4); this.C = f("iC", 2);
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { ...shared },
      vertexShader: `${COMMON} attribute vec4 iA, iB; attribute vec2 iC; varying vec2 vU; varying vec4 vC; varying vec3 vW; varying float vG, vR; void main() { vU = position.xy; vC = iB; vG = iC.x; vR = iC.y; bool fire = abs(iC.x - 1.0) < 0.1; float c = cos(iC.y), s = sin(iC.y); vec4 m = viewMatrix * vec4(iA.xyz, 1.0); vW = iA.xyz; m.xy += fire ? vec2(position.x, position.y * 1.9 + 0.55) * iA.w : mat2(c, s, -s, c) * position.xy * iA.w; m.z += iA.w * 0.4; gl_Position = projectionMatrix * m; }`,
      fragmentShader: `${COMMON} varying vec2 vU; varying vec4 vC; varying vec3 vW; varying float vG, vR; void main() {
        if (abs(vG - 1.0) < 0.1) {
          // A licking tongue: broad and yellow at the foot, torn and red at the tip.
          float h = vU.y + 0.5, t = uTime * 1.5 + vR * 7.0, w = (n1(vec2(vU.x * 0.9 + vR, h * 0.75 - t)) - 0.5) * 1.5 * h + (n1(vec2(vU.x * 2.6 - vR, h * 1.9 - t * 1.7)) - 0.5) * 0.7, x = abs(vU.x * 2.0 + w * 0.7), wide = 0.62 * pow(1.0 - h, 0.55) + 0.02;
          float f = smoothstep(wide, wide * 0.15, x + max(w, 0.0) * 0.35) * smoothstep(0.0, 0.10, h) * smoothstep(1.0, 0.55, h) * vC.a; if (f < 0.01) discard;
          vec3 hot = mix(vec3(2.6, 0.42, 0.05), vec3(5.2, 2.5, 0.62), smoothstep(0.25, 0.95, f * (1.15 - h * 0.7))); gl_FragColor = vec4(hot * f, f * 0.45); return;
        }
        float d = length(vU) * 2.0, k = smoothstep(1.0, 0.15, d + (n1(vU * 0.33 + vR) - 0.5) * 1.1) * vC.a; if (k < 0.004) discard; vec3 l = uSunCol * 0.34 * cloudShade(vW.xz) + uZenith * 0.7 + uHorizon * 0.3; vec3 c = mix(vC.rgb * l * (1.0 + vU.y * 0.5), vC.rgb, min(vG, 1.0)); c = vG > 0.5 ? c : air(shroud(c, vW), vW); gl_FragColor = vec4(c * k, k * (1.0 - min(vG, 1.0) * 0.8)); }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }
  emit(x: number, y: number, z: number, o: { v?: [number, number, number]; life: number; s0: number; s1: number; c: [number, number, number]; a: number; glow?: number }) {
    if (this.live.length >= this.cap) this.live.shift();
    const [vx, vy, vz] = o.v ?? [0, 0, 0];
    this.live.push({ x, y, z, vx, vy, vz, age: 0, life: o.life, s0: o.s0, s1: o.s1, r: o.c[0], g: o.c[1], b: o.c[2], a: o.a, glow: o.glow ?? 0, spin: Math.random() * 6.28 });
  }
  clear() { this.live.length = 0; }
  step(dt: number, eye: THREE.Vector3) {
    this.live = this.live.filter((p) => (p.age += dt) < p.life);
    const far = (p: { x: number; y: number; z: number }) => (p.x - eye.x) ** 2 + (p.y - eye.y) ** 2 + (p.z - eye.z) ** 2;
    this.live.sort((a, b) => far(b) - far(a));
    this.live.forEach((p, i) => {
      const t = p.age / p.life; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.glow > 1) p.vy -= 3.4 * dt;
      this.A.array.set([p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * Math.sqrt(t)], i * 4); this.B.array.set([p.r, p.g, p.b, p.a * Math.min(1, t * 8) * (1 - t) ** 1.3], i * 4); this.C.array.set([p.glow, p.spin + t * 0.8], i * 2);
    });
    this.geo.instanceCount = this.live.length; this.A.needsUpdate = this.B.needsUpdate = this.C.needsUpdate = true;
  }
}

interface Body { x: number; y: number; yaw: number; walk: number; stride: number; seen: number; men: number; wide: number }
interface Shot { x: number; y: number; x2: number; y2: number; t: number; life: number; owner: number }
interface Fallen { type: string; owner: number; x: number; y: number; yaw: number; at: number }

export interface Show { world: World; frac: number; eyes: number; ghosted: (u: Unit) => boolean; sees: (u: Unit) => boolean; lit: (b: Building) => boolean; zoom: number; calm: boolean; aimed?: Set<number> }

/** Everything that moves or is built, drawn from the world state each frame. */
export class Actors {
  readonly group = new THREE.Group();
  readonly mats = kitMaterials();
  private crowd: Record<string, Crowd> = {};
  private puffs = new Puffs();
  private bodies = new Map<number, Body>(); private last = new Map<number, Unit>();
  private shots: Shot[] = []; private fallen: Fallen[] = [];
  private tints = TINCTURES.map((t) => new THREE.Color(t.main)); private white = new THREE.Color(1, 1, 1);
  private clock = -1; private doneFx = 0; private emitAt = 0;
  readonly shapes: Record<string, THREE.BufferGeometry> = {};
  /** Height of each building, in tiles. */
  readonly tall: Record<string, number> = {};

  constructor() {
    for (const [set, big] of [[FOLK, 96], [BUILDS, 24], [PROPS, 48]] as const) for (const k in set) {
      const s = new Shape(); set[k](s); this.shapes[k] = s.geometry(); this.shapes[k].computeBoundingBox(); this.tall[k] = this.shapes[k].boundingBox!.max.y;
      const c = (this.crowd[k] = new Crowd(this.shapes[k], this.mats, big, k !== "fish" && k !== "arrow" && k !== "chain")); this.group.add(c.mesh);
    }
    this.group.add(this.puffs.mesh);
  }

  /** How tall a person stands, in tiles: larger than life from far away, so armies never vanish. */
  static folk(zoom: number) { return Math.min(1.2, Math.max(0.34, 14 / zoom)); }

  reset() { this.bodies.clear(); this.last.clear(); this.shots = []; this.fallen = []; this.puffs.clear(); this.clock = -1; }

  update(s: Show, l: Land, dt: number, eye: THREE.Vector3) {
    const w = s.world, now = (w.tick + s.frac) / TPS, step = now - this.clock;
    if (this.clock >= 0 && (step < -0.5 || step > 6)) this.reset();
    const flow = this.clock < 0 ? 0 : Math.max(0, Math.min(0.25, step)); this.clock = now;
    for (const c of Object.values(this.crowd)) c.start();
    const size = Actors.folk(s.zoom), seenNow = new Map<number, Unit>(), night = shared.uNight.value;
    const hidden = (x: number, y: number) => s.eyes >= 0 && w.vis[s.eyes][Math.floor(y) * SIZE + Math.floor(x)] !== 2;

    // ---- people, beasts and boats
    const crowded = Math.max(0, Math.min(1, (0.72 - size) / 0.16)), reach = 12 + 1500 / s.zoom;
    for (const u of w.units) {
      if (u.aboard || !s.sees(u)) continue;
      seenNow.set(u.id, u);
      const x = u.px + (u.x - u.px) * s.frac, y = u.py + (u.y - u.py) * s.frac, dx = u.x - u.px, dy = u.y - u.py, v = Math.hypot(dx, dy), boat = isBoat(u.type);
      let b = this.bodies.get(u.id);
      if (!b) this.bodies.set(u.id, (b = { x, y, yaw: u.face > 0 ? 1.2 : -1.2, walk: u.id * 1.7, stride: 0, seen: 0, men: 0, wide: 0 }));
      let want = b.yaw;
      if (v > 0.004) want = Math.atan2(dx, dy); else if (u.cd > 0 && u.target) { const t = w.units.find((o) => o.id === u.target); if (t) want = Math.atan2(t.x - u.x, t.y - u.y); }
      let turn = want - b.yaw; turn -= Math.round(turn / 6.2832) * 6.2832;
      b.yaw += turn * (1 - Math.exp(-flow * (boat ? 2.2 : 9))); const pace = v > 0.004 ? 1 : 0;
      b.stride += (pace - b.stride) * (1 - Math.exp(-flow * 9)); b.walk += (Math.hypot(x - b.x, y - b.y) / size) * (UNITS[u.type].kind === "cavalry" || u.type === "scout" ? 5.2 : 8.4);
      b.x = x; b.y = y;
      const k = u.order.k, toil = !pace && (k === "gather" || k === "build" || k === "pave" || k === "lay") ? Math.max(0, Math.sin(now * 4.2 + u.id)) * 1.35 : 0;
      const swing = Math.max(0, u.cd / (UNITS[u.type].cooldown * TPS) - 0.45) / 0.55, blow = Math.max(toil, u.target && u.cd > 0 ? Math.sin(Math.min(1, swing) * Math.PI) * 1.5 : 0);
      const g = heightAt(l, x, y), wade = !boat && g < -0.02, scale = size * (boat ? (u.type === "galley" ? 1.22 : 1.12) : 1);
      const h = boat ? Math.sin(now * 1.1 + u.id) * 0.018 : wade ? Math.max(g, -0.5 * size) + Math.sin(now * 2 + u.id) * 0.02 : g + Math.abs(Math.sin(b.walk)) * b.stride * 0.022 * size;
      this.crowd[u.type]?.add(x, h, y, scale, b.yaw, b.walk, b.stride * 0.5, blow, this.tints[u.owner], s.ghosted(u) ? 0.5 : 1, 99, 0, 0, 1);
      // Close up a soldier is a band of men, and the number still standing shows its strength.
      const band = BAND[u.type];
      if (band && crowded > 0.02 && Math.hypot(x - eye.x, y - eye.z) < reach) {
        const standing = Math.ceil((band.length + 1) * Math.max(0.01, u.hp / UNITS[u.type].hp)) - 1, fight = u.target && u.cd > 0 ? 1 : 0, sn = Math.sin(b.yaw), cs = Math.cos(b.yaw);
        b.wide += ((fight ? 1.5 : 1) - b.wide) * (1 - Math.exp(-Math.max(flow, 0.02) * 2)); if (b.men < 1) b.men = band.length + 1;
        for (let i = 0; i < band.length; i++) {
          const [a, c] = band[i], j = u.id * 7 + i * 3, ox = (a + Math.sin(j) * 0.045) * b.wide, oy = (c + Math.cos(j * 1.7) * 0.05) * b.wide + (fight ? Math.sin(now * 1.3 + j) * 0.05 : 0), X = x + ox * cs + oy * sn, Y = y - ox * sn + oy * cs;
          if (i >= standing) { if (i < b.men - 1 && flow > 0) this.fallen.push({ type: u.type, owner: u.owner, x: X, y: Y, yaw: b.yaw + Math.sin(j) * 1.4, at: now }); continue; }
          const G = wade ? h : heightAt(l, X, Y) + Math.abs(Math.sin(b.walk + j)) * b.stride * 0.022 * size;
          this.crowd[u.type]?.add(X, G, Y, scale * crowded * (0.94 + (j % 5) * 0.025), b.yaw + Math.sin(j * 2.3) * (fight ? 0.5 : 0.1), b.walk + j, b.stride * 0.5, fight ? Math.max(0, Math.sin(now * 3.6 + j * 1.9)) * 1.45 : 0, this.tints[u.owner], s.ghosted(u) ? 0.5 : 1, 99, 0, 0, 1);
        }
        b.men = standing + 1;
      }
      if (u.type !== "scout" && flow > 0 && pace && !wade && UNITS[u.type].kind === "cavalry" && u.run > 1.5 && Math.random() < flow * 9) this.puffs.emit(x, g + 0.08, y, { v: [-dx * 1.5, 0.12, -dy * 1.5], life: 1.6, s0: 0.2, s1: 0.95, c: [0.55, 0.43, 0.29], a: 0.36 });
      if (wade && flow > 0 && pace && Math.random() < flow * 5) this.puffs.emit(x, 0.04, y, { v: [0, 0.14, 0], life: 0.9, s0: 0.12, s1: 0.5, c: [0.85, 0.9, 0.92], a: 0.42 });
    }
    // Soldiers who fell lie where they fell for a while.
    const news = w.fx.filter((f) => f.tick > this.doneFx && f.tick <= w.tick); if (w.tick < this.doneFx) this.doneFx = w.tick;
    for (const [id, u] of this.last) if (!seenNow.has(id) && flow > 0) {
      if (!isBoat(u.type) && news.some((f) => f.k === "fall" && Math.hypot(f.x - u.x, f.y - u.y) < 1.6)) this.fallen.push({ type: u.type, owner: u.owner, x: u.x, y: u.y, yaw: this.bodies.get(id)?.yaw ?? 0, at: now });
      this.bodies.delete(id);
    }
    this.last = seenNow;
    this.fallen = this.fallen.filter((f) => now - f.at < 45 && now >= f.at).slice(-240);
    for (const f of this.fallen) { const t = now - f.at; this.crowd[f.type]?.add(f.x, footing(l, f.x, f.y) + 0.05 - Math.max(0, t - 38) * 0.03, f.y, size, f.yaw, 0, 0, 0, this.tints[f.owner], hidden(f.x, f.y) ? 0 : 1, 99, 0, Math.min(1, t * 1.8), 0); }

    // ---- buildings
    const grow = Math.min(1.3, Math.max(1, 9 / s.zoom));
    const place = (type: string, owner: number, x: number, y: number, bw: number, bh: number, rise: number, hurt: number, solid: number, lamps: number, id: number) => {
      const cx = x + bw / 2, cy = y + bh / 2, base = type === "dock" ? 0 : Math.max(0.03, (heightAt(l, cx, cy) + heightAt(l, x + 0.2, y + 0.2) + heightAt(l, x + bw - 0.2, y + bh - 0.2)) / 3 - 0.02);
      const look = type === "house" ? HOUSES[id % 3] : type;
      this.crowd[look]?.add(cx, base, cy, grow, type === "house" ? (id % 4) * 1.5708 + ((id * 7) % 5) * 0.05 - 0.1 : 0, 0, 0, 0, this.tints[owner], solid, rise === 1 ? 99 : rise * this.tall[look], hurt, 0, lamps);
      return [cx, base, cy] as const;
    };
    const tick = flow > 0 && now >= this.emitAt; if (tick) this.emitAt = now + 0.16; if (this.emitAt > now + 1) this.emitAt = now;
    const drawn = new Set<number>();
    for (const b of w.buildings) {
      if (s.eyes >= 0 && b.owner !== s.eyes && !s.lit(b)) continue;
      drawn.add(b.id);
      const rise = b.done >= b.need ? 1 : 0.05 + (b.done / b.need) * 0.9, max = BUILDINGS[b.type].hp, hurt = Math.max(0, 1 - b.hp / max), done = rise === 1;
      const [cx, base, cy] = place(b.type, b.owner, b.x, b.y, b.w, b.h, rise, done ? hurt : 0, 1, done ? 1 : 0, b.id);
      if (!done) for (let k = 0, n = Math.max(1, Math.round((this.tall[b.type] * Math.min(1, rise + 0.25)) / b.w)); k < Math.min(3, n); k++) this.crowd.scaffold.add(cx, base + k * b.w * 0.95, cy, b.w * 0.95, 0, 0, 0, 0, this.white, 1);
      if (!tick) continue;
      if (done && hurt > 0.42) {
        // Fires take hold in a few places and spread as the damage grows.
        const top = this.tall[b.type === "house" ? HOUSES[b.id % 3] : b.type] * 0.42, n = Math.round((1 + b.w) * (0.6 + hurt));
        for (let i = 0; i < n; i++) { const seat = Math.floor(Math.random() * (2 + hurt * 5)) + b.id, fx = cx + Math.sin(seat * 2.4) * b.w * 0.34 + (Math.random() - 0.5) * 0.3, fz = cy + Math.cos(seat * 3.1) * b.h * 0.34 + (Math.random() - 0.5) * 0.3; this.flame(fx, base + top * (0.4 + Math.abs(Math.sin(seat * 5.3)) * 0.9), fz, 0.8 + b.w * 0.12); }
      } else if (done && Math.random() < 0.34) {
        const look = b.type === "house" ? HOUSES[b.id % 3] : b.type, c = SMOKE[look], forge = b.type === "blacksmith";
        if (c) { const a = b.type === "house" ? (b.id % 4) * 1.5708 + ((b.id * 7) % 5) * 0.05 - 0.1 : 0, x = cx + (c[0] * Math.cos(a) + c[2] * Math.sin(a)) * grow, z = cy + (c[2] * Math.cos(a) - c[0] * Math.sin(a)) * grow; this.puffs.emit(x, base + c[1] * grow, z, { v: [0.13, 0.19, 0.02], life: 6, s0: 0.07, s1: forge ? 1.0 : 0.62, c: forge ? [0.24, 0.22, 0.21] : [0.62, 0.6, 0.58], a: forge ? 0.36 : 0.17 }); }
        if (b.type === "camp" || forge) this.puffs.emit(cx + (forge ? 0.52 : 0.08), base + (forge ? 0.26 : 0.09), cy + (forge ? -0.14 : 0.34), { v: [0, 0.03, 0], life: 0.8, s0: 0.2, s1: 0.14, c: [2.6, 1.0, 0.24], a: 0.6, glow: 1 });
      }
    }
    if (s.eyes >= 0) for (const k of w.players[s.eyes].known) if (!drawn.has(k.id)) { const d = BUILDINGS[k.type]; place(k.type, k.owner, Math.round(k.x - d.w / 2), Math.round(k.y - d.h / 2), d.w, d.h, 1, 0, 0.5, 0, k.id); }

    // ---- what lies on the ground
    if (s.zoom > 7) for (let i = 0; i < w.node.length; i++) {
      const n = w.node[i]; if (n === N.none || n === N.wood || w.amount[i] <= 0) continue;
      const x = (i % SIZE) + 0.5, y = Math.floor(i / SIZE) + 0.5; if (s.eyes >= 0 && !w.vis[s.eyes][i]) continue;
      const name = n === N.stone ? "stone" : n === N.iron ? "iron" : n === N.berries ? "berries" : n === N.fish ? "fish" : "gold", spin = (i * 2.399) % 6.283;
      if (n === N.fish && s.zoom < 20) continue;
      this.crowd[name].add(x, n === N.fish ? 0.02 + Math.sin(now * 1.6 + i) * 0.03 : heightAt(l, x, y) - 0.03, y, n === N.fish ? 0.9 : 1.2, n === N.fish ? now * 0.35 + i : spin, 0, 0, 0, this.white, 1);
    }
    for (const t of w.traps) { const x = (t.tile % SIZE) + 0.5, y = Math.floor(t.tile / SIZE) + 0.5; if (s.eyes < 0 || t.owner === s.eyes || t.known & (1 << s.eyes)) this.crowd.chain.add(x, footing(l, x, y) + 0.02, y, Math.max(1, 11 / s.zoom), 0.4, 0, 0, 0, this.tints[t.owner], 1); }

    this.wildlife(s, l, now, hidden);
    // Many feet raise a haze over a fight.
    if (tick) for (const f of w.battles) if (w.tick - f.last < 4 * TPS && f.fighters.length && !hidden(f.x, f.y) && shared.uRain.value < 0.4) { const a = Math.random() * 6.28, d = Math.random() * 3.2, x = f.x + Math.cos(a) * d, z = f.y + Math.sin(a) * d; if (heightAt(l, x, z) > 0) this.puffs.emit(x, footing(l, x, z) + 0.12, z, { v: [0.16, 0.12, 0.03], life: 5, s0: 0.5, s1: 2.6, c: [0.52, 0.42, 0.29], a: 0.16 }); }

    // ---- arrows, sparks, dust
    for (const f of news) { this.doneFx = Math.max(this.doneFx, f.tick); if (!hidden(f.x, f.y) && flow > 0) this.spark(f, l); }
    this.shots = this.shots.filter((a) => (a.t += flow) < a.life);
    for (const a of this.shots) {
      if (a.t < 0) continue; const k = a.t / a.life, d = Math.hypot(a.x2 - a.x, a.y2 - a.y), h0 = footing(l, a.x, a.y) + 0.55 * size, h1 = footing(l, a.x2, a.y2) + 0.35 * size, lift = d * 0.2;
      this.crowd.arrow.add(a.x + (a.x2 - a.x) * k, h0 + (h1 - h0) * k + Math.sin(k * Math.PI) * lift, a.y + (a.y2 - a.y) * k, Math.max(0.3, Math.min(1.1, 11 / s.zoom)), Math.atan2(a.x2 - a.x, a.y2 - a.y), 0, 0, 0, this.tints[a.owner] ?? this.white, 1, 99, 0, 0, 0);
    }
    void night;
    for (const c of Object.values(this.crowd)) c.finish();
    this.puffs.step(flow, eye);
  }

  private herds: { key: Land; at: [number, number][] } | null = null;
  /** Birds, deer at the edge of the woods and sheep by the farms. They only decorate: nothing in the match depends on them. */
  private wildlife(s: Show, l: Land, now: number, hidden: (x: number, y: number) => boolean) {
    const w = s.world, day = 1 - shared.uNight.value;
    if (this.herds?.key !== l) { const at: [number, number][] = []; for (let i = 1; i < 900 && at.length < 14; i++) { const x = 8 + ((i * 97.31) % (SIZE - 16)), y = 8 + ((i * 61.73) % (SIZE - 16)), t = (a: number, b: number) => w.terrain[Math.floor(y + b) * SIZE + Math.floor(x + a)]; if (t(0, 0) === T.grass && t(3, 0) !== T.water && (t(5, 0) === T.forest || t(-5, 0) === T.forest || t(0, 5) === T.forest) && at.every(([a, b]) => Math.hypot(a - x, b - y) > 18)) at.push([x, y]); } this.herds = { key: l, at }; }
    const graze = (type: "deer" | "sheep", x: number, y: number, seed: number, room: number, size: number) => {
      // Walk a little, stand a while, walk on.
      const beat = now / 9 + seed * 3.7, k = Math.floor(beat), f = Math.min(1, (beat - k) * 2.6), p = (n: number, c: number) => (((Math.sin(n * 12.9 + seed * 78.2 + c * 37.7) * 43758.5) % 1) + 1) % 1 - 0.5;
      const e = f * f * (3 - 2 * f), ax = p(k, 1), ay = p(k, 2), bx = p(k + 1, 1), by = p(k + 1, 2), X = x + (ax + (bx - ax) * e) * room, Y = y + (ay + (by - ay) * e) * room; if (hidden(X, Y)) return; const i = Math.floor(Y) * SIZE + Math.floor(X); if (w.block[i] || w.terrain[i] === T.water) return;
      this.crowd[type].add(X, heightAt(l, X, Y), Y, size, Math.atan2(bx - ax, by - ay), now * 7 + seed, f < 1 ? 0.35 : 0, 0, this.white, 1);
    };
    if (s.zoom > 13) { const big = Math.min(1.7, Math.max(1, 24 / s.zoom)); this.herds.at.forEach(([x, y], h) => { for (let i = 0; i < 4; i++) graze("deer", x, y, h * 7 + i, 5, big * 0.6); }); for (const b of w.buildings) if (b.type === "farm" && b.done >= b.need) for (let i = 0; i < 5; i++) graze("sheep", b.x + b.w / 2 + ((b.id % 2) * 2 - 1) * (b.w / 2 + 1.4), b.y + b.h / 2 + 0.6, b.id * 3 + i, 2.6, big * 0.72); }
    if (day > 0.4 && shared.uRain.value < 0.5) for (let f = 0; f < 7; f++) {
      const cx = SIZE * (0.5 + 0.38 * Math.sin(now * 0.0042 + f * 2.1)), cy = SIZE * (0.5 + 0.38 * Math.cos(now * 0.0036 + f * 1.3)), r = 7 + f, a = now * (0.17 + f * 0.012) + f;
      for (let i = 0; i < 11; i++) { const q = a - i * 0.075 - (i % 2) * 0.03, R = r + ((i % 3) - 1) * 0.7 + Math.sin(now * 0.4 + i) * 0.25, x = cx + Math.cos(q) * R, y = cy + Math.sin(q) * R, glide = Math.sin(now * 0.33 + i * 0.4 + f) > 0.25 ? 0.12 : 0.6; if (!hidden(Math.max(0, Math.min(SIZE - 1, x)), Math.max(0, Math.min(SIZE - 1, y)))) this.crowd.bird.add(x, 5.4 + f * 0.5 + Math.sin(i * 2.3 + now * 0.3) * 0.4, y, Math.min(3, Math.max(1.3, 26 / s.zoom)), -q - Math.PI / 2, now * 9 + i * 1.3, glide, 0, this.white, 1); }
    }
  }

  private spark(f: Fx, l: Land) {
    const y = footing(l, f.x, f.y) + 0.4, r = () => Math.random() - 0.5;
    if (f.k === "arrow") for (let i = 0; i < 4; i++) this.shots.push({ x: f.x + r() * 0.5, y: f.y + r() * 0.5, x2: f.x2 + (i ? r() * 0.9 : 0), y2: f.y2 + (i ? r() * 0.9 : 0), t: -i * 0.09 * Math.random(), life: 0.35 + Math.hypot(f.x2 - f.x, f.y2 - f.y) * (0.125 + Math.random() * 0.02), owner: f.owner });
    else if (f.k === "clang") for (let i = 0; i < 5; i++) this.puffs.emit(f.x, y, f.y, { v: [r() * 1.5, 0.35 + Math.random() * 0.6, r() * 1.5], life: 0.45, s0: 0.034, s1: 0.012, c: [5.5, 3.1, 1.1], a: 1, glow: 1.5 });
    else if (f.k === "hit") for (let i = 0; i < 2; i++) this.puffs.emit(f.x + r() * 0.2, y, f.y + r() * 0.2, { v: [r() * 0.5, 0.3, r() * 0.5], life: 0.8, s0: 0.12, s1: 0.5, c: [0.62, 0.5, 0.36], a: 0.4 });
    else if (f.k === "chain") for (let i = 0; i < 14; i++) this.puffs.emit(f.x, y - 0.2, f.y, { v: [r() * 2.8, 0.5 + Math.random() * 0.9, r() * 2.8], life: 1.1, s0: i % 2 ? 0.2 : 0.04, s1: i % 2 ? 0.7 : 0.02, c: i % 2 ? [0.6, 0.5, 0.3] : [3.4, 3.2, 2.6], a: 0.6, glow: i % 2 ? 0 : 1.5 });
    else if (f.k === "dust") for (let i = 0; i < 5; i++) this.puffs.emit(f.x + r() * 0.7, y - 0.2, f.y + r() * 0.7, { v: [r() * 0.4, 0.25, r() * 0.4], life: 2.4, s0: 0.3, s1: 1.4, c: [0.58, 0.47, 0.32], a: 0.4 });
    else if (f.k === "heal") this.puffs.emit(f.x, y + 0.2, f.y, { v: [0, 0.35, 0], life: 1.6, s0: 0.12, s1: 0.4, c: [0.7, 1.9, 1.0], a: 0.5, glow: 0.85 });
    else if (f.k === "fire") for (let i = 0; i < 5; i++) this.flame(f.x + r() * 0.8, y - 0.3, f.y + r() * 0.8, 0.8);
    else if (f.k === "splash") for (let i = 0; i < 9; i++) this.puffs.emit(f.x + r() * 0.3, 0.04, f.y + r() * 0.3, { v: [r() * 1.3, 0.9 + Math.random() * 0.9, r() * 1.3], life: 0.8, s0: 0.08, s1: 0.32, c: [0.86, 0.91, 0.93], a: 0.55 });
  }
  /** One tongue of fire, now and then with an ember or a roll of black smoke. */
  private flame(x: number, y: number, z: number, k: number) {
    const r = Math.random();
    this.puffs.emit(x, y, z, { v: [0.05, 0.12 * k, 0.01], life: 0.7 + r * 0.6, s0: (0.42 + r * 0.42) * k, s1: (0.3 + r * 0.2) * k, c: [1, 1, 1], a: 0.95, glow: 1 });
    if (r < 0.3) this.puffs.emit(x, y + 0.3, z, { v: [0.25 + Math.random() * 0.4, 1.0 + Math.random(), (Math.random() - 0.5) * 0.6], life: 2.4, s0: 0.03, s1: 0.01, c: [6, 2.4, 0.5], a: 1, glow: 1.5 });
    if (r > 0.6) this.puffs.emit(x, y + 0.8 * k, z, { v: [0.36, 0.72, 0.06], life: 7.5, s0: 0.45 * k, s1: 3.4 * k, c: [0.082, 0.078, 0.075], a: 0.5 });
  }
  dispose() { Object.values(this.shapes).forEach((g) => g.dispose()); this.mats.lit.dispose(); this.mats.dark.dispose(); }
}
