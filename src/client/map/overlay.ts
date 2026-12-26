import { nextRing } from "../../engine/blight.ts";
import { BUILDINGS, SIZE, TECHS, TPS, UNITS, isBoat, isMilitary } from "../../engine/rules.ts";
import type { Building, GameEvent, Unit, World } from "../../engine/types.ts";
import { TINCTURES, drawShield } from "./palette.ts";
import type { Scene } from "./renderer.ts";

const SHOW = "Forum, 'Palatino Linotype', Palatino, Georgia, serif", TEXT = "'Figtree Variable', Figtree, system-ui, sans-serif";
const CREAM = "#fff8ea", SHADE = "rgba(20,13,26,";

export interface Company { owner: number; units: Unit[]; x: number; y: number; name: string }

/** Soldiers standing together, so a crowd reads as one force with a head count. */
export function companies(w: World, see: (u: Unit) => boolean): Company[] {
  const out: Company[] = [];
  for (const p of w.players) {
    const open = new Set(w.units.filter((u) => u.owner === p.id && isMilitary(u.type) && !u.aboard && see(u)));
    for (const u of open) {
      open.delete(u);
      const group = [u];
      for (let i = 0; i < group.length; i++) for (const v of open) {
        const dx = v.x - group[i].x, dy = v.y - group[i].y;
        if (dx * dx + dy * dy < 9 && isBoat(v.type) === isBoat(u.type)) { open.delete(v); group.push(v); }
      }
      if (group.length < 3) continue;
      const names = new Map<string, number>();
      for (const g of group) if (g.squad) names.set(g.squad, (names.get(g.squad) ?? 0) + 1);
      out.push({ owner: p.id, units: group, x: group.reduce((s, g) => s + g.x, 0) / group.length, y: group.reduce((s, g) => s + g.y, 0) / group.length, name: [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "" });
    }
  }
  return out;
}

/** Where an empire's voice comes from: its greatest seat, else any of its people. */
export function seat(w: World, p: number): { x: number; y: number; type?: Building["type"] } | null {
  const rank: Partial<Record<Building["type"], number>> = { keep: 3, village: 2, camp: 1 };
  let best: Building | null = null;
  for (const b of w.buildings) if (b.owner === p && rank[b.type] && b.done >= b.need && (!best || rank[b.type]! > rank[best.type]!)) best = b;
  if (best) return { x: best.x + best.w / 2, y: best.y + best.h / 2, type: best.type };
  const u = w.units.find((v) => v.owner === p && !v.aboard);
  return u ? { x: u.x, y: u.y } : w.starts[p] ?? null;
}

export const VOICE = new Set(["say", "offer", "declined", "pact", "pact_broken", "reply"]);
export const spoken = (e: GameEvent): string => String(e.data.text ?? "");

type Project = (x: number, y: number, lift?: number) => [number, number, boolean];

/** Names, banners, bars and speech: crisp type laid over the landscape. */
export class Overlay {
  private c: CanvasRenderingContext2D;
  private born = new Map<number, number>();
  /** The part of the view no panel covers: left, top, right, bottom. */
  private room: [number, number, number, number] = [0, 0, 0, 0];
  /** Height of a building in tiles, so that names clear its roof. */
  tall: (type: string) => number = () => 2;
  constructor(readonly canvas: HTMLCanvasElement) { this.c = canvas.getContext("2d")!; }

  draw(W: number, H: number, dpr: number, z: number, s: Scene, at: Project, folk: number, see: (u: Unit) => boolean, lit: (b: Building) => boolean, now: number) {
    const c = this.c, w = s.world, vis = s.eyes >= 0 ? w.vis[s.eyes] : null;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H); this.clean = false; this.dpr = dpr;
    const room = this.room = s.room ?? [0, 0, W, H];
    const on = (x: number, y: number, m = 60) => x > -m && y > -m && x < W + m && y < H + m;
    this.ring(w, at, now);
    if (s.labels !== false) {
      const kept: number[][] = [];
      if (z <= 30) for (const p of w.players) { const h = p.alive && seat(w, p.id); if (!h) continue; const [x, y, ok] = at(h.x, h.y, this.over(h.type)); if (ok) kept.push([x - 62, y - 34, x + 62, y + 40]); }
      this.places(w, z, vis, at, on, W, kept, room);
    }

    // Bars and progress, only where someone could read them.
    if (z > 11) for (const b of w.buildings) {
      if (s.eyes >= 0 && b.owner !== s.eyes && !lit(b)) continue;
      const [x, y, ok] = at(b.x + b.w / 2, b.y + b.h, 0); if (!ok || !on(x, y)) continue;
      const d = BUILDINGS[b.type], full = b.done >= b.need, wide = Math.min(90, b.w * z * 0.7);
      if (!full) this.bar(x - wide / 2, y + 4, wide, b.done / b.need, "#ffd27a");
      else if (b.hp < d.hp - 1) this.bar(x - wide / 2, y + 4, wide, b.hp / d.hp, b.hp > d.hp * 0.5 ? "#a8d98c" : "#ff7d5c");
      const job = b.research ? 1 - b.research.left / (TECHS[b.research.tech].time * TPS) : b.queue[0] ? 1 - b.queue[0].left / (UNITS[b.queue[0].unit].time * TPS) : -1;
      if (full && job >= 0 && z > 16) this.bar(x - wide / 2, y + 10, wide, job, b.research ? "#ffb066" : "rgba(255,248,234,.85)");
    }
    const pip = Math.max(2.4, Math.min(4.5, z * 0.3));
    for (const u of w.units) {
      if (u.aboard || !see(u)) continue;
      const x0 = u.px + (u.x - u.px) * s.frac, y0 = u.py + (u.y - u.py) * s.frac, [x, y, ok] = at(x0, y0, folk * 1.18); if (!ok || !on(x, y)) continue;
      const max = UNITS[u.type].hp, t = TINCTURES[u.owner];
      if (s.selected?.has(u.id)) { const [gx, gy] = at(x0, y0, 0.05); c.strokeStyle = CREAM; c.lineWidth = 2; c.beginPath(); c.ellipse(gx, gy, Math.max(7, z * folk * 0.42), Math.max(3.5, z * folk * 0.24), 0, 0, 7); c.stroke(); }
      if (z < 15) { c.fillStyle = `${SHADE}.75)`; c.beginPath(); c.arc(x, y, pip + 1.2, 0, 7); c.fill(); c.fillStyle = t.main; c.beginPath(); if (isMilitary(u.type)) { c.moveTo(x, y + pip); c.lineTo(x - pip, y - pip * 0.7); c.lineTo(x + pip, y - pip * 0.7); } else c.arc(x, y, pip * 0.72, 0, 7); c.fill(); }
      else if (u.hp < max - 0.5 && (folk > 0.62 || !isMilitary(u.type) || s.selected?.has(u.id))) this.bar(x - 11, y - 4, 22, u.hp / max, u.hp > max * 0.5 ? "#a8d98c" : "#ff7d5c");
      if (u.hidden) { c.strokeStyle = t.light; c.lineWidth = 1.4; c.setLineDash([3, 3]); c.beginPath(); c.arc(x, y + z * folk * 0.5, Math.max(8, z * folk * 0.6), 0, 7); c.stroke(); c.setLineDash([]); }
    }

    if (s.mark) { const [x, y, ok] = at(s.mark.x, s.mark.y, 0.1); if (ok) { const k = (now / 1.8) % 1, r = Math.max(26, z * 2.4); c.strokeStyle = "#ffd27a"; c.lineWidth = 2; c.beginPath(); c.ellipse(x, y, r, r * 0.62, 0, 0, 7); c.stroke(); c.globalAlpha = 1 - k; c.beginPath(); c.ellipse(x, y, r * (1 + k * 0.7), r * 0.62 * (1 + k * 0.7), 0, 0, 7); c.stroke(); c.globalAlpha = 1; } }
    if (s.ghost) { const g = s.ghost, q = [at(g.x, g.y), at(g.x + g.w, g.y), at(g.x + g.w, g.y + g.h), at(g.x, g.y + g.h)]; c.beginPath(); q.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fillStyle = g.ok ? "rgba(190,235,150,.42)" : "rgba(240,96,66,.45)"; c.fill(); c.strokeStyle = CREAM; c.lineWidth = 1.5; c.stroke(); }
    if (s.drag) { const { x, y, x2, y2 } = s.drag; c.fillStyle = "rgba(255,248,234,.12)"; c.strokeStyle = CREAM; c.lineWidth = 1.5; c.fillRect(x, y, x2 - x, y2 - y); c.strokeRect(x, y, x2 - x, y2 - y); }

    this.eyes = s.eyes; if (s.labels !== false) { this.banners(w, z, at, see, on, folk); this.seats(w, z, at, vis, on, s.focus ?? -1); }
    if (s.voices !== false) this.voices(w, z, s, at, on, now);
  }

  private clean = false;
  wipe(W: number, H: number, dpr: number) { if (this.clean && this.canvas.width === Math.round(W * dpr)) return; this.clean = true; this.c.setTransform(dpr, 0, 0, dpr, 0, 0); this.c.clearRect(0, 0, W, H); }

  private bar(x: number, y: number, w: number, k: number, color: string) {
    const c = this.c; c.fillStyle = `${SHADE}.66)`; c.beginPath(); c.roundRect(x - 1, y - 1, w + 2, 5, 2.5); c.fill();
    c.fillStyle = color; c.beginPath(); c.roundRect(x, y, Math.max(2, w * Math.max(0, Math.min(1, k))), 3, 1.5); c.fill();
  }

  private places(w: World, z: number, vis: Uint8Array | null, at: Project, on: (x: number, y: number) => boolean, W: number, taken: number[][], [L, T, R, B]: number[]) {
    const c = this.c, px = Math.max(14, Math.min(25, 11 + z * 0.36)), room = taken.length + (W < 620 ? 3 : z < 9 ? 0 : 9);
    c.textAlign = "center"; c.textBaseline = "middle";
    for (const p of [...w.places].sort((a, b) => b.size - a.size || a.x - b.x)) {
      if (taken.length >= room) break;
      if (vis && !vis[Math.floor(p.y) * SIZE + Math.floor(p.x)]) continue;
      const [x, y, ok] = at(p.x, p.y, 0.6); if (!ok || !on(x, y)) continue;
      const wet = p.kind === "lake" || p.kind === "river", f = px * Math.min(1.35, 0.82 + p.size / 260);
      c.font = `400 ${f}px ${SHOW}`; c.letterSpacing = `${f * 0.045}px`;
      const hw = c.measureText(p.name).width / 2 + 18, hh = f * 0.75 + 12;
      if (x - hw < L - 12 || x + hw > R + 12 || y - hh < T || y + hh > B || taken.some((t) => x - hw < t[2] && x + hw > t[0] && y - hh < t[3] && y + hh > t[1])) continue;
      taken.push([x - hw, y - hh, x + hw, y + hh]);
      this.name(p.name, x, y, Math.round(f), wet);
    }
    c.letterSpacing = "0px";
  }
  private dpr = 1; private written = new Map<string, HTMLCanvasElement>();
  /** Soft shadows behind letters take long to paint, so each name is painted once and kept. */
  private name(text: string, x: number, y: number, f: number, wet: boolean) {
    const key = `${text}/${f}/${this.dpr}/${document.fonts?.status ?? ""}`; let q = this.written.get(key);
    if (!q) {
      if (this.written.size > 160) this.written.clear(); this.written.set(key, (q = document.createElement("canvas"))); const c = q.getContext("2d")!, set = () => { c.font = `400 ${f}px ${SHOW}`; c.letterSpacing = `${f * 0.045}px`; c.textAlign = "center"; c.textBaseline = "middle"; };
      set(); const w = Math.ceil(c.measureText(text).width) + 40, h = Math.ceil(f * 1.6) + 30; q.width = Math.round(w * this.dpr); q.height = Math.round(h * this.dpr); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); set();
      c.fillStyle = wet ? "rgba(214,238,240,.92)" : "rgba(255,248,234,.9)"; c.shadowColor = "rgba(20,10,26,.85)"; c.shadowBlur = 9 * this.dpr; c.fillText(text, w / 2, h / 2); c.shadowBlur = 3 * this.dpr; c.fillText(text, w / 2, h / 2);
    }
    const w = q.width / this.dpr, h = q.height / this.dpr; this.c.drawImage(q, Math.round((x - w / 2) * this.dpr) / this.dpr, Math.round((y - h / 2) * this.dpr) / this.dpr, w, h);
  }

  private plate(x: number, y: number, owner: number, text: string, f: number, strong = true) {
    const c = this.c; c.font = `650 ${f}px ${TEXT}`; c.textAlign = "left"; c.textBaseline = "middle";
    const tw = c.measureText(text).width, sh = f * 1.05, w = sh + tw + 17, h = f + 10;
    c.fillStyle = `${SHADE}${strong ? ".74" : ".6"})`; c.beginPath(); c.roundRect(x - w / 2, y - h / 2, w, h, h / 2); c.fill();
    drawShield(c, owner, x - w / 2 + 6, y - sh / 2, sh * 0.84, sh, 0.8); c.fillStyle = CREAM; c.fillText(text, x - w / 2 + sh * 0.84 + 11, y + 0.5);
  }
  private over(type?: string) { return type ? this.tall(type) + 0.35 : 1.6; }
  /** Whether a plate this wide would stand clear of the panels. */
  private clear(x: number, y: number, half: number) { const [L, T, R, B] = this.room; return x - half > L - 14 && x + half < R + 14 && y > T && y < B; }
  private bands: Company[] = []; private asOf = ""; private eyes = -1;
  private banners(w: World, z: number, at: Project, see: (u: Unit) => boolean, on: (x: number, y: number) => boolean, folk: number) {
    // Who marches with whom changes only when the match moves on.
    const key = `${w.tick}/${this.eyes}`; if (key !== this.asOf) { this.asOf = key; this.bands = companies(w, see); }
    for (const g of this.bands) { const [x, y, ok] = at(g.x, g.y, folk * 1.4 + 0.3); if (ok && on(x, y) && this.clear(x, y - 16, 20)) this.plate(x, y - 16, g.owner, z > 20 && g.name ? `${g.units.length}  ${g.name}` : String(g.units.length), 13.5); }
  }
  /** Names of the empires over their towns. Where two would overlap, the lesser one keeps only its arms. */
  private seats(w: World, z: number, at: Project, vis: Uint8Array | null, on: (x: number, y: number) => boolean, focus: number) {
    if (z > 30) return;
    const c = this.c, taken: number[][] = [], order = w.players.filter((p) => p.alive).sort((a, b) => Number(b.id === focus) - Number(a.id === focus) || b.vitals.power + b.vitals.wealth - a.vitals.power - a.vitals.wealth);
    for (const p of order) {
      const s = seat(w, p.id); if (!s || (vis && !vis[Math.floor(s.y) * SIZE + Math.floor(s.x)])) continue;
      const [x, y0, ok] = at(s.x, s.y, this.over(s.type)), y = y0 - 14; if (!ok || !on(x, y) || !this.clear(x, y, 20)) continue;
      const f = p.id === focus ? 16 : z < 8 ? 13 : 14.5; c.font = `650 ${f}px ${TEXT}`;
      const half = (c.measureText(p.name).width + f * 1.05 + 17) / 2 + 3, box = [x - half, y - f / 2 - 7, x + half, y + f / 2 + 7];
      if (this.clear(x, y, half) && !taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) { taken.push(box); this.plate(x, y, p.id, p.name, f); } else if (!taken.some((t) => x + 9 > t[0] && x - 9 < t[2] && y + 10 > t[1] && y - 10 < t[3])) drawShield(c, p.id, x - 8, y - 9, 16, 18.5, 1);
    }
  }

  /** The ring the blight will close to next, drawn on the ground before it gets there. */
  private ring(w: World, at: Project, now: number) {
    const n = nextRing(w.blight, w.tick), c = this.c; if (!n) return;
    const steps = Math.max(60, Math.min(220, Math.round(n.r * 3))), line = () => {
      c.beginPath(); let pen = false;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2, X = n.x + Math.cos(a) * n.r, Y = n.y + Math.sin(a) * n.r, [x, y, ok] = at(X, Y, 0.25);
        if (!ok || x < -4000 || x > 8000 || y < -4000 || y > 8000) { pen = false; continue; }
        if (pen) c.lineTo(x, y); else c.moveTo(x, y); pen = true;
      }
      c.stroke();
    };
    c.save(); c.lineCap = "round"; c.strokeStyle = `${SHADE}.55)`; c.lineWidth = 5; line();
    c.strokeStyle = CREAM; c.lineWidth = 2.4; c.setLineDash([12, 10]); c.lineDashOffset = -now * 9; line(); c.restore();
  }

  /** Words over the speaker's seat, and a bird that carries them to the one they are meant for. */
  private voices(w: World, z: number, s: Scene, at: Project, on: (x: number, y: number) => boolean, now: number) {
    const c = this.c, said: GameEvent[] = [], [L, T, R, B] = this.room;
    for (let i = w.events.length - 1; i >= 0 && w.tick - w.events[i].tick < 13 * TPS; i--) { const e = w.events[i]; if (VOICE.has(e.type) && spoken(e) && (s.eyes < 0 || e.owner === s.eyes || e.other === s.eyes || e.other < 0) && !said.some((o) => o.owner === e.owner)) said.push(e); }
    if ((s.focus ?? -1) >= 0) said.sort((a, b) => Number(b.owner === s.focus || b.other === s.focus) - Number(a.owner === s.focus || a.other === s.focus));
    for (const e of said) if (!this.born.has(e.id)) this.born.set(e.id, now - (w.tick - e.tick) / TPS);
    if (this.born.size > 200) this.born.clear();
    const boxes: number[][] = [];
    for (const e of said) {
      const from = seat(w, e.owner); if (!from) continue;
      const age = (w.tick + s.frac - e.tick) / TPS, fade = Math.min(1, age * 2.5, (13 - age) * 1.2), to = e.other >= 0 && e.type !== "reply" ? seat(w, e.other) : null;
      if (to && age < 7) {
        const k = Math.min(1, age / 6), d = Math.hypot(to.x - from.x, to.y - from.y), pt = (t: number) => at(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, 2 + Math.sin(t * Math.PI) * d * 0.16);
        c.lineCap = "round";
        for (let i = 0; i < 26; i++) { const t = k - i * 0.011; if (t < 0) break; const [x, y, ok] = pt(t); if (!ok || !on(x, y)) continue; c.globalAlpha = (1 - i / 26) * 0.75 * fade; c.fillStyle = TINCTURES[e.owner].light; c.beginPath(); c.arc(x, y, 2.2 - i * 0.05, 0, 7); c.fill(); }
        const [x, y, ok] = pt(k);
        if (ok && on(x, y)) { const [x1] = pt(Math.min(1, k + 0.01)), dir = x1 >= x ? 1 : -1, flap = Math.sin(age * 15) * 6; c.globalAlpha = fade; c.fillStyle = CREAM; c.beginPath(); c.ellipse(x, y, 5.5, 2.4, 0, 0, 7); c.fill(); c.beginPath(); c.moveTo(x - 3 * dir, y); c.quadraticCurveTo(x - 1 * dir, y - flap, x - 6 * dir, y - flap * 1.3); c.lineTo(x + 2.5 * dir, y); c.fill(); }
        c.globalAlpha = 1;
      }
      const [x, y, ok] = at(from.x, from.y, this.over(from.type)); if (!ok || !this.clear(x, y, -30)) continue;
      c.font = `500 14px ${TEXT}`; c.textAlign = "left"; c.textBaseline = "alphabetic";
      const max = Math.min(270, (R - L) * 0.72), lines: string[] = []; let line = "";
      for (const word of spoken(e).split(/\s+/)) { if (line && c.measureText(`${line} ${word}`).width > max) { lines.push(line); line = word; if (lines.length === 3) break; } else line = line ? `${line} ${word}` : word; }
      if (lines.length < 3) lines.push(line); else lines[2] = `${lines[2].replace(/[.,;:!?]?$/, "")}…`;
      const bw = Math.max(...lines.map((l) => c.measureText(l).width)) + 26, bh = lines.length * 19 + 15, bx = Math.max(L + 8, Math.min(R - bw - 8, x - bw / 2)); let by = Math.max(T + 6, y - bh - (z > 30 ? 10 : 34));
      for (const b of boxes) if (bx < b[2] && bx + bw > b[0] && by < b[3] && by + bh > b[1]) by = b[1] - bh - 6;
      if (by < T || by + bh > B || boxes.length >= 3) continue; boxes.push([bx, by, bx + bw, by + bh]);
      c.globalAlpha = Math.max(0, fade); c.fillStyle = `${SHADE}.82)`; c.beginPath(); c.roundRect(bx, by, bw, bh, 12); c.fill(); const tx = Math.max(bx + 16, Math.min(bx + bw - 16, x)); c.beginPath(); c.moveTo(tx - 6, by + bh - 0.5); c.lineTo(tx + 6, by + bh - 0.5); c.lineTo(tx, by + bh + 8); c.fill();
      c.fillStyle = CREAM; lines.forEach((l, i) => c.fillText(l, bx + 13, by + 22 + i * 19)); c.globalAlpha = 1;
    }
  }
}
