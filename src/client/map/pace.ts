/** What the machine is asked to draw. Every step down gives up something less visible than sharpness first. */
export interface Rung {
  /** Share of the screen's own pixels, and the most of them that are drawn for one pixel of the page on a dense screen. */
  scale: number; dots: number;
  /** Samples for each pixel along edges. */
  smooth: 0 | 2 | 4;
  /** Light in the air. */
  air: boolean;
  /** Soft shade where things meet. */
  shade: boolean;
  /** Shadows are redrawn every so many frames. */
  shadows: number;
  /** Side of the shadow picture on the map, and down among people. */
  map: number; foot: number;
  /** Tiles around a walking eye where the sun falls through single leaves. */
  leafy: number;
  /** How near a thing must be before it is drawn with all it has: 1 as intended, less for sooner plain. */
  rich: number;
  /** How thick the grass stands. */
  lush: number;
  /** How many people may be drawn with faces and hands. */
  people: number;
}

export const LADDER: Rung[] = [
  { scale: 1, dots: 2, smooth: 4, air: true, shade: true, shadows: 1, map: 2048, foot: 4096, leafy: 8, rich: 1, lush: 1, people: 160 },
  { scale: 1, dots: 2, smooth: 4, air: false, shade: true, shadows: 2, map: 2048, foot: 4096, leafy: 6, rich: 0.9, lush: 0.75, people: 110 },
  { scale: 1, dots: 1.6, smooth: 2, air: false, shade: true, shadows: 2, map: 2048, foot: 2048, leafy: 0, rich: 0.8, lush: 0.5, people: 70 },
  { scale: 0.86, dots: 1.35, smooth: 2, air: false, shade: false, shadows: 3, map: 1024, foot: 2048, leafy: 0, rich: 0.7, lush: 0.35, people: 45 },
  { scale: 0.8, dots: 1.2, smooth: 0, air: false, shade: false, shadows: 4, map: 1024, foot: 1024, leafy: 0, rich: 0.6, lush: 0.2, people: 28 },
  { scale: 0.7, dots: 1.1, smooth: 0, air: false, shade: false, shadows: 6, map: 1024, foot: 1024, leafy: 0, rich: 0.5, lush: 0.08, people: 16 },
  { scale: 0.55, dots: 1.1, smooth: 0, air: false, shade: false, shadows: 10, map: 1024, foot: 1024, leafy: 0, rich: 0.42, lush: 0, people: 10 },
];
/** The rung that a viewer who asks for the least lag starts on. */
export const LIGHT = 5;

/** Share of the screen's own pixels to draw. A viewer who asked for all of them keeps nearly one for each pixel of the page. */
export const sharpness = (rung: Rung, dpr: number, full = false) => Math.min(1, full ? Math.max(rung.scale, 0.85 / dpr) : rung.scale * Math.min(1, rung.dots / dpr));

/** Whether the browser draws without a graphics card, going by the name it gives. Then every machine is slow. */
export const bare = (card: string) => /swiftshader|llvmpipe|softpipe|software|basic render/i.test(card);
/** The graphics card as its owner knows it, without the maker's codes around it. */
export function cardName(card: string): string {
  const inside = /^ANGLE \((.*)\)$/.exec(card)?.[1], name = inside ? inside.split(", ")[1] ?? inside : card;
  return name.replace(/^ANGLE Metal Renderer: /, "").replace(/\((R|TM|C)\)/gi, "").replace(/\s*(\(0x[0-9a-f]+\)|Direct3D.*|OpenGL.*|\/PCIe.*|vs_\d.*)/gi, "").replace(/\s+/g, " ").trim();
}
/** A first guess from the name of the graphics card, so that nobody has to sit through the way down. */
export function guess(card: string): number {
  if (bare(card)) return LADDER.length - 1;
  if (/mali|adreno|powervr|videocore/i.test(card)) return 3;
  if (/intel/i.test(card)) return /\barc\b/i.test(card) ? 1 : /iris/i.test(card) ? 2 : 3;
  // Graphics built into a processor carry no model number of their own.
  if (/radeon(\(tm\))? (graphics|vega|r[2-7] graphics)|vega \d/i.test(card)) return 2;
  if (/geforce (gt |mx|9\d\dm|8\d\dm|7\d\d)|quadro [kmp]\d/i.test(card)) return 2;
  return 0;
}

/**
 * Finds the rung a machine can hold. The slower the frames, the more rungs it takes at once; it goes back up when a
 * whole way down did not help: then something other than drawing is slow, and a blurred picture would be for nothing.
 */
export class Pace {
  private n = 0; private sum = 0; private clock = 0; private bumps = 0;
  private before = 0; private from = 0; private fell = 0;
  private downAfter = 0; private upAfter = 0; private wait = 8; private rose = -1e9; private since = 0;
  /** Never finer than this rung, for a viewer who asked for the least lag. */
  least = 0;
  /** `at`: where to begin, from memory or a guess. */
  constructor(public at = 0) { this.upAfter = at ? 6 : 0; }
  get rung() { return LADDER[this.at]; }
  /** Whether the machine has held this rung long enough to begin here next time. */
  get settled() { return this.clock - this.since > 12; }

  /** Report one frame. True when the rung has changed. */
  step(dt: number): boolean {
    if (this.at < this.least) { this.n = this.sum = this.before = 0; return this.go(this.least); }
    if (dt <= 0) return false;
    // One long pause is a page loading or a hidden tab; several in a row are the machine.
    if (dt > 0.25) { if (++this.bumps < 3) { this.n = this.sum = 0; return false; } dt = 0.25; } else this.bumps = 0;
    this.clock += dt; this.n++; this.sum += dt;
    // The first frames after a change pay for the change itself.
    if (this.n <= 4) { this.sum = 0; return false; }
    const frames = this.n - 4;
    if (this.sum < 0.6 || frames < 6) return false;
    const ms = (this.sum / frames) * 1000, last = LADDER.length - 1; this.n = this.sum = 0;
    if (this.before && ms < this.before * 0.94) this.before = 0;
    else if (this.before && (this.fell >= 3 || this.at === last)) { this.before = 0; return this.go(this.from, 45); }
    if (ms > 24 && this.at < last && this.clock >= this.downAfter) {
      // Falling back right after a climb means this rung is the right one: wait longer before trying again.
      if (this.clock - this.rose < 8) this.wait = Math.min(240, this.wait * 3);
      if (!this.before) { this.from = this.at; this.fell = 0; this.before = ms; }
      const to = Math.min(last, this.at + (ms > 70 ? 3 : ms > 40 ? 2 : 1)); this.fell += to - this.at; this.upAfter = this.clock + this.wait; return this.go(to);
    }
    if (ms < 18 && this.at > this.least && this.clock >= this.upAfter) { this.rose = this.clock; this.upAfter = this.clock + this.wait; return this.go(this.at - 1); }
    return false;
  }
  private go(to: number, rest = 0) { const moved = to !== this.at; this.at = to; this.since = this.clock; if (rest) this.downAfter = this.clock + rest; return moved; }
}
