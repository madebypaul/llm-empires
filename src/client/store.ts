import { observe, render } from "../agents/observe.ts";
import { heard, tell, type Part } from "../engine/chronicle.ts";
import { TPS } from "../engine/rules.ts";
import { Sim, createWorld, hashWorld } from "../engine/sim.ts";
import { packWorld, unpackWorld } from "../engine/snapshot.ts";
import type { Command, DecisionRecord, GameEvent } from "../engine/types.ts";
import type { AskBody, Jump, MatchConfig, Moment, Wire } from "../host/protocol.ts";

/** Where a match comes from: this tab, or the arena server. */
export interface Feed {
  open(on: (w: Wire) => void, state: (s: "open" | "lost" | "missing") => void): () => void;
  send(commands: Command[]): void;
  /** Advice to a model this viewer seated. */
  counsel(player: number, text: string): void;
  ask(body: AskBody, onText: (t: string) => void): Promise<"player" | "analyst" | "record">;
  /** The last saved world at or before a tick, with the events after the first `known`. */
  past(tick: number, known: number): Promise<Jump | null>;
  /** Only a match running in this tab can be sped up. */
  setRate?(r: number): void;
}

// Worlds kept along the way, in ticks: close together lately, far apart long ago.
const KEY_EVERY = 50;
const keep = (age: number, tick: number) => tick % 900 === 0 || (tick % 300 === 0 && age < 9000) || age < 900;
/** Farther than this from the nearest kept world, ask the feed for a closer one before replaying. */
const FAR = 1500;
/** Behind the match by more than this, jump to a saved world instead of catching up tick by tick. */
const LOST = 900;

/**
 * Rebuilds a match from its decisions, tick for tick, with the same engine the arena runs.
 * `head` follows the match itself. `view` is wherever the spectator is looking, now or earlier.
 * A match lasts hours, so both start from saved worlds rather than from the opening.
 */
export class MatchStore {
  config: MatchConfig | null = null;
  log: DecisionRecord[] = [];
  byId = new Map<number, DecisionRecord>();
  head!: Sim;
  view!: Sim;
  seat = -1;
  /** Model seats this viewer commands and may counsel. */
  mine: number[] = [];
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
  /** When a battle that is still gathering begins, by this page's clock; 0 once it is under way. */
  startsAt = 0;
  version = 0;
  /** What came of the viewer's own latest orders. */
  replies: string[] = [];

  private keys = new Map<number, Moment>();
  private headAt = 0;
  private viewAt = 0;
  private hashes = new Map<number, number>();
  private listeners = new Set<() => void>();
  private close: (() => void) | null = null;
  /** Saved worlds already asked for, by the stretch of match they belong to. */
  private asked = new Map<number, "waiting" | "done">();
  private leaping = false;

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
  /** True while the picture is still catching up with the moment the viewer chose. */
  get seeking() { return !!this.config && Math.abs(Math.floor(this.t) - this.view.w.tick) > KEY_EVERY; }
  /** True while the viewer holds a seat in a match that is still being fought. */
  get playingSeat() { return this.seat >= 0 && !this.over && !!this.config && this.head.w.players[this.seat].alive; }

  /** Someone still playing hears only of what touches them, what they can see, and what the whole field would hear. */
  mayKnow(e: GameEvent) { return !this.playingSeat || heard(e, this.seat) !== null; }
  /** An event in the words this viewer may read: a robbed player is not told who did it unless somebody saw. */
  tell(e: GameEvent): Part[] { return (this.playingSeat ? heard(e, this.seat) : null) ?? tell(e); }

  private hear(w: Wire) {
    if (w.t === "hello") {
      for (const d of w.log) this.learn(d);
      if (!this.config) {
        this.config = w.config;
        this.head = new Sim(createWorld(w.config.setup));
        this.save(this.head, 0);
        this.view = this.load(0)!;
        if (w.over) { this.live = false; this.t = 0; } else this.t = w.tick;
      }
      if (w.from) this.leap(w.from);
      this.seat = w.seat;
      this.mine = w.mine;
      this.target = Math.max(this.target, w.tick);
      this.over = w.over;
      this.startsAt = w.waits ? Date.now() + w.waits : 0;
      this.link = "open";
      this.muster();
      this.bump();
    } else if (w.t === "decision") {
      this.learn(w.d);
      this.muster();
    } else if (w.t === "waits") {
      this.startsAt = Date.now() + w.ms;
      this.bump();
    } else {
      if (w.tick > 0) this.startsAt = 0;
      this.target = w.tick;
      this.thinking = w.thinking;
      this.over = w.over;
      if (w.hash !== undefined) this.hashes.set(w.tick, w.hash);
    }
  }

  /** Before the first tick, seats still change hands: show who has entered without starting the clock. */
  private muster() {
    // Orders for the first moments can arrive before the clock does; those wait for their own tick.
    const due = () => this.headAt < this.log.length && this.log[this.headAt].tick === 0;
    if (this.target > 0 || this.head.w.tick > 0 || !due()) return;
    for (; due(); this.headAt++) { this.head.apply(this.log[this.headAt]); this.view.apply(this.log[this.headAt]); }
    this.viewAt = this.headAt;
    this.bump();
  }

  private learn(d: DecisionRecord) {
    if (this.byId.has(d.id)) return;
    this.byId.set(d.id, d);
    this.log.push(d);
  }

  /** Move the head forward to a saved world, unless it is about there already. */
  private leap({ snapshot, events }: Jump) {
    const known = this.head.w.events.slice(0, snapshot.events - events.length);
    if (!this.keys.has(snapshot.tick)) this.keys.set(snapshot.tick, snapshot);
    if (snapshot.tick < this.head.w.tick + 300 || known.length + events.length < snapshot.events) return;
    this.head = new Sim(unpackWorld(snapshot, [...known, ...events]));
    this.headAt = snapshot.applied;
    for (const t of this.hashes.keys()) if (t <= snapshot.tick) this.hashes.delete(t);
    if (this.live && this.playing) this.t = Math.max(this.t, snapshot.tick);
  }

  private save(sim: Sim, at: number) { this.keys.set(sim.w.tick, { ...packWorld(sim.w), applied: at }); }

  /** Decisions are appended in order, so a cursor into the log is enough to find the next one. */
  private step(sim: Sim, at: number): number {
    while (at < this.log.length && this.log[at].tick <= sim.w.tick) {
      const said = sim.apply(this.log[at]);
      if (sim === this.head && this.log[at].player === this.seat) this.replies = said;
      at++;
    }
    sim.tick();
    const t = sim.w.tick;
    if (t % KEY_EVERY === 0 && !this.keys.has(t) && keep(this.head.w.tick - t, t)) this.save(sim, at);
    return at;
  }

  /** Advance by real time. Called once per animation frame. */
  frame(dt: number) {
    if (!this.config) return;
    // Until there is something to look at, smooth frames matter less than getting there.
    const until = performance.now() + (this.ready ? 12 : 90);
    if (this.behind > LOST) this.catchUp();
    while (this.head.w.tick < this.target && performance.now() < until) {
      this.headAt = this.step(this.head, this.headAt);
      const h = this.head.w, want = this.hashes.get(h.tick);
      if (h.tick % 300 === 0) for (const k of this.keys.keys()) if (!keep(h.tick - k, k)) this.keys.delete(k);
      if (want !== undefined) { this.hashes.delete(h.tick); if (want !== hashWorld(h)) this.desync = true; }
      if (h.over) break;
    }
    const h = this.head.w;
    if (this.playing) {
      if (this.live) {
        const gap = this.target - 1.2 - this.t;
        if (Math.abs(gap) > 30) this.t = Math.max(0, this.target - 1.2);
        else this.t += dt * TPS * this.rate * Math.max(0.4, Math.min(3, 1 + gap * 0.3));
      } else if (!this.seeking) this.t += dt * TPS * this.rate;
    }
    this.t = Math.max(0, Math.min(this.t, h.tick));
    if (!this.live && !this.over && this.target - this.t < 2) this.live = true;
    this.place(Math.floor(this.t), 12);
  }

  /** The tab was out of sight or the connection down: take a saved world and go on from there. */
  private catchUp() {
    if (this.leaping) return;
    this.leaping = true;
    const again = () => { setTimeout(() => { this.leaping = false; }, 5000); };
    this.feed.past(this.target, this.head.w.events.length).then((j) => { if (j) this.leap(j); this.bump(); again(); }, again);
  }

  /** Bring the view to a tick, or as near as `ms` allows. The next frames do the rest. */
  private place(tick: number, ms: number) {
    const before = this.view.w, was = before.tick;
    let from = was <= tick ? was : -1;
    const k = this.nearest(tick);
    if (k > from + (from < 0 ? 0 : 20)) from = k;
    if (tick - from > FAR && !this.fetch(tick, from)) return;
    if (from !== was) { const sim = this.load(from); if (sim) { this.view = sim; this.viewAt = this.keys.get(from)!.applied; } }
    const until = performance.now() + ms;
    while (this.view.w.tick < tick && !this.view.w.over && performance.now() < until) this.viewAt = this.step(this.view, this.viewAt);
    if (this.view.w !== before || this.view.w.tick !== was) this.bump();
  }

  private nearest(tick: number) {
    let best = 0;
    for (const k of this.keys.keys()) if (k <= tick && k > best) best = k;
    return best;
  }

  private load(tick: number): Sim | null {
    const k = this.keys.get(tick);
    return k ? new Sim(unpackWorld(k, this.head.w.events)) : null;
  }

  /** True when there is nothing nearer to wait for. */
  private fetch(tick: number, have: number): boolean {
    const part = Math.floor(tick / FAR), known = this.head.w.events.length;
    if (this.asked.has(part)) return this.asked.get(part) === "done";
    this.asked.set(part, "waiting");
    const done = (j: Jump | null) => {
      if (j && j.snapshot.tick > have && j.snapshot.events <= this.head.w.events.length) this.keys.set(j.snapshot.tick, j.snapshot);
      this.asked.set(part, "done");
      this.bump();
    };
    this.feed.past(tick, known).then(done, () => done(null));
    return false;
  }

  seek(tick: number) {
    this.live = false;
    this.t = Math.max(0, Math.min(tick, this.head.w.tick));
    this.place(Math.floor(this.t), 40);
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

  /** The very report a player was reading, rebuilt from the record. Empty while that part of the match is still on its way. */
  report(d: DecisionRecord): string {
    const from = this.nearest(d.seen);
    if (d.seen - from > FAR && !this.fetch(d.seen, from)) return "";
    const sim = this.load(from)!;
    let at = this.keys.get(from)!.applied;
    while (sim.w.tick < d.seen && !sim.w.over) at = this.step(sim, at);
    // Its own earlier orders at this tick are in; this decision and later ones are not.
    const before = this.log.findLast((r) => r.player === d.player && r.id < d.id && !r.by);
    return render(observe(sim, d.player, before?.seen ?? 0));
  }
}
