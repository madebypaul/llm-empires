import { SIZE } from "../../engine/rules.ts";
import type { World } from "../../engine/types.ts";
import type { Walk } from "../map/renderer.ts";

/** What the walker needs to know of the land: where the ground is, and how high the thing on that spot stands. */
export interface Terrain { floor(x: number, y: number): number; high(x: number, y: number): number }

export const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const near = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const hold = (lo: number, hi: number, v: number) => Math.max(lo, Math.min(hi, v));

/** Height of a person's eyes, in tiles, and the height at which walking turns back into the map. */
export const EYES = 0.3, CEILING = 9;
const LEAST = 0.07, SHOULDER = 0.225, TALL = 0.34, CLOSEST = 0.42, FARTHEST = 5.5;
/** Keys that carry the eye away from where it stands. A and D only turn the head, so they are not among them. */
const MOVES = ["w", "s", "q", "e", "arrowup", "arrowdown", " ", "c"];
/** How fast a held key turns the head, in radians a second. */
const TURN = 1.7;

/**
 * The eye down among the people. It either stays with somebody, circling them while they work and walking
 * along when they walk, or goes wherever the viewer steers it.
 */
export class Stroll {
  on = false;
  /** Whom the eye stays with; 0 when it goes its own way. */
  who = 0;
  /** 0 on the map, 1 all the way down. */
  k = 0;
  /** How far from the person, in tiles. */
  dist = 1.05;
  readonly eye = { x: SIZE / 2, y: SIZE / 2, h: EYES, up: 0, yaw: 0, pitch: 0 };
  private want = { yaw: 0, pitch: -0.1, dist: 1.05 };
  private focus = { x: 0, y: 0, up: 0, set: false };
  private v = { x: 0, y: 0, h: 0 };

  /** Come down beside somebody, on their open side. */
  visit(w: World, id: number, land: Terrain, from: number) {
    const u = w.units.find((o) => o.id === id); if (!u) return false;
    const fresh = !this.on; this.on = true; this.who = id; this.focus.set = !fresh && this.focus.set;
    this.want.dist = hold(0.6, 1.4, fresh ? 0.74 : this.want.dist); this.want.pitch = -0.13; this.want.yaw = this.openSide(u.x, u.y, land, from);
    if (fresh) { this.eye.yaw = this.want.yaw; this.eye.pitch = this.want.pitch; this.dist = this.want.dist; this.k = Math.max(this.k, 0.001); }
    this.v.x = this.v.y = this.v.h = 0;
    return true;
  }
  /** Set the eye down on a spot, looking the way the map looked. */
  land(x: number, y: number, yaw: number, land: Terrain, h = EYES * 1.4) {
    this.on = true; this.who = 0; this.focus.set = false; Object.assign(this.eye, { x, y, h, yaw, pitch: -0.08, up: land.floor(x, y) + h }); this.want.yaw = yaw; this.want.pitch = -0.08; this.v.x = this.v.y = this.v.h = 0; this.k = Math.max(this.k, 0.001);
  }
  leave() { this.on = false; }
  /** Go on alone from here. */
  part() { this.who = 0; this.focus.set = false; }

  look(dx: number, dy: number) { this.want.yaw -= hold(-160, 160, dx) * 0.0032; this.want.pitch = hold(this.who ? -1.25 : -1.45, this.who ? 0.32 : 1.3, this.want.pitch - hold(-160, 160, dy) * 0.0027); }
  /** Wheel or pinch: closer above 1, farther below. Returns false once it has gone too far to stay down here. */
  closer(k: number): boolean {
    if (this.who) { this.want.dist = Math.max(CLOSEST, this.want.dist / k); return this.want.dist < FARTHEST; }
    const push = Math.log(k) * (1.2 + this.eye.h * 1.6); this.v.x -= Math.sin(this.eye.yaw) * push * 3; this.v.y -= Math.cos(this.eye.yaw) * push * 3; if (push < 0) this.v.h -= push * 3.2; else this.v.h -= push * Math.min(1, this.eye.h) * 1.4;
    return this.eye.h < CEILING;
  }

  /** Free ground around somebody, preferring where the viewer already stands. */
  private openSide(x: number, y: number, land: Terrain, from: number) {
    let best = from, score = -1e9;
    for (let i = 0; i < 16; i++) {
      const a = from + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.3927; let s = -Math.abs(near(a, from)) * 0.25, open = true;
      for (let d = 0.35; d <= 1.6; d += 0.25) { const X = x + Math.sin(a) * d, Y = y + Math.cos(a) * d, up = land.high(X, Y) + land.floor(X, Y) - land.floor(x, y); if (up > 0.25) open = false; if (open) s += 0.6; else s -= 0.3; }
      if (s > score) { score = s; best = a; }
    }
    return best;
  }

  /** One frame. `keys` are the keys held down, in lower case. `seen` is where the person was drawn, which can be a step from where the match has them. Returns what the renderer needs, or null while the eye is up on the map. */
  step(dt: number, w: World, frac: number, keys: ReadonlySet<string>, land: Terrain, calm = false, seen?: { x: number; y: number; size?: number } | null): Walk | null {
    this.k = calm ? (this.on ? 1 : 0) : hold(0, 1, this.k + (this.on ? dt / 1.5 : -dt / 1.1));
    if (!this.on && this.k <= 0) return null;
    const e = this.eye, held = (...k: string[]) => k.some((q) => keys.has(q)), moving = this.on && MOVES.some((q) => keys.has(q));
    if (this.on) this.want.yaw += (Number(held("a", "arrowleft")) - Number(held("d", "arrowright"))) * TURN * dt;
    const turn = calm ? 60 : 16; e.yaw = damp(e.yaw, this.want.yaw, turn, dt); e.pitch = damp(e.pitch, this.want.pitch, turn, dt);
    const u = this.who ? w.units.find((o) => o.id === this.who && !o.aboard) : undefined;
    if (this.who && (moving || !u)) this.part();
    if (this.who && u) {
      const x = seen?.x ?? u.px + (u.x - u.px) * frac, y = seen?.y ?? u.py + (u.y - u.py) * frac, big = hold(1, 2, (seen?.size ?? TALL) / TALL), up = land.floor(x, y) + SHOULDER * big, f = this.focus;
      if (!f.set || calm) Object.assign(f, { x, y, up, set: true });
      // Going from one person to the next takes about a second; walking beside one is close to rigid.
      const far = Math.hypot(x - f.x, y - f.y), q = far > 0.6 ? 3.6 : 11; f.x = damp(f.x, x, q, dt); f.y = damp(f.y, y, q, dt); f.up = damp(f.up, up, Math.min(q, 6), dt);
      this.dist = damp(this.dist, this.want.dist * big, 7, dt);
      // A wall or a tree between the two pulls the eye in front of it.
      const flat = Math.cos(e.pitch); let d = this.dist; for (let t = 0.3; t < this.dist; t += 0.08) { const X = f.x + Math.sin(e.yaw) * flat * t, Y = f.y + Math.cos(e.yaw) * flat * t, Z = f.up - Math.sin(e.pitch) * t; if (land.high(X, Y) > 0.3 && land.floor(X, Y) + land.high(X, Y) > Z) { d = Math.max(0.3, t - 0.08); break; } }
      e.x = f.x + Math.sin(e.yaw) * flat * d; e.y = f.y + Math.cos(e.yaw) * flat * d; const floor = land.floor(e.x, e.y); e.up = Math.max(floor + LEAST, f.up - Math.sin(e.pitch) * d); e.h = e.up - floor;
      return this.pose(Math.max(-1.4, Math.min(0.6, Math.atan2(f.up - e.up, Math.max(0.05, Math.hypot(f.x - e.x, f.y - e.y))))), { x: f.x, y: f.y, up: f.up, room: 0.25 * big });
    }
    const speed = (0.95 + e.h * 1.35) * (held("shift") ? 3 : 1), s = Math.sin(e.yaw), c = Math.cos(e.yaw);
    let ahead = this.on ? Number(held("w", "arrowup")) - Number(held("s", "arrowdown")) : 0, side = this.on ? Number(held("e")) - Number(held("q")) : 0; const n = Math.hypot(ahead, side) || 1; ahead /= n; side /= n;
    this.v.x = damp(this.v.x, (-s * ahead + c * side) * speed, 7, dt); this.v.y = damp(this.v.y, (-c * ahead - s * side) * speed, 7, dt); this.v.h = damp(this.v.h, this.on ? (Number(held(" ")) - Number(held("c"))) * (0.6 + e.h) : 0, 7, dt);
    // Walls stop the eye, but it slides along them.
    const free = (x: number, y: number) => land.high(x, y) + land.floor(x, y) < e.up || land.high(e.x, e.y) + land.floor(e.x, e.y) >= e.up;
    const X = hold(-8, SIZE + 8, e.x + this.v.x * dt), Y = hold(-8, SIZE + 8, e.y + this.v.y * dt); if (free(X, e.y)) e.x = X; if (free(e.x, Y)) e.y = Y;
    e.h = hold(LEAST + 0.05, CEILING + 1, e.h + this.v.h * dt); e.up = Math.max(land.floor(e.x, e.y) + LEAST, damp(e.up, land.floor(e.x, e.y) + e.h, 9, dt));
    return this.pose(e.pitch);
  }
  private pose(pitch: number, to: Walk["to"] = null): Walk { const e = this.eye; return { k: this.k, x: e.x, y: e.y, up: e.up, yaw: e.yaw, pitch, to }; }
}
