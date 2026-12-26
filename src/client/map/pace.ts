/** What the machine is asked to draw. Every step down gives up something less visible than sharpness first. */
export interface Rung {
  /** Share of the screen's own pixels. */
  scale: number;
  /** Light in the air. */
  air: boolean;
  /** Soft shade where things meet. */
  shade: boolean;
  /** Shadows are redrawn every so many frames. */
  shadows: number;
  /** Crisper shadows when the eye is down among people. */
  crisp: boolean;
  /** How thick the grass stands. */
  lush: number;
  /** How many people may be drawn with faces and hands. */
  people: number;
}

export const LADDER: Rung[] = [
  { scale: 1, air: true, shade: true, shadows: 1, crisp: true, lush: 1, people: 200 },
  { scale: 1, air: false, shade: true, shadows: 1, crisp: true, lush: 0.8, people: 150 },
  { scale: 1, air: false, shade: true, shadows: 2, crisp: false, lush: 0.55, people: 100 },
  { scale: 0.86, air: false, shade: true, shadows: 2, crisp: false, lush: 0.4, people: 70 },
  { scale: 0.86, air: false, shade: false, shadows: 3, crisp: false, lush: 0.3, people: 45 },
  { scale: 0.74, air: false, shade: false, shadows: 4, crisp: false, lush: 0.2, people: 28 },
  { scale: 0.6, air: false, shade: false, shadows: 6, crisp: false, lush: 0.1, people: 18 },
];

/** Never fewer than this many drawn pixels for each pixel of the page: below it the picture turns to mush. */
const LEAST = 0.72;
export const sharpness = (rung: Rung, dpr: number, full = false) => Math.min(1, Math.max(rung.scale, (full ? 0.85 : LEAST) / Math.max(0.5, dpr)));

/**
 * Finds the rung a machine can hold. It steps down when frames come late, and takes the step back when it
 * did not help: then something other than the graphics card is slow, and a blurred picture would be for nothing.
 */
export class Pace {
  at = 0;
  private n = 0; private sum = 0; private clock = 0; private bumps = 0;
  private before = 0; private from = 0; private futile = 0;
  private downAfter = 0; private upAfter = 0; private wait = 5; private rose = -1e9;
  get rung() { return LADDER[this.at]; }

  /** Report one frame. True when the rung has changed. */
  step(dt: number): boolean {
    if (dt <= 0) return false;
    // One long pause is a page loading or a hidden tab; several in a row are the machine.
    if (dt > 0.25) { if (++this.bumps < 4) { this.n = this.sum = 0; return false; } dt = 0.25; } else this.bumps = 0;
    this.clock += dt; this.n++; this.sum += dt;
    // The first frames after a change pay for the change itself.
    if (this.n <= 6) { this.sum = 0; return false; }
    const frames = this.n - 6;
    if (this.sum < 0.8 || frames < 8) return false;
    const ms = (this.sum / frames) * 1000; this.n = this.sum = 0;
    if (this.before) {
      const helped = ms < this.before * 0.94; this.before = 0;
      if (helped) this.futile = 0;
      else if (++this.futile >= 2) { this.futile = 0; this.at = this.from; this.downAfter = this.clock + 45; return true; }
    }
    if (ms > 24 && this.at < LADDER.length - 1 && this.clock >= this.downAfter) {
      // Falling back right after a climb means this rung is the right one: wait longer before trying again.
      if (this.clock - this.rose < 8) this.wait = Math.min(240, this.wait * 3);
      if (!this.futile) this.from = this.at;
      this.before = ms; this.at++; this.upAfter = this.clock + this.wait; return true;
    }
    if (ms < 18 && this.at > 0 && this.clock >= this.upAfter) { this.at--; this.rose = this.clock; this.upAfter = this.clock + this.wait; return true; }
    return false;
  }
}
