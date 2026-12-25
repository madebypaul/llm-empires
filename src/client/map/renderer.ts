import * as THREE from "three";
import { ringAt } from "../../engine/blight.ts";
import { BUILDINGS, SIZE, TPS, dayPhase, season } from "../../engine/rules.ts";
import type { Building, GameEvent, Unit, World } from "../../engine/types.ts";
import { Actors } from "./actors.ts";
import { Flora } from "./flora.ts";
import { noiseTexture, shared } from "./glsl.ts";
import { Ground } from "./ground.ts";
import { Finish, Heavens, Weather } from "./heavens.ts";
import { firstMet, footing, landKey, relief, shaping, type Land } from "./land.ts";
import { Overlay } from "./overlay.ts";
import { TINCTURES } from "./palette.ts";

export { companies, seat, spoken, VOICE, type Company } from "./overlay.ts";

/** x and y: the tile looked at. z: pixels per tile there. tilt and yaw bend the view in radians from its usual pose. */
export interface Camera { x: number; y: number; z: number; tilt?: number; yaw?: number }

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

/** auto follows the screen and the speed of the machine; hd draws at most 1080 lines; uhd draws every pixel of the screen, up to 4K. */
export type Quality = "auto" | "hd" | "uhd";
const FOV = 32, TAN = Math.tan((FOV * Math.PI) / 360);
const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The GPU side, kept between pages so the world does not have to be raised twice. */
class Stage {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(FOV, 1, 0.5, 1500);
  readonly sky = new Heavens(); readonly finish = new Finish(); readonly actors = new Actors(); readonly weather = new Weather();
  ground: Ground | null = null; flora: Flora | null = null; land: Land | null = null;
  readonly tiles = new THREE.DataTexture(new Uint8Array(SIZE * SIZE * 4), SIZE, SIZE);
  readonly soft = new Float32Array(SIZE * SIZE * 4);
  constructor() {
    this.gl = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.outputColorSpace = THREE.LinearSRGBColorSpace; this.gl.setPixelRatio(1);
    this.tiles.magFilter = this.tiles.minFilter = THREE.LinearFilter; this.tiles.needsUpdate = true;
    shared.uNoise.value = noiseTexture(); shared.uTiles.value = this.tiles;
    this.scene.add(this.sky.group, this.actors.group, this.weather.mesh); this.scene.matrixWorldAutoUpdate = true;
  }
  raise(l: Land, w: World) {
    if (this.ground) { this.scene.remove(this.ground.group); this.ground.dispose(); } if (this.flora) { this.scene.remove(this.flora.group); this.flora.dispose(); }
    this.land = l; this.ground = new Ground(l); this.flora = new Flora(l, w, this.gl); this.scene.add(this.ground.group, this.flora.group); this.soft.fill(0); this.actors.reset();
  }
}
let stage: Stage | null | undefined;
const theStage = () => { if (stage === undefined) { try { stage = new Stage(); } catch { stage = null; } } return stage; };
let lands: Land[] = [];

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
  /** How much a slow machine is spared, 0 to 3. */
  lean = 0; private count = 0;
  private scale = 1; private slow = 0; private frames = 0; private spent = 0; private lastAt = 0; private lastSync = -1e9; private sized = "";
  private ray = new THREE.Raycaster(); private tmp = new THREE.Vector3(); private start = performance.now();

  constructor(readonly host: HTMLElement) {
    if (this.stage) host.appendChild(this.stage.gl.domElement);
    else { this.flat = document.createElement("canvas"); this.flatC = this.flat.getContext("2d"); host.appendChild(this.flat); }
    host.appendChild(this.paper);
    if (this.stage) { const tall = this.stage.actors.tall; this.over.tall = (t) => tall[t] ?? 2; }
  }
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
    c.lookAt(cam.x, y, cam.y); c.aspect = this.width / this.height; c.near = Math.max(0.3, d * 0.04); c.far = 900 + d * 2; c.updateProjectionMatrix(); c.updateMatrixWorld();
    return { d, y };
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
  toScreen(cam: Camera, x: number, y: number): [number, number] {
    if (!this.stage) return [(x - cam.x) * cam.z + this.width / 2, (y - cam.y) * cam.z + this.height / 2];
    this.pose(cam); const [a, b] = this.project(x, y); return [a, b];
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
    this.stage?.raise(l, w); this.lastSync = -1e9; this.ready = 1;
    return true;
  }

  draw(cam: Camera, s: Scene) {
    const w = s.world, now = performance.now(), dt = Math.min(0.1, (now - this.lastAt) / 1000); this.lastAt = now;
    if (!this.prepare(w)) return;
    if (!this.stage) return this.plain(cam, s);
    const st = this.stage, clock = (now - this.start) / 1000;
    this.tune(dt); this.fitSize();
    const { d, y } = this.pose(cam), eye = st.cam.position, focal = this.height / (2 * TAN);
    st.sky.set((dayPhase(w.tick + s.frac) + 0.02) % 1, season(w.tick + s.frac), this.rain ?? Heavens.shower((w.tick + s.frac) / TPS)); st.weather.aim(st.cam, d);
    shared.uTime.value = s.calm ? clock * 0.25 : clock; shared.uWind.value = s.calm ? 0.25 : 1; shared.uEye.value.copy(eye); shared.uShroud.value = s.eyes >= 0 ? 1 : 0;
    shared.uHaze.value = (0.30 - 0.18 * smooth(30, 110, d)) / (d + 30);
    const ring = ringAt(w.blight, w.tick + s.frac); shared.uRing.value.set(ring.x, ring.y, w.tick >= (w.blight[0]?.from ?? 1e9) ? ring.r : 0);
    st.sky.aim(this.tmp.set(cam.x, y, cam.y).lerp(new THREE.Vector3(eye.x, y, eye.z), 0.08).clone(), Math.max(9, Math.min(120, (this.width / cam.z) * 0.62 + 4)));
    if (Math.abs(w.tick - this.lastSync) > TPS) { this.lastSync = w.tick; st.flora!.sync(w); }
    this.paint(w, s.eyes, dt);
    st.ground!.detail(eye, focal); st.flora!.detail(eye, focal, this.quality === "uhd" ? 1.35 : this.scale < 0.6 ? 0.6 : 1);
    const vis = s.eyes >= 0 ? w.vis[s.eyes] : null;
    const sees = (u: Unit) => s.eyes < 0 || u.owner === s.eyes || (vis![Math.floor(u.y) * SIZE + Math.floor(u.x)] === 2 && !u.hidden);
    const lit = (b: Building) => { for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) if (vis![j * SIZE + i] === 2) return true; return false; };
    st.actors.update({ world: w, frac: s.frac, eyes: s.eyes, ghosted: (u) => u.hidden, sees, lit, zoom: cam.z, calm: !!s.calm }, st.land!, dt, eye);
    const map = st.gl.shadowMap; map.autoUpdate = false; map.needsUpdate = this.lean < 2 || this.count++ % (this.lean === 2 ? 3 : 8) === 0;
    st.finish.glow = this.lean < 1; if (this.lean > 2) st.weather.mesh.visible = false;
    st.finish.rich = this.quality === "uhd" || this.scale > 0.6; st.finish.render(st.gl, st.scene, st.cam, st.sky.exposure, Math.max(0.55, 14 / cam.z), st.sky.sun);
    this.over.draw(this.width, this.height, this.dpr, cam.z, s, this.project, Actors.folk(cam.z), sees, lit, clock);
  }

  /** Roads, worn ground, sight and firelight, eased so that nothing pops. */
  private paint(w: World, eyes: number, dt: number) {
    const st = this.stage!, d = st.tiles.image.data as Uint8Array, f = st.soft, k = 1 - Math.exp(-dt * 2.2), want = this.want, vis = eyes >= 0 ? w.vis[eyes] : null;
    if (w.tick !== this.wantAt) {
      this.wantAt = w.tick; want.fill(0);
      for (let i = 0; i < w.road.length; i++) if (w.road[i]) want[i * 4] = 255;
      const around = (b: Building, r: number, ch: number, v: number) => { for (let y = Math.max(0, b.y - r); y < Math.min(SIZE, b.y + b.h + r); y++) for (let x = Math.max(0, b.x - r); x < Math.min(SIZE, b.x + b.w + r); x++) { const q = Math.max(b.x - x, x - b.x - b.w + 1, b.y - y, y - b.y - b.h + 1, 0), i = (y * SIZE + x) * 4 + ch; want[i] = Math.max(want[i], v * (1 - q / (r + 1)) ** 1.4); } };
      for (const b of w.buildings) { around(b, 1, 1, b.type === "farm" ? 235 : 215); if (b.done >= b.need && b.type !== "farm" && b.type !== "storehouse") around(b, b.type === "keep" ? 4 : 3, 3, b.type === "tower" || b.type === "house" ? 130 : 215); else if (b.hp < BUILDINGS[b.type].hp * 0.55 && b.done >= b.need) around(b, 4, 3, 255); }
    }
    for (let i = 0, n = SIZE * SIZE; i < n; i++) { const o = i * 4; want[o + 2] = vis ? (vis[i] === 2 ? 255 : vis[i] ? 118 : 0) : 255; }
    const snap = this.firstPaint; this.firstPaint = false;
    for (let i = 0; i < f.length; i++) { f[i] += (want[i] - f[i]) * (snap ? 1 : k); d[i] = f[i]; }
    st.tiles.needsUpdate = true;
  }
  private want = new Float32Array(SIZE * SIZE * 4); private wantAt = -1; private firstPaint = true;

  /** Hold a smooth pace by drawing fewer pixels when the machine struggles. */
  private tune(dt: number) {
    if (document.hidden || dt <= 0) return;
    this.frames++; this.spent += dt;
    if (this.frames < 40) return;
    const ms = (this.spent / this.frames) * 1000; this.frames = 0; this.spent = 0;
    const floor = this.quality === "uhd" ? 0.75 : 0.42;
    if (ms > 27) { this.scale = Math.max(floor, this.scale * 0.84); this.slow++; } else if (ms < 17.5 && this.scale < 1 && this.slow < 6) this.scale = Math.min(1, this.scale * 1.08);
    // Fewer pixels were not enough: do without light in the air, then let shadows lag, then thin the weather out.
    if (this.scale <= floor + 0.01 && ms > 30) this.lean = Math.min(3, this.lean + 1); else if (ms < 15 && this.lean && this.slow < 6) this.lean--;
  }
  private fitSize() {
    const cap = (this.quality === "hd" ? 1080 : 2160) / Math.max(1, Math.min(this.height, this.width * 0.5625) * this.dpr), r = this.dpr * Math.min(1, cap) * Math.round(this.scale * 20) / 20, w = Math.max(2, Math.round(this.width * r)), h = Math.max(2, Math.round(this.height * r)), key = `${w}x${h}`;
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
