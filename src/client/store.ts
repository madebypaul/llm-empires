import { observe, render } from "../agents/observe.ts";
import { TPS } from "../engine/rules.ts";
import { Sim, cloneWorld, createWorld, hashWorld } from "../engine/sim.ts";
import type { Command, DecisionRecord, GameEvent, World } from "../engine/types.ts";
import type { AskBody, MatchConfig, Wire } from "../host/protocol.ts";

/** Where a match comes from: this tab, or the arena server. */
export interface Feed {
  open(on: (w: Wire) => void, state: (s: "open" | "lost" | "missing") => void): () => void;
  send(commands: Command[]): void;
  ask(body: AskBody, onText: (t: string) => void): Promise<"player" | "analyst" | "record">;
  /** Only a match running in this tab can be sped up. */
  setRate?(r: number): void;
}

const KEY_EVERY = 50;

/**
 * Rebuilds a match from its decisions, tick for tick, with the same engine the arena runs.
 * `head` follows the match itself. `view` is wherever the spectator is looking, now or earlier.
 */
export class MatchStore {
  config: MatchConfig | null = null;
  log: DecisionRecord[] = [];
  byId = new Map<number, DecisionRecord>();
  head!: Sim;
  view!: Sim;
  seat = -1;
  /** Viewing time in ticks, with a fraction for smooth motion. */
  t = 0;
  target = 0;
  over = false;
  live = true;
  playing = true;
  rate = 1;
  thinking: number[] = [];
  link: "connecting" | "open" | "lost" | "missing" = "connecting";
  desync = false;
  version = 0;
  /** What came of the viewer's own latest orders. */
  replies: string[] = [];

  private keys = new Map<number, World>();
  private headAt = 0;
  private viewAt = 0;
  private hashes = new Map<number, number>();
  private listeners = new Set<() => void>();
  private close: (() => void) | null = null;

  constructor(readonly feed: Feed) {}

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  snapshot = () => this.version;
  bump() { this.version++; for (const l of this.listeners) l(); }

  start() {
    this.close = this.feed.open((w) => this.hear(w), (s) => { this.link = s; this.bump(); });
    return () => { this.close?.(); this.close = null; };
  }

  get ready() { return !!this.config && this.head.w.tick >= Math.min(this.target, 1) && this.behind < 150; }
  get behind() { return this.target - (this.config ? this.head.w.tick : 0); }
  get world() { return this.view.w; }
  /** True while the viewer holds a seat in a match that is still being fought. */
  get playingSeat() { return this.seat >= 0 && !this.over && !!this.config && this.head.w.players[this.seat].alive; }

  /** Someone still playing hears only of what touches them, what they can see, and what the whole field would hear. */
  mayKnow(e: GameEvent) {
    if (!this.playingSeat || e.owner === this.seat) return true;
    if (["ambush_set", "chains_laid", "plan_set", "plan_fired", "spotted"].includes(e.type)) return false;
    return e.other === this.seat || ["begin", "say", "fallen", "victory"].includes(e.type) || !!(e.data.sides as number[] | undefined)?.includes(this.seat);
  }

  private hear(w: Wire) {
    if (w.t === "hello") {
      if (!this.config) {
        this.config = w.config;
        const world = createWorld(w.config.setup);
        this.head = new Sim(world);
        this.view = new Sim(cloneWorld(world));
        this.keys.set(0, cloneWorld(world));
        if (w.over) { this.live = false; this.t = 0; } else this.t = w.tick;
      }
      this.seat = w.seat;
      for (const d of w.log) this.learn(d);
      this.target = Math.max(this.target, w.tick);
      this.over = w.over;
      this.link = "open";
      this.bump();
    } else if (w.t === "decision") {
      this.learn(w.d);
    } else {
      this.target = w.tick;
      this.thinking = w.thinking;
      this.over = w.over;
      if (w.hash !== undefined) this.hashes.set(w.tick, w.hash);
    }
  }

  private learn(d: DecisionRecord) {
    if (this.byId.has(d.id)) return;
    this.byId.set(d.id, d);
    this.log.push(d);
  }

  /** Decisions are appended in order, so a cursor into the log is enough to find the next one. */
  private step(sim: Sim, at: number): number {
    while (at < this.log.length && this.log[at].tick <= sim.w.tick) {
      const said = sim.apply(this.log[at]);
      if (sim === this.head && this.log[at].player === this.seat) this.replies = said;
      at++;
    }
    sim.tick();
    return at;
  }

  /** Advance by real time. Called once per animation frame. */
  frame(dt: number) {
    if (!this.config) return;
    const until = performance.now() + 12;
    const h = this.head.w;
    while (h.tick < this.target && performance.now() < until) {
      this.headAt = this.step(this.head, this.headAt);
      if (h.tick % KEY_EVERY === 0) this.keys.set(h.tick, cloneWorld(h));
      const want = this.hashes.get(h.tick);
      if (want !== undefined) { this.hashes.delete(h.tick); if (want !== hashWorld(h)) this.desync = true; }
      if (h.over) break;
    }
    if (this.playing) {
      if (this.live) {
        const gap = this.target - 1.2 - this.t;
        if (Math.abs(gap) > 30) this.t = Math.max(0, this.target - 1.2);
        else this.t += dt * TPS * this.rate * Math.max(0.4, Math.min(3, 1 + gap * 0.3));
      } else this.t += dt * TPS * this.rate;
    }
    this.t = Math.max(0, Math.min(this.t, h.tick));
    if (!this.live && !this.over && this.target - this.t < 2) this.live = true;
    const before = this.view.w.tick;
    this.place(Math.floor(this.t));
    if (this.view.w.tick !== before) this.bump();
  }

  private place(tick: number) {
    const v = this.view.w;
    if (tick < v.tick || tick - v.tick > KEY_EVERY) this.view = this.simAt(tick);
    else while (this.view.w.tick < tick && !this.view.w.over) this.viewAt = this.step(this.view, this.viewAt);
  }

  private simAt(tick: number): Sim {
    let k = Math.floor(tick / KEY_EVERY) * KEY_EVERY;
    while (k > 0 && !this.keys.has(k)) k -= KEY_EVERY;
    const sim = new Sim(cloneWorld(this.keys.get(k)!));
    let at = this.cursor(k);
    while (sim.w.tick < tick && !sim.w.over) at = this.step(sim, at);
    this.viewAt = at;
    return sim;
  }

  /** First decision not yet applied to a world that has reached `tick`. */
  private cursor(tick: number) {
    let lo = 0, hi = this.log.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.log[m].tick < tick) lo = m + 1; else hi = m; }
    return lo;
  }

  seek(tick: number) {
    this.live = false;
    this.t = Math.max(0, Math.min(tick, this.head.w.tick));
    this.place(Math.floor(this.t));
    this.bump();
  }

  goLive() { this.live = true; this.playing = true; this.t = Math.max(0, this.target - 1.2); this.bump(); }
  toggle() {
    if (!this.playing && this.over && this.t >= this.head.w.tick - 1) this.t = 0;
    this.playing = !this.playing;
    if (!this.playing) this.live = false;
    this.bump();
  }
  setRate(r: number) { this.rate = r; if (this.live) this.feed.setRate?.(r); this.bump(); }

  /** The very report a player was reading, rebuilt from the record. */
  report(d: DecisionRecord): string {
    const keep = this.viewAt;
    const sim = this.simAt(d.seen);
    // Its own earlier orders at this tick are in; this decision and later ones are not.
    this.viewAt = keep;
    const before = [...this.log].reverse().find((r) => r.player === d.player && r.id < d.id);
    return render(observe(sim, d.player, before?.seen ?? 0));
  }
}
