import * as THREE from "three";
import { ringAt } from "../../engine/blight.ts";
import { BUILDINGS, SIZE, TPS, dayPhase, season } from "../../engine/rules.ts";
import { N, type Building, type GameEvent, type Unit, type World } from "../../engine/types.ts";
import { Actors } from "./actors.ts";
import { Flora } from "./flora.ts";
import { noiseTexture, shared } from "./glsl.ts";
import { Ground } from "./ground.ts";
import { Finish, Heavens, Weather } from "./heavens.ts";
import { firstMet, footing, landKey, relief, shaping, type Land } from "./land.ts";
import { Overlay } from "./overlay.ts";
import { YARD } from "./kit.ts";
import { LADDER, LIGHT, Pace, bare, cardName, guess, sharpness, type Rung } from "./pace.ts";
import { TINCTURES } from "./palette.ts";
import { Turf } from "./turf.ts";

export { companies, seat, spoken, VOICE, type Company } from "./overlay.ts";

/** x and y: the tile looked at. z: pixels per tile there. tilt and yaw bend the view in radians from its usual pose. */
export interface Camera { x: number; y: number; z: number; tilt?: number; yaw?: number; /** The eye down among the people; it takes over as `k` goes from 0 to 1. */ walk?: Walk | null }
/** An eye anywhere in the world: x and y in tiles, `up` its height above sea level, looking along yaw and pitch. */
export interface Walk {
  k: number; x: number; y: number; up: number; yaw: number; pitch: number;
  /** Share of the height by which the picture moves up, to clear something laid over its lower part. */
  lift?: number;
  /** Whom the eye is with: where they are, and how wide to keep the view of them clear. */
  to?: { x: number; y: number; up: number; room: number } | null;
}

export interface Scene {
  world: World;
  /** How far between this tick and the next, 0 to 1. */
  frac: number;
  /** Draw only what this player can see; -1 for the spectator's full view. */
  eyes: number;
  selected?: Set<number>;
  /** Ring the place an opened event happened. */
  mark?: GameEvent | null;
  ghost?: { x: number; y: number; w: number; h: number; ok: boolean } | null;
  drag?: { x: number; y: number; x2: number; y2: number } | null;
  labels?: boolean;
  voices?: boolean;
  calm?: boolean;
  /** The empire the viewer is watching, named first and drawn brighter; -1 for none. */
  focus?: number;
  /** The part of the view that no panel covers: left, top, right, bottom, in pixels. Lettering keeps inside it. */
  room?: [number, number, number, number];
}

/** auto follows the screen and the speed of the machine; low draws as little as still looks like the place; hd draws at most 1080 lines; uhd draws every pixel of the screen, up to 4K. */
export type Quality = "auto" | "low" | "hd" | "uhd";
const FOV = 32, NEAR_FOV = 50, TAN = Math.tan((FOV * Math.PI) / 360);
/** Zoom that a walking eye counts as, for everything sized by zoom. */
const BESIDE = 110;
const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The GPU side, kept between pages so the world does not have to be raised twice. */
class Stage {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(FOV, 1, 0.5, 1500);
  readonly sky = new Heavens(); readonly finish = new Finish(); readonly actors = new Actors(); readonly weather = new Weather();
  ground: Ground | null = null; flora: Flora | null = null; turf: Turf | null = null; land: Land | null = null;
  readonly tiles = new THREE.DataTexture(new Uint8Array(SIZE * SIZE * 4), SIZE, SIZE);
  readonly soft = new Float32Array(SIZE * SIZE * 4);
  /** The name of the graphics card, as far as the browser tells. */
  readonly card: string;
  constructor() {
    this.gl = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
    { const g = this.gl.getContext(), more = g.getExtension("WEBGL_debug_renderer_info"); this.card = String(g.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : g.RENDERER) ?? ""); }
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.outputColorSpace = THREE.LinearSRGBColorSpace; this.gl.setPixelRatio(1);
    this.tiles.magFilter = this.tiles.minFilter = THREE.LinearFilter; this.tiles.needsUpdate = true;
    shared.uNoise.value = noiseTexture(); shared.uTiles.value = this.tiles;
    this.scene.add(this.sky.group, this.actors.group, this.weather.mesh); this.scene.matrixWorldAutoUpdate = true;
  }
  raise(l: Land, w: World) {
    if (this.ground) { this.scene.remove(this.ground.group); this.ground.dispose(); } if (this.flora) { this.scene.remove(this.flora.group); this.flora.dispose(); } if (this.turf) { this.scene.remove(this.turf.group); this.turf.dispose(); }
    this.land = l; this.ground = new Ground(l); this.flora = new Flora(l, w, this.gl); this.turf = new Turf(l, this.ground.tex); this.scene.add(this.ground.group, this.flora.group, this.turf.group); this.soft.fill(0); this.actors.reset();
  }
}
let stage: Stage | null | undefined;
const theStage = () => { if (stage === undefined) { try { stage = new Stage(); } catch { stage = null; } } return stage; };
let lands: Land[] = [];

// Where this machine ran smoothly last time, so that nobody sits through the way down twice.
const PACE = "llm-empires:pace";
const recall = (card: string) => { try { const had = JSON.parse(localStorage.getItem(PACE) ?? "{}"); if (had.card === card && LADDER[had.at]) return had.at as number; } catch { /* a guess will do */ } return guess(card); };
const keep = (card: string, at: number) => { try { localStorage.setItem(PACE, JSON.stringify({ card, at })); } catch { /* then it is found again */ } };

/** The whole picture for one map view: landscape below, lettering above. */
export class Renderer {
  readonly stage = theStage();
  readonly paper = document.createElement("canvas");
  private over = new Overlay(this.paper);
  private flat: HTMLCanvasElement | null = null; private flatC: CanvasRenderingContext2D | null = null;
  private job: { key: string; run: ReturnType<typeof shaping> } | null = null;
  /** 0 to 1 while the land is being shaped; 1 when it can be seen. */
  ready = 0;
  width = 0; height = 0; dpr = 1;
  quality: Quality = "auto";
  /** Set to hold the weather still, for pictures; otherwise showers follow the clock. */
  rain: number | null = null;
  /** How much this machine is asked for. */
  /** Seconds between pictures when the page draws fewer than it could; then the time between them says nothing about the machine. */
  rest = 0;
  readonly pace: Pace; private count = 0; private kept = -1; private owed = 0; private still = false;
  private lastAt = 0; private lastSync = -1e9; private sized = "";
  private ray = new THREE.Raycaster(); private tmp = new THREE.Vector3(); private start = performance.now();

  constructor(readonly host: HTMLElement) {
    this.pace = new Pace(this.stage ? recall(this.stage.card) : 0); this.kept = this.pace.at;
    if (this.stage) host.appendChild(this.stage.gl.domElement);
    else { this.flat = document.createElement("canvas"); this.flatC = this.flat.getContext("2d"); host.appendChild(this.flat); }
    host.appendChild(this.paper);
    if (this.stage) { const tall = this.stage.actors.tall; this.over.tall = (t) => tall[t] ?? 2; }
  }
  /** Whether the browser has no graphics card to draw with. */
  get bare() { return !this.stage || bare(this.stage.card); }
  get card() { return this.stage ? cardName(this.stage.card) : ""; }
  get rung(): Rung { return this.pace.rung; }
  get land() { return this.stage?.land ?? lands[0] ?? null; }

  resize(w: number, h: number, dpr = Math.min(2, window.devicePixelRatio || 1)) {
    this.width = w; this.height = h; this.dpr = dpr;
    for (const c of [this.paper, this.flat]) if (c) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    this.sized = "";
  }

  /** How tall a kind of building stands, in tiles. */
  tall(type: string) { return this.over.tall(type); }

  /** Zoom at which the whole world just fits. */
  fit() { return Math.min(this.width * 0.92, this.height * 1.12) / SIZE; }

  /** Looking down when high, nearly level with the treetops when close. */
  private pose(cam: Camera) {
    const near = smooth(Math.log(5), Math.log(44), Math.log(cam.z)), pitch = Math.max(0.12, Math.min(1.45, 1.0 - near * 0.5 + (cam.tilt ?? 0))), yaw = cam.yaw ?? 0;
    const d = this.height / (2 * TAN * cam.z), l = this.land, y = l ? footing(l, cam.x, cam.y) : 0, c = this.stage!.cam;
    c.position.set(cam.x + Math.sin(yaw) * Math.cos(pitch) * d, y + Math.sin(pitch) * d, cam.y + Math.cos(yaw) * Math.cos(pitch) * d);
    if (l) c.position.y = Math.max(c.position.y, footing(l, Math.max(-25, Math.min(SIZE + 25, c.position.x)), Math.max(-25, Math.min(SIZE + 25, c.position.z))) + 1.1);
    c.lookAt(cam.x, y, cam.y); c.aspect = this.width / this.height; c.near = Math.max(0.3, d * 0.04); c.far = 900 + d * 2; c.fov = FOV;
    const v = cam.walk; let z = cam.z, reach = d;
    if (v && v.k > 0) {
      // Down from the map in one glide: the place first and the look along with it.
      const k = v.k * v.k * (3 - 2 * v.k), low = this.low.setFromEuler(this.turned.set(v.pitch, v.yaw, 0, "YXZ")); c.quaternion.slerp(low, k); this.spot.set(v.x, v.up, v.y);
      const drop = 1 - (1 - k) * (1 - k); c.position.x += (v.x - c.position.x) * k; c.position.z += (v.y - c.position.z) * k; c.position.y += (v.up - c.position.y) * drop;
      if (l && k < 1) c.position.y = Math.max(c.position.y, footing(l, Math.max(-25, Math.min(SIZE + 25, c.position.x)), Math.max(-25, Math.min(SIZE + 25, c.position.z))) + 1.1 * (1 - k) + 0.05);
      c.fov = FOV + (NEAR_FOV - FOV) * k; c.near = Math.exp(Math.log(c.near) * (1 - k) + Math.log(0.045) * k); z = Math.exp(Math.log(z) * (1 - k) + Math.log(BESIDE) * k); reach = d * (1 - k) + 7 * k;
    }
    const lift = (v?.lift ?? 0) * (v?.k ?? 0); c.view = lift ? { enabled: true, fullWidth: 1, fullHeight: 1, offsetX: 0, offsetY: lift, width: 1, height: 1 } : null;
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    return { d: reach, y, z, k: v && v.k > 0 ? v.k * v.k * (3 - 2 * v.k) : 0 };
  }
  private low = new THREE.Quaternion(); private turned = new THREE.Euler(); private spot = new THREE.Vector3();
  private sight = new THREE.Matrix4(); private world: World | null = null; private dim = 0.4;
  /** The lay of the land for an eye that walks on it: the ground, and how high the wall, trunk or rock on a spot is. */
  readonly terrain = {
    floor: (x: number, y: number) => (this.stage?.land ? footing(this.stage.land, Math.max(-25, Math.min(SIZE + 25, x)), Math.max(-25, Math.min(SIZE + 25, y))) : 0),
    high: (x: number, y: number) => {
      const st = this.stage, w = this.world; if (!st?.flora || !w) return 0;
      for (const b of w.buildings) if (b.type === "farm") {
        const X = x - b.x - b.w / 2, Y = y - b.y - b.h / 2; if (b.done >= b.need && Math.abs(X) < 1.5 && Math.abs(Y) < 1.5 && YARD.some(([a, c, w, d]) => Math.abs(X - a) < w + 0.06 && Math.abs(Y - c) < d + 0.06)) return 0.9;
      } else if (b.type !== "dock" && x > b.x + 0.06 && y > b.y + 0.06 && x < b.x + b.w - 0.06 && y < b.y + b.h - 0.06) return (b.done / b.need) * (st.actors.tall[b.type] ?? 1) * 0.8;
      const n = w.node[Math.floor(y) * SIZE + Math.floor(x)] ?? 0; if (n && n !== N.wood && n !== N.fish && Math.hypot(x - Math.floor(x) - 0.5, y - Math.floor(y) - 0.5) < 0.4) return 0.46;
      const t = st.flora.trunk(x, y, 0.22); return t && Math.hypot(t.x - x, t.z - y) < t.r + 0.035 ? 2.5 : 0;
    },
  };
  /** Where somebody was drawn last, which is where a viewer sees them. */
  spotOf(id: number) { return this.stage?.actors.spots.find((s) => s.id === id); }
  /** Whoever stands under this point of the picture, or 0. */
  person(cam: Camera, sx: number, sy: number): number {
    if (!this.stage) return 0;
    this.pose(cam); const eye = this.stage.cam.position, v = this.tmp; let best = 0, score = 1;
    const px = (x: number, y: number, z: number): [number, number, number] => { v.set(x, y, z).project(this.stage!.cam); return [((v.x + 1) / 2) * this.width, ((1 - v.y) / 2) * this.height, v.z]; };
    for (const s of this.stage.actors.spots) {
      const [ax, ay, az] = px(s.x, s.up + s.size * 0.05, s.y), [bx, by] = px(s.x, s.up + s.size, s.y); if (az >= 1 || az <= -1) continue;
      const tall = Math.hypot(bx - ax, by - ay), t = Math.max(0, Math.min(1, ((sx - ax) * (bx - ax) + (sy - ay) * (by - ay)) / Math.max(1, tall * tall))), off = Math.hypot(sx - ax - (bx - ax) * t, sy - ay - (by - ay) * t), room = Math.max(9, tall * 0.3);
      // Of several people under the pointer, the nearest one is meant.
      const q = off / room + 0.02 * Math.min(20, Math.hypot(s.x - eye.x, s.up - eye.y, s.y - eye.z)) * 0.1; if (off < room && q < score) { score = q; best = s.id; }
    }
    return best;
  }
  toWorld(cam: Camera, sx: number, sy: number): [number, number] {
    if (!this.stage) return [(sx - this.width / 2) / cam.z + cam.x, (sy - this.height / 2) / cam.z + cam.y];
    const { d, y } = this.pose(cam), r = this.ray; r.setFromCamera(new THREE.Vector2((sx / this.width) * 2 - 1, 1 - (sy / this.height) * 2), this.stage.cam);
    const o = r.ray.origin, v = r.ray.direction, down = Math.min(-0.03, v.y); let h = y, X = 0, Z = 0;
    for (let i = 0; i < 6; i++) { const t = Math.min(d * 5, (h - o.y) / down); X = o.x + v.x * t; Z = o.z + v.z * t; if (this.land) h += (footing(this.land, X, Z) - h) * 0.7; }
    return [X, Z];
  }
  /**
   * What the eye meets first on its way to this spot of ground: the crown of a tree or a castle wall
   * stands in front of the land behind it. `high` gives how tall a tile stands, 0 for open ground.
   */
  touch(cam: Camera, x: number, y: number, high: (tile: number) => number): [number, number] {
    if (!this.stage || !this.land) return [x, y];
    this.pose(cam);
    return firstMet(this.stage.cam.position, { x, y: footing(this.land, x, y), z: y }, (a, b) => footing(this.land!, a, b), high) ?? [x, y];
  }
  toScreen(cam: Camera, x: number, y: number, up = 0): [number, number] {
    if (!this.stage) return [(x - cam.x) * cam.z + this.width / 2, (y - cam.y) * cam.z + this.height / 2];
    this.pose(cam); const [a, b] = this.project(x, y, up); return [a, b];
  }
  private project = (x: number, y: number, lift = 0): [number, number, boolean] => {
    const v = this.tmp.set(x, (this.land ? footing(this.land, x, y) : 0) + lift, y).project(this.stage!.cam);
    return [((v.x + 1) / 2) * this.width, ((1 - v.y) / 2) * this.height, v.z < 1];
  };

  /** Shape the land a few milliseconds at a time; true once this match's world stands. */
  prepare(w: World): boolean {
    const key = landKey(w);
    if (this.stage ? this.stage.land?.key === key : lands.some((l) => l.key === key)) { this.ready = 1; return true; }
    let l = lands.find((o) => o.key === key) ?? null;
    if (!l) {
      if (this.job?.key !== key) this.job = { key, run: shaping(w) };
      const t = performance.now();
      while (performance.now() - t < 14) { const s = this.job.run.next(); if (s.done) { l = s.value; break; } this.ready = s.value * 0.95; }
      if (!l) return false;
      this.job = null; lands = [l, ...lands].slice(0, 2);
    }
    this.stage?.raise(l, w); this.lastSync = -1e9; this.ready = 1; this.firstPaint = true;
    return true;
  }

  draw(cam: Camera, s: Scene) {
    const w = s.world, now = performance.now(), dt = Math.min(0.1, (now - this.lastAt) / 1000); this.lastAt = now;
    if (!this.prepare(w)) return;
    if (!this.stage) return this.plain(cam, s);
    const st = this.stage, clock = (now - this.start) / 1000;
    this.pace.least = this.quality === "low" ? LIGHT : 0; if (!document.hidden) this.pace.step(dt < this.rest * 1.4 ? 0.02 : dt); const rung = this.rung, full = this.quality === "uhd", rich = full ? Math.max(1, rung.rich * 1.35) : rung.rich; this.fitSize(rung);
    if (!this.pace.least && !this.rest && this.pace.at !== this.kept && this.pace.settled) keep(st.card, (this.kept = this.pace.at));
    const { d, y, z, k } = this.pose(cam), eye = st.cam.position, focal = this.height / (2 * Math.tan((st.cam.fov * Math.PI) / 360));
    st.sky.set((dayPhase(w.tick + s.frac) + 0.02) % 1, season(w.tick + s.frac), this.rain ?? Heavens.shower((w.tick + s.frac) / TPS)); st.weather.aim(st.cam, d);
    shared.uTime.value = s.calm ? clock * 0.25 : clock; shared.uWind.value = s.calm ? 0.25 : 1; shared.uEye.value.copy(eye); shared.uShroud.value = s.eyes >= 0 ? 1 : 0;
    // Eyes get used to the shade of a wood.
    if (k > 0) this.dim += (st.flora!.depth(eye.x, eye.z) - this.dim) * (1 - Math.exp(-dt * 1.4)); shared.uNear.value = k; const to = cam.walk?.to; shared.uFocus.value.set(to?.x ?? 0, to?.up ?? 0, to?.y ?? 0, to && k > 0.6 ? to.room : 0); shared.uHaze.value = ((0.30 - 0.18 * smooth(30, 110, d)) / (d + 30)) * (1 - 0.45 * k);
    const ring = ringAt(w.blight, w.tick + s.frac); shared.uRing.value.set(ring.x, ring.y, w.tick >= (w.blight[0]?.from ?? 1e9) ? ring.r : 0);
    // Among people the shadows gather close ahead, sharp enough for fingers and spokes.
    const wide = Math.max(9, Math.min(120, (this.width / cam.z) * 0.62 + 4)), ahead = st.cam.getWorldDirection(new THREE.Vector3()), low = this.spot.clone().addScaledVector(ahead.setY(0).normalize(), 5.5);
    st.sky.aim(this.tmp.set(cam.x, y, cam.y).lerp(new THREE.Vector3(eye.x, y, eye.z), 0.08).lerp(low, k).clone(), wide + ((rung.foot > 2048 ? 9 : 7) - wide) * k, st.actors.view, k > 0.5, k > 0.5 ? rung.foot : rung.map);
    if (Math.abs(w.tick - this.lastSync) > TPS) { this.lastSync = w.tick; st.flora!.sync(w); }
    this.paint(w, s.eyes, dt);
    const view = st.actors.view; view.eye.copy(eye); view.focal = focal; view.rich = rich; view.frustum.setFromProjectionMatrix(this.sight.multiplyMatrices(st.cam.projectionMatrix, st.cam.matrixWorldInverse));
    st.ground!.detail(eye, focal * Math.min(1, 0.4 + rich * 0.6)); st.flora!.detail(view, rich, k > 0.5 ? rung.leafy : 0); st.turf!.aim(st.cam, focal, k, rung.lush);
    const vis = s.eyes >= 0 ? w.vis[s.eyes] : null;
    const sees = (u: Unit) => s.eyes < 0 || u.owner === s.eyes || (vis![Math.floor(u.y) * SIZE + Math.floor(u.x)] === 2 && !u.hidden);
    const lit = (b: Building) => { for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) if (vis![j * SIZE + i] === 2) return true; return false; };
    st.actors.update({ world: w, frac: s.frac, eyes: s.eyes, ghosted: (u) => u.hidden, sees, lit, zoom: z, calm: !!s.calm, focal, faces: rung.people, lush: k > 0.5 ? rung.lush : 0, trunk: (x, y) => st.flora!.trunk(x, y) }, st.land!, dt, eye);
    const map = st.gl.shadowMap; map.autoUpdate = false; map.needsUpdate = this.count++ % rung.shadows === 0;
    st.finish.glow = rung.air; if (!rung.smooth) st.weather.mesh.visible = false;
    st.finish.smooth = rung.smooth; st.finish.rich = rung.shade; st.finish.render(st.gl, st.scene, st.cam, st.sky.exposure * (1 + this.dim * 0.95 * k), Math.max(0.55, 14 / cam.z) * (1 - k) + 0.2 * k, st.sky.sun);
    this.world = w;
    // Down among people the world speaks for itself: no names, bars or lines over it.
    if (k > 0.3) this.over.wipe(this.width, this.height, this.dpr); else this.over.draw(this.width, this.height, this.dpr, cam.z, s, this.project, Actors.folk(cam.z), sees, lit, clock);
  }

  /** Roads, worn ground, sight and firelight, eased so that nothing pops. */
  private paint(w: World, eyes: number, passed: number) {
    // Nothing here moves fast, so a few times a second is plenty, and nothing is sent while nothing changes.
    this.owed += passed; if (!this.firstPaint && (this.owed < 0.07 || (this.still && w.tick === this.wantAt && eyes === this.wantFor))) return;
    const dt = this.owed; this.owed = 0; const again = w.tick !== this.wantAt || eyes !== this.wantFor; this.wantFor = eyes;
    const st = this.stage!, d = st.tiles.image.data as Uint8Array, f = st.soft, k = 1 - Math.exp(-dt * 2.2), want = this.want, vis = eyes >= 0 ? w.vis[eyes] : null;
    if (w.tick !== this.wantAt) {
      this.wantAt = w.tick; want.fill(0);
      for (let i = 0; i < w.road.length; i++) if (w.road[i]) want[i * 4] = 255;
      const around = (b: Building, r: number, ch: number, v: number) => { for (let y = Math.max(0, b.y - r); y < Math.min(SIZE, b.y + b.h + r); y++) for (let x = Math.max(0, b.x - r); x < Math.min(SIZE, b.x + b.w + r); x++) { const q = Math.max(b.x - x, x - b.x - b.w + 1, b.y - y, y - b.y - b.h + 1, 0), i = (y * SIZE + x) * 4 + ch; want[i] = Math.max(want[i], v * (1 - q / (r + 1)) ** 1.4); } };
      for (const b of w.buildings) { around(b, 1, 1, b.type === "farm" ? 235 : 215); if (b.done >= b.need && b.type !== "farm" && b.type !== "storehouse") around(b, b.type === "keep" ? 4 : 3, 3, b.type === "tower" || b.type === "house" ? 130 : 215); else if (b.hp < BUILDINGS[b.type].hp * 0.55 && b.done >= b.need) around(b, 4, 3, 255); }
    }
    if (again) for (let i = 0, n = SIZE * SIZE; i < n; i++) { const o = i * 4; want[o + 2] = vis ? (vis[i] === 2 ? 255 : vis[i] ? 118 : 0) : 255; }
    const snap = this.firstPaint; this.firstPaint = false;
    let off = 0; for (let i = 0; i < f.length; i++) { const q = want[i] - f[i]; if (q === 0) continue; if (snap || (q < 0.6 && q > -0.6)) f[i] = want[i]; else f[i] += q * k; d[i] = f[i]; off++; }
    this.still = !off; if (off || snap) st.tiles.needsUpdate = true;
  }
  private want = new Float32Array(SIZE * SIZE * 4); private wantAt = -1; private wantFor = -2; private firstPaint = true;

  private fitSize(rung: Rung) {
    const cap = (this.quality === "hd" ? 1080 : 2160) / Math.max(1, Math.min(this.height, this.width * 0.5625) * this.dpr), r = this.dpr * Math.min(1, cap) * sharpness(rung, this.dpr, this.quality === "uhd"), w = Math.max(2, Math.round(this.width * r)), h = Math.max(2, Math.round(this.height * r)), key = `${w}x${h}`;
    if (key === this.sized) return; this.sized = key;
    this.stage!.gl.setSize(w, h, false); this.stage!.finish.size(w, h);
  }

  /** Without WebGL the same match plays on a painted relief from above. */
  private plain(cam: Camera, s: Scene) {
    const c = this.flatC!, l = lands[0], w = s.world, z = cam.z, X = (x: number) => (x - cam.x) * z + this.width / 2, Y = (y: number) => (y - cam.y) * z + this.height / 2;
    this.map ??= relief(l, 1280); if (this.mapKey !== l.key) { this.mapKey = l.key; this.map = relief(l, 1280); }
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.fillStyle = "#1d1721"; c.fillRect(0, 0, this.width, this.height); c.drawImage(this.map, X(0), Y(0), SIZE * z, SIZE * z);
    if (w.tick >= (w.blight[0]?.from ?? 1e9)) { const g = ringAt(w.blight, w.tick); shade(c, X(0), Y(0), SIZE * z, X(g.x), Y(g.y), g.r * z, 3); }
    const vis = s.eyes >= 0 ? w.vis[s.eyes] : null, sees = (u: Unit) => s.eyes < 0 || u.owner === s.eyes || (vis![Math.floor(u.y) * SIZE + Math.floor(u.x)] === 2 && !u.hidden);
    const lit = (b: Building) => vis![b.y * SIZE + b.x] === 2;
    for (const b of w.buildings) if (s.eyes < 0 || b.owner === s.eyes || lit(b)) { c.fillStyle = TINCTURES[b.owner].main; c.strokeStyle = "rgba(20,13,26,.8)"; c.fillRect(X(b.x), Y(b.y), b.w * z, b.h * z); c.strokeRect(X(b.x), Y(b.y), b.w * z, b.h * z); }
    this.over.draw(this.width, this.height, this.dpr, Math.min(z, 14), s, (x, y, lift = 0) => [X(x), Y(y) - lift * 4, true], 0.6, sees, lit, performance.now() / 1000);
  }
  private map: HTMLCanvasElement | null = null; private mapKey = "";

  destroy() { this.host.replaceChildren(); }
}

/** Darken everything outside the ring, on any flat map. */
export function shade(c: CanvasRenderingContext2D, x: number, y: number, side: number, cx: number, cy: number, r: number, line: number) {
  c.save(); c.beginPath(); c.rect(x, y, side, side); c.clip();
  c.beginPath(); c.rect(x, y, side, side); c.arc(cx, cy, r, 0, Math.PI * 2, true); c.fillStyle = "rgba(38,24,32,.74)"; c.fill("evenodd");
  c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.strokeStyle = "#ff8a3c"; c.lineWidth = line; c.stroke(); c.restore();
}

/** A relief of any world, for previews and the overview map. Remembers the last two landscapes. */
export function reliefOf(w: World, px: number): HTMLCanvasElement {
  const key = landKey(w); let l = lands.find((o) => o.key === key);
  if (!l) { const run = shaping(w); for (;;) { const s = run.next(); if (s.done) { l = s.value; break; } } lands = [...lands.slice(0, 1), l!]; }
  return relief(l!, px);
}
/** The same, in slices, so the page stays responsive. */
export async function reliefSoon(w: World, px: number, stop: () => boolean): Promise<HTMLCanvasElement | null> {
  const key = landKey(w); let l = lands.find((o) => o.key === key);
  if (!l) {
    const run = shaping(w); let t = performance.now();
    for (;;) { const s = run.next(); if (s.done) { l = s.value; break; } if (performance.now() - t > 12) { await new Promise((r) => setTimeout(r)); if (stop()) return null; t = performance.now(); } }
    lands = [...lands.slice(0, 1), l!];
  }
  return relief(l!, px);
}

const pictures = new Map<string, string>();
/** A small portrait of a unit or building, rendered with the same models as the map. */
export function portrait(type: string, p: number): string {
  const key = `${type}${p}`, st = theStage(), had = pictures.get(key); if (had) return had;
  if (!st) return "";
  const N = 176, geo = st.actors.shapes[type]; if (!geo) return "";
  const scene = new THREE.Scene(), g = new THREE.InstancedBufferGeometry(), t = new THREE.Color(TINCTURES[p].main);
  for (const a in geo.attributes) g.setAttribute(a, geo.attributes[a]);
  const one = (n: string, v: number[]) => g.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(v), 4));
  one("iPos", [0, 0, 0, 1]); one("iTurn", [type in BUILDINGS ? -0.45 : 0.75, 0.6, 0.25, 0]); one("iTint", [t.r, t.g, t.b, 1]); one("iMore", [99, 0, 0, 0]); g.instanceCount = 1;
  geo.computeBoundingBox(); const box = geo.boundingBox!, mid = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() * 0.5;
  const m = new THREE.Mesh(g, st.actors.mats.lit); m.frustumCulled = false; scene.add(m);
  const old = [shared.uNight, shared.uSnow, shared.uAutumn, shared.uHaze, shared.uShroud, shared.uRain].map((u) => u.value), ring = shared.uRing.value.z, sun = shared.uSun.value.clone(), col = shared.uSunCol.value.clone(), eye = shared.uEye.value.clone();
  shared.uNight.value = shared.uSnow.value = shared.uAutumn.value = shared.uHaze.value = shared.uShroud.value = shared.uRain.value = shared.uRing.value.z = 0;
  const dir = new THREE.Vector3(0.62, 0.62, 0.5).normalize(); shared.uSun.value.copy(dir); shared.uSunCol.value.setRGB(3.1, 2.5, 1.8);
  const key1 = new THREE.DirectionalLight(new THREE.Color(3.1, 2.5, 1.8), Math.PI); key1.position.copy(dir); scene.add(key1, new THREE.HemisphereLight(new THREE.Color(0.62, 0.68, 0.85), new THREE.Color(0.4, 0.32, 0.25), Math.PI));
  const cam = new THREE.PerspectiveCamera(24, 1, 0.1, 50), k = r / Math.sin((12 * Math.PI) / 180); cam.position.set(mid.x, mid.y + k * 0.42, mid.z + k * 0.9); cam.lookAt(mid); shared.uEye.value.copy(cam.position);
  const rt = new THREE.WebGLRenderTarget(N, N, { samples: 4 }), gl = st.gl, tone = gl.toneMapping; gl.setClearColor(0x000000, 0); gl.toneMapping = THREE.NoToneMapping; gl.setRenderTarget(rt); gl.clear(); gl.render(scene, cam);
  const px = new Uint8Array(N * N * 4); gl.readRenderTargetPixels(rt, 0, 0, N, N, px); gl.setRenderTarget(null); gl.toneMapping = tone; rt.dispose(); g.dispose();
  [shared.uNight, shared.uSnow, shared.uAutumn, shared.uHaze, shared.uShroud, shared.uRain].forEach((u, i) => { u.value = old[i]; }); shared.uRing.value.z = ring; shared.uSun.value.copy(sun); shared.uSunCol.value.copy(col); shared.uEye.value.copy(eye);
  const cv = document.createElement("canvas"); cv.width = cv.height = N; const c = cv.getContext("2d")!, img = c.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = ((N - 1 - y) * N + x) * 4, o = (y * N + x) * 4, a = px[i + 3]; for (let q = 0; q < 3; q++) img.data[o + q] = a ? 255 * Math.pow(Math.min(1, px[i + q] / 255 / (a / 255)), 1 / 2.2) : 0; img.data[o + 3] = a; }
  c.putImageData(img, 0, 0); const url = cv.toDataURL(); pictures.set(key, url); return url;
}
