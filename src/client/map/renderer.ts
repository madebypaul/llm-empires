import { SIZE, TPS, UNITS, isBoat, isMilitary } from "../../engine/rules.ts";
import type { Building, GameEvent, Unit, World } from "../../engine/types.ts";
import { INK, TINCTURES, drawShield } from "./palette.ts";
import { B, RISE, houseSprite, unitSprite } from "./sprites.ts";
import { G, Growth, paintGround } from "./terrain.ts";

export interface Camera { x: number; y: number; z: number }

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
  calm?: boolean;
}

const DISPLAY = "'Grenze Gotisch Variable', 'Grenze Gotisch', serif";
const TEXT = "'Alegreya Sans', sans-serif";

export interface Company { owner: number; units: Unit[]; x: number; y: number; name: string }

/** Soldiers standing together, so a crowd reads as one force with a head count. */
export function companies(w: World, see: (u: Unit) => boolean): Company[] {
  const out: Company[] = [];
  for (const p of w.players) {
    const mine = w.units.filter((u) => u.owner === p.id && isMilitary(u.type) && !u.aboard && see(u));
    const open = new Set(mine);
    for (const u of mine) {
      if (!open.delete(u)) continue;
      const group = [u];
      for (let i = 0; i < group.length; i++) for (const v of open) {
        const dx = v.x - group[i].x, dy = v.y - group[i].y;
        if (dx * dx + dy * dy < 7 && isBoat(v.type) === isBoat(u.type)) { open.delete(v); group.push(v); }
      }
      if (group.length < 3) continue;
      const names = new Map<string, number>();
      for (const g of group) if (g.squad) names.set(g.squad, (names.get(g.squad) ?? 0) + 1);
      out.push({
        owner: p.id, units: group, x: group.reduce((s, g) => s + g.x, 0) / group.length,
        y: Math.min(...group.map((g) => g.y)), name: [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "",
      });
    }
  }
  return out;
}

export class Renderer {
  private ground: HTMLCanvasElement | null = null;
  private growth = new Growth();
  private seed = "";
  private lastSync = -99;
  private fog = document.createElement("canvas");
  private c: CanvasRenderingContext2D;
  width = 0;
  height = 0;
  dpr = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.c = canvas.getContext("2d")!;
    this.fog.width = this.fog.height = SIZE;
  }

  resize(w: number, h: number, dpr = Math.min(2, window.devicePixelRatio || 1)) {
    this.width = w; this.height = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
  }

  /** Zoom at which the whole map just fits. */
  fit() { return Math.min(this.width, this.height) / SIZE; }
  toWorld(cam: Camera, sx: number, sy: number): [number, number] { return [(sx - this.width / 2) / cam.z + cam.x, (sy - this.height / 2) / cam.z + cam.y]; }
  toScreen(cam: Camera, x: number, y: number): [number, number] { return [(x - cam.x) * cam.z + this.width / 2, (y - cam.y) * cam.z + this.height / 2]; }

  draw(cam: Camera, s: Scene) {
    const c = this.c, w = s.world, z = cam.z;
    const key = `${w.setup.seed}/${w.setup.map}`;
    if (key !== this.seed) { this.seed = key; this.ground = paintGround(w); this.growth = new Growth(); this.lastSync = -99; }
    if (Math.abs(w.tick - this.lastSync) >= 3) { this.growth.sync(w); this.lastSync = w.tick; }

    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = "#0b2027";
    c.fillRect(0, 0, this.width, this.height);
    const ox = this.width / 2 - cam.x * z, oy = this.height / 2 - cam.y * z;
    c.save();
    c.translate(ox, oy);
    c.imageSmoothingQuality = "high";
    // Copy only the visible part; huge source rectangles are slow on phones.
    const x0 = Math.max(0, -ox / z), y0 = Math.max(0, -oy / z), x1 = Math.min(SIZE, (this.width - ox) / z), y1 = Math.min(SIZE, (this.height - oy) / z);
    if (x1 <= x0 || y1 <= y0) { c.restore(); return; }
    for (const layer of [this.ground!, this.growth.canvas]) c.drawImage(layer, x0 * G, y0 * G, (x1 - x0) * G, (y1 - y0) * G, x0 * z, y0 * z, (x1 - x0) * z, (y1 - y0) * z);

    const eyes = s.eyes, vis = eyes >= 0 ? w.vis[eyes] : null;
    const seeUnit = (u: Unit) => eyes < 0 || u.owner === eyes || (vis![Math.floor(u.y) * SIZE + Math.floor(u.x)] === 2 && !u.hidden);
    const lit = (b: Building) => { for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (vis![y * SIZE + x] === 2) return true; return false; };
    const inView = (x: number, y: number, m = 3) => x > x0 - m && x < x1 + m && y > y0 - m && y < y1 + m;

    for (const t of w.traps) {
      const x = (t.tile % SIZE) + 0.5, y = Math.floor(t.tile / SIZE) + 0.5;
      if (inView(x, y) && (eyes < 0 || t.owner === eyes || t.known & (1 << eyes))) this.chain(x * z, y * z, z, t.owner);
    }

    const shown = w.buildings.filter((b) => inView(b.x + 1, b.y + 1) && (eyes < 0 || b.owner === eyes || lit(b)));
    const px = (u: Unit) => u.px + (u.x - u.px) * s.frac, py = (u: Unit) => u.py + (u.y - u.py) * s.frac;
    const size = Math.max(z * 1.45, 17);
    const things: { y: number; draw: () => void }[] = [];
    for (const b of shown) things.push({ y: b.type === "farm" ? b.y : b.y + b.h - 0.3, draw: () => this.house(w, b, z) });
    if (vis) for (const k of w.players[eyes].known) {
      if (!shown.some((b) => b.id === k.id) && inView(k.x, k.y)) things.push({ y: k.y, draw: () => { c.globalAlpha = 0.45; const d = k.type === "keep" ? 3 : k.type === "tower" ? 1 : 2; this.stamp(k.type, k.owner, k.x, k.y, d, d, z); c.globalAlpha = 1; } });
    }
    for (const u of w.units) {
      if (u.aboard || !inView(u.x, u.y) || !seeUnit(u)) continue;
      const x = px(u), y = py(u);
      things.push({ y, draw: () => this.unit(w, u, x * z, y * z, size * (u.type === "villager" ? 0.82 : u.type === "galley" ? 1.55 : u.type === "ram" || u.type === "knight" ? 1.2 : 1), s) });
    }
    things.sort((a, b) => a.y - b.y).forEach((t) => t.draw());

    this.effects(w, s, z, vis);
    if (vis) this.shroud(vis, z);
    if (s.mark) this.ring(s.mark.x * z, s.mark.y * z, z, w.tick + s.frac);
    if (s.ghost) { c.fillStyle = s.ghost.ok ? "rgba(140,220,150,.45)" : "rgba(230,80,60,.45)"; c.strokeStyle = INK; c.fillRect(s.ghost.x * z, s.ghost.y * z, s.ghost.w * z, s.ghost.h * z); c.strokeRect(s.ghost.x * z, s.ghost.y * z, s.ghost.w * z, s.ghost.h * z); }
    if (s.labels !== false) this.labels(w, z, vis);
    this.banners(w, z, seeUnit);
    c.restore();
    if (s.drag) { c.strokeStyle = "#fff"; c.lineWidth = 1.5; c.fillStyle = "rgba(255,255,255,.12)"; const { x, y, x2, y2 } = s.drag; c.fillRect(x, y, x2 - x, y2 - y); c.strokeRect(x, y, x2 - x, y2 - y); }
  }

  private stamp(type: Building["type"], p: number, x: number, y: number, w: number, h: number, z: number) {
    const cv = houseSprite(type, p, w, h, z * this.dpr), k = z / B;
    this.c.drawImage(cv, x * z - 6 * k, y * z - RISE * k, (w * B + 12) * k, (h * B + RISE + 6) * k);
  }

  private house(w: World, b: Building, z: number) {
    const c = this.c, X = b.x * z, Y = b.y * z, W = b.w * z, H = b.h * z, full = b.done >= b.need;
    if (b.type !== "farm") { c.fillStyle = "rgba(16,30,30,.3)"; c.beginPath(); c.ellipse(X + W * 0.56, Y + H * 0.9, W * 0.62, H * 0.26, 0, 0, 7); c.fill(); }
    if (full) this.stamp(b.type, b.owner, b.x, b.y, b.w, b.h, z);
    else {
      const k = b.done / b.need;
      c.fillStyle = "#a98f5f"; c.strokeStyle = INK; c.lineWidth = 1.2; c.fillRect(X, Y + H * 0.1, W, H * 0.86); c.strokeRect(X, Y + H * 0.1, W, H * 0.86);
      c.save(); c.beginPath(); c.rect(X - z, Y + H - (H + z) * k, W + 2 * z, (H + z) * k + 4); c.clip(); this.stamp(b.type, b.owner, b.x, b.y, b.w, b.h, z); c.restore();
      c.strokeStyle = "#6b4c2a"; c.lineWidth = Math.max(1, z * 0.07); c.beginPath();
      for (let i = 0; i <= b.w; i++) { c.moveTo(X + (W * i) / b.w, Y + H); c.lineTo(X + (W * i) / b.w, Y - z * 0.25); }
      c.moveTo(X, Y + H * 0.35); c.lineTo(X + W, Y + H * 0.35); c.moveTo(X, Y + H * 0.75); c.lineTo(X + W, Y + H * 0.75); c.stroke();
    }
    const max = { keep: 950, village: 300, farm: 110, armory: 420, blacksmith: 380, hospital: 320, tower: 380, dock: 320 }[b.type];
    if (full && b.hp < max - 1) this.bar(X, Y + H + 2, W, b.hp / max);
    if (full && b.hp < max * 0.55) for (let i = 0; i < 2; i++) {
      const t = ((w.tick * 0.05 + i * 0.5) % 1), fx = X + W * (0.3 + 0.4 * i);
      c.fillStyle = `rgba(40,40,44,${0.42 * (1 - t)})`; c.beginPath(); c.arc(fx + t * z * 0.5, Y + H * 0.2 - t * z * 1.3, z * (0.22 + t * 0.4), 0, 7); c.fill();
      c.fillStyle = "#ff8a3a"; c.beginPath(); c.moveTo(fx - z * 0.16, Y + H * 0.35); c.quadraticCurveTo(fx, Y - z * (0.1 + (w.tick % 3) * 0.06), fx + z * 0.16, Y + H * 0.35); c.fill();
    }
    if (full && z > 9 && (b.queue.length || b.research)) {
      const r = b.research, q = b.queue[0], total = r ? { mail: 22, plate: 35, bodkin: 22, blades: 22 }[r.tech] * TPS : UNITS[q.unit].time * TPS;
      const k = 1 - (r ? r.left : q.left) / total;
      c.strokeStyle = "rgba(16,36,42,.8)"; c.lineWidth = 4; c.beginPath(); c.moveTo(X + 1, Y + H + 1); c.lineTo(X + W - 1, Y + H + 1); c.stroke();
      c.strokeStyle = r ? "#ffb066" : "#dfe9e2"; c.lineWidth = 2; c.beginPath(); c.moveTo(X + 1, Y + H + 1); c.lineTo(X + 1 + (W - 2) * Math.max(0, Math.min(1, k)), Y + H + 1); c.stroke();
    }
  }

  private bar(x: number, y: number, w: number, k: number) {
    const c = this.c;
    c.fillStyle = "rgba(16,36,42,.85)"; c.fillRect(x - 1, y - 1, w + 2, 5);
    c.fillStyle = k > 0.5 ? "#8fd18a" : k > 0.25 ? "#f0b92b" : "#e0452f"; c.fillRect(x, y, w * Math.max(0, k), 3);
  }

  private unit(w: World, u: Unit, x: number, y: number, size: number, s: Scene) {
    const c = this.c, moving = u.x !== u.px || u.y !== u.py;
    const bob = !s.calm && moving && !isBoat(u.type) ? Math.abs(Math.sin((w.tick + s.frac + u.id) * 1.6)) * size * 0.07 : 0;
    if (s.selected?.has(u.id)) { c.strokeStyle = "#fff"; c.lineWidth = 2; c.beginPath(); c.ellipse(x, y + size * 0.26, size * 0.46, size * 0.2, 0, 0, 7); c.stroke(); }
    if (!isBoat(u.type)) { c.fillStyle = "rgba(14,28,28,.34)"; c.beginPath(); c.ellipse(x, y + size * 0.28, size * 0.34, size * 0.12, 0, 0, 7); c.fill(); }
    if (u.hidden) {
      c.save(); c.setLineDash([3, 3]); c.strokeStyle = TINCTURES[u.owner].light; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, size * 0.52, 0, 7); c.stroke(); c.restore();
      c.globalAlpha = 0.72;
    }
    const cv = unitSprite(u.type, u.owner, u.face, size * this.dpr);
    c.drawImage(cv, x - size / 2, y - size * 0.62 - bob, size, size);
    c.globalAlpha = 1;
    const max = UNITS[u.type].hp;
    if (u.hp < max - 0.5 && size > 15) this.bar(x - size * 0.3, y - size * 0.72, size * 0.6, u.hp / max);
    if (u.carry >= 1 && u.carryRes && size > 20) { c.fillStyle = { food: "#e6a23c", wood: "#9a6b3a", stone: "#d6d7cf", iron: "#8fb0c4" }[u.carryRes]; c.strokeStyle = INK; c.lineWidth = 1; c.beginPath(); c.arc(x - size * 0.27, y + size * 0.02, size * 0.1, 0, 7); c.fill(); c.stroke(); }
    if (u.stun > 0) { c.strokeStyle = "#dfe5e6"; c.lineWidth = 2; c.beginPath(); c.ellipse(x, y + size * 0.2, size * 0.34, size * 0.12, 0, 0, 7); c.stroke(); }
  }

  private chain(x: number, y: number, z: number, p: number) {
    const c = this.c, r = Math.max(1.6, z * 0.13);
    for (let i = -2; i <= 2; i++) {
      c.strokeStyle = INK; c.lineWidth = r * 1.1; c.beginPath(); c.ellipse(x + i * r * 1.75, y + (i % 2) * r * 0.5, r * 1.15, r * 0.75, 0.3 * i, 0, 7); c.stroke();
      c.strokeStyle = i % 2 ? "#e2e8e9" : TINCTURES[p].light; c.lineWidth = r * 0.5; c.stroke();
    }
  }

  private effects(w: World, s: Scene, z: number, vis: Uint8Array | null) {
    const c = this.c, now = w.tick + s.frac;
    for (const f of w.fx) {
      if (vis && vis[Math.floor(f.y) * SIZE + Math.floor(f.x)] !== 2) continue;
      const age = now - f.tick, x = f.x * z, y = f.y * z, X = f.x2 * z, Y = f.y2 * z;
      if (f.k === "arrow" && age < 2.2) {
        const t = Math.min(1, age / 2), d = Math.hypot(X - x, Y - y), lift = d * 0.22;
        const at = (k: number): [number, number] => [x + (X - x) * k, y + (Y - y) * k - Math.sin(k * Math.PI) * lift - z * 0.35];
        const [ax, ay] = at(Math.max(0, t - 0.12)), [bx, by] = at(t);
        c.strokeStyle = INK; c.lineWidth = 3; c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
        c.strokeStyle = TINCTURES[f.owner].light; c.lineWidth = 1.5; c.stroke();
      } else if (f.k === "clang" && age > 1.6 && age < 5) {
        const t = (age - 1.6) / 3.4, r = z * (0.3 + t * 0.7);
        c.strokeStyle = `rgba(255,246,206,${1 - t})`; c.lineWidth = 2;
        for (let i = 0; i < 6; i++) { const a = i * 1.047 + 0.3; c.beginPath(); c.moveTo(x + Math.cos(a) * r * 0.45, y - z * 0.4 + Math.sin(a) * r * 0.45); c.lineTo(x + Math.cos(a) * r, y - z * 0.4 + Math.sin(a) * r); c.stroke(); }
      } else if (f.k === "hit" && age < 1.6) {
        c.strokeStyle = `rgba(255,255,255,${0.9 - age * 0.5})`; c.lineWidth = 2; c.beginPath(); c.arc(x, y - z * 0.3, z * 0.42, -1 + age, 0.9 + age); c.stroke();
      } else if (f.k === "chain" && age < 7) {
        const t = age / 7;
        c.strokeStyle = `rgba(230,238,240,${1 - t})`; c.lineWidth = 2.5; c.beginPath(); c.arc(x, y, z * (0.4 + t * 1.5), 0, 7); c.stroke();
        for (let i = 0; i < 5; i++) { const a = i * 1.257; c.beginPath(); c.ellipse(x + Math.cos(a) * z * (0.3 + t), y + Math.sin(a) * z * (0.3 + t), z * 0.16, z * 0.09, a, 0, 7); c.stroke(); }
      } else if (f.k === "dust" && age < 5) {
        const t = age / 5;
        for (let i = 0; i < 4; i++) { c.fillStyle = `rgba(226,210,170,${0.5 * (1 - t)})`; c.beginPath(); c.arc(x + (i - 1.5) * z * 0.35, y + z * 0.2 - t * z * 0.4, z * (0.16 + t * 0.35), 0, 7); c.fill(); }
      } else if (f.k === "heal" && age < 5) {
        const t = age / 5, r = z * 0.13, X0 = x + z * 0.3, Y0 = y - z * (0.5 + t * 0.6);
        c.fillStyle = `rgba(150,235,190,${1 - t})`; c.fillRect(X0 - r, Y0 - r / 3, r * 2, (r * 2) / 3); c.fillRect(X0 - r / 3, Y0 - r, (r * 2) / 3, r * 2);
      } else if (f.k === "fall" && age < 8) {
        const t = age / 8, r = z * 0.26;
        c.globalAlpha = 1 - t; c.strokeStyle = INK; c.lineWidth = 5; c.beginPath(); c.moveTo(x - r, y - r); c.lineTo(x + r, y + r); c.moveTo(x + r, y - r); c.lineTo(x - r, y + r); c.stroke();
        c.strokeStyle = TINCTURES[f.owner]?.main ?? "#fff"; c.lineWidth = 2.5; c.stroke(); c.globalAlpha = 1;
      }
    }
  }

  private shroud(vis: Uint8Array, z: number) {
    const f = this.fog.getContext("2d")!, img = f.createImageData(SIZE, SIZE);
    for (let i = 0; i < vis.length; i++) { img.data[i * 4] = 9; img.data[i * 4 + 1] = 27; img.data[i * 4 + 2] = 33; img.data[i * 4 + 3] = vis[i] === 2 ? 0 : vis[i] === 1 ? 128 : 255; }
    f.putImageData(img, 0, 0);
    this.c.imageSmoothingEnabled = true;
    this.c.drawImage(this.fog, 0, 0, SIZE * z, SIZE * z);
  }

  private ring(x: number, y: number, z: number, t: number) {
    const c = this.c, k = (t / 9) % 1;
    c.strokeStyle = "#fff"; c.lineWidth = 2; c.beginPath(); c.arc(x, y, z * 2.6, 0, 7); c.stroke();
    c.globalAlpha = 1 - k; c.beginPath(); c.arc(x, y, z * (2.6 + k * 1.6), 0, 7); c.stroke(); c.globalAlpha = 1;
  }

  private labels(w: World, z: number, vis: Uint8Array | null) {
    const c = this.c, px = Math.max(13, Math.min(22, 9 + z * 0.42)), taken: [number, number, number, number][] = [];
    c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round";
    c.font = `600 ${px}px ${DISPLAY}`;
    // Biggest places first; a name that would touch another one waits until you zoom in.
    const room = z < 13 ? 12 : z < 17 ? 22 : 99, pad = z < 17 ? 26 : 8;
    for (const p of [...w.places].sort((a, b) => b.size - a.size || a.x - b.x)) {
      if (taken.length >= room) break;
      if (vis && !vis[Math.floor(p.y) * SIZE + Math.floor(p.x)]) continue;
      const tw = c.measureText(p.name).width / 2 + pad, x = Math.max(tw - pad + 6, Math.min(SIZE * z - tw + pad - 6, p.x * z)), y = p.y * z, h = px / 2 + pad * 0.6;
      if (taken.some((t) => x - tw < t[2] && x + tw > t[0] && y - h < t[3] && y + h > t[1])) continue;
      taken.push([x - tw, y - h, x + tw, y + h]);
      c.strokeStyle = "rgba(14,34,40,.6)"; c.lineWidth = 3.5; c.strokeText(p.name, x, y);
      c.fillStyle = p.kind === "lake" ? "#d9efec" : "#f7f3df"; c.fillText(p.name, x, y);
    }
  }

  private banners(w: World, z: number, see: (u: Unit) => boolean) {
    const c = this.c, s = Math.max(14, Math.min(22, z * 0.9));
    c.textBaseline = "middle"; c.textAlign = "left";
    for (const g of companies(w, see)) {
      const n = String(g.units.length);
      c.font = `800 ${s * 0.86}px ${TEXT}`;
      const tw = c.measureText(n).width, W = s + tw + 10, x = g.x * z - W / 2, y = g.y * z - Math.max(z * 1.5, 18) - s;
      c.fillStyle = "rgba(15,47,56,.92)"; c.strokeStyle = TINCTURES[g.owner].main; c.lineWidth = 1.5;
      c.beginPath(); c.roundRect(x - 3, y - 3, W, s + 6, 4); c.fill(); c.stroke();
      drawShield(c, g.owner, x + 1, y, s * 0.82, s, 1);
      c.fillStyle = "#eef2ec"; c.fillText(n, x + s * 0.82 + 6, y + s * 0.54);
    }
  }
}
