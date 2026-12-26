import { Bot, type BotMemory } from "../agents/bots.ts";
import { ALERT_GAP_MS, DECISION_TIMEOUT_MS, GAP_MS, SeatError, maxDecisions, modelById, type ModelEntry } from "../agents/catalog.ts";
import type { Driver } from "../agents/drivers.ts";
import { observe, render } from "../agents/observe.ts";
import { parseReply, type ParsedReply } from "../agents/parse.ts";
import { playerSystem, playerTurn } from "../agents/prompt.ts";
import { clean } from "../engine/diplomacy.ts";
import { TPS, ticks } from "../engine/rules.ts";
import { Sim, createWorld, hashWorld } from "../engine/sim.ts";
import { packWorld, unpackWorld } from "../engine/snapshot.ts";
import type { Command, DecisionRecord, GameEvent } from "../engine/types.ts";
import { COUNSEL_MAX, type HostSnapshot, type Jump, type MatchConfig, type Moment, type Wire } from "./protocol.ts";

type Draft = Omit<DecisionRecord, "id" | "player" | "tick">;

export interface HostHooks {
  send: (w: Wire) => void;
  /** How to call the model in a seat. Absent in a browser-only match. */
  driver?: (model: string) => Driver;
  /** Keep the report a player was reading, for later questions. */
  saw?: (decision: number, text: string) => void;
  /** Keep a world to restart from, with the events raised since the one before. */
  snap?: (s: HostSnapshot, fresh: GameEvent[]) => void;
}

const BOT_EVERY = 6 * TPS;
/** Five minutes between saved worlds. */
export const SNAP_EVERY = ticks(300);
/** How old a world may be that a newcomer starts from. */
const FRESH = ticks(40);
/** Being struck wakes a seat at most this often, or a long battle would eat all its decisions. */
const ALARM_EVERY = ticks(30);
/** Decisions a seat may be ahead of its even share before alerts stop waking it. */
const AHEAD = 12;
/** An empire whose own AI has sent nothing for this long is minded by a steward until it is back. */
export const STEWARD_AFTER = ticks(150);
/** What a steward may do on its own: keep people fed, housed, safe and busy. War and words wait for the ruler. */
const TOWN = new Set<Command["do"]>(["gather", "build", "repair", "train", "research", "retreat", "move", "guard"]);
/** A battle takes in new AIs during this first share of its time. */
const YOUNG = 0.15;

/**
 * Runs one match: owns the authoritative world, lets bots and models act on it, and writes every
 * decision to a log. It knows nothing about where it runs; a Durable Object or a browser tab
 * calls advanceTo() with the tick the wall clock has reached. Nothing here waits for a viewer or
 * for a person holding a seat.
 */
export class MatchHost {
  readonly config: MatchConfig;
  sim: Sim;
  readonly log: DecisionRecord[] = [];
  /** The latest saved world. */
  latest: HostSnapshot | null = null;
  /** A later one, taken for people who have just arrived. */
  private fresh: Moment | null = null;
  private hooks: HostHooks;
  private bots: (Bot | null)[];
  private last: { tick: number; results: string[]; intent: string; notes: string; calls: number }[];
  private thinking = new Set<number>();
  private stopper = new AbortController();
  private running = false;
  /** Per seat: how urgently it should look again, and how to cut its rest short. */
  private calls: { urgent: 0 | 1 | 2; wake: (() => void) | null; alarm: number }[];
  private heard = 0;
  /** Seats played by somebody's own AI: when it last gave orders, and the report it last read. */
  private guests = new Map<number, { acted: number; seen: number; report: string }>();
  /** Guest seats that a model of the arena's own plays for the visitor who sent it. */
  readonly hired = new Map<number, string>();

  constructor(config: MatchConfig, hooks: HostHooks) {
    this.config = config;
    this.hooks = hooks;
    this.sim = new Sim(createWorld(config.setup));
    this.bots = config.seats.map((s) => (s.kind === "bot" ? new Bot(s.persona) : null));
    this.last = config.seats.map(() => ({ tick: 0, results: [], intent: "", notes: "", calls: 0 }));
    this.calls = config.seats.map(() => ({ urgent: 0, wake: null, alarm: -9999 }));
  }

  get tick() { return this.sim.w.tick; }
  get over() { return this.sim.w.over !== null; }

  /** Rebuild from a saved log, for example after the server restarted mid-match. */
  restore(log: DecisionRecord[], tick: number, from?: { snapshot: HostSnapshot; events: GameEvent[] } | null) {
    let i = 0;
    if (from) {
      this.sim = new Sim(unpackWorld(from.snapshot, from.events));
      this.latest = from.snapshot;
      this.bots = this.config.seats.map((s, p) => (s.kind === "bot" ? new Bot(s.persona, from.snapshot.minds[p] ?? undefined) : null));
      while (i < log.length && i < from.snapshot.applied) this.recall(log[i++]);
    }
    while (this.tick < tick && !this.over) {
      while (i < log.length && log[i].tick <= this.tick) this.replay(log[i++]);
      this.sim.tick();
    }
    while (i < log.length) this.replay(log[i++]);
    this.heard = this.sim.w.events.length;
    for (const p of this.sim.w.players) if (p.guest) this.guests.set(p.id, { acted: this.tick, seen: this.tick, report: "" });
  }

  private recall(d: DecisionRecord) {
    this.log.push(d);
    // A newcomer starts afresh: what the house did before does not count against its moves.
    if (d.by === "herald") this.last[d.player] = { tick: d.seen, results: [], intent: "", notes: "", calls: 0 };
    if (d.by) return;
    const l = this.last[d.player];
    l.tick = d.seen;
    l.intent = d.intent;
    l.calls++;
    if (d.notes) l.notes = d.notes;
  }

  private replay(d: DecisionRecord) {
    this.recall(d);
    const said = this.sim.apply(d);
    if (!d.by) this.last[d.player].results = said;
  }

  /** `mine` lists the model seats the listener commands, `have` how many decisions it already holds. */
  hello(seat: number, mine: number[] = [], have = 0): Wire {
    // Nobody should wait while minutes are played through again: a newcomer gets a world from just now.
    if (!have && this.tick - Math.max(this.latest?.tick ?? 0, this.fresh?.tick ?? 0) > FRESH) this.fresh = this.snapshot();
    const near = (this.fresh?.tick ?? 0) > (this.latest?.tick ?? 0) ? this.fresh : this.latest;
    return {
      t: "hello", config: this.config, log: have ? this.log.slice(have) : this.log, tick: this.tick, over: this.over, seat, mine,
      ...(near && !have ? { from: this.jump(near) } : {}),
    };
  }

  /** A saved world as a spectator receives it. `known` is how many events they have. */
  jump({ tick, events, applied, world }: Moment, known = 0): Jump {
    return { snapshot: { tick, events, applied, world }, events: this.sim.w.events.slice(known, events) };
  }

  snapshot(): HostSnapshot {
    return { ...packWorld(this.sim.w), applied: this.log.length, minds: this.bots.map((b) => (b ? (JSON.parse(JSON.stringify(b.memory)) as BotMemory) : null)) };
  }

  /** Bring the world up to a tick. Work per call is capped so a late call cannot stall the host. */
  advanceTo(tick: number, cap = 400) {
    const w = this.sim.w, until = performance.now() + (cap === Infinity ? Infinity : 2000);
    let n = 0;
    while (w.tick < tick && !w.over && n < cap && (n % 50 || performance.now() < until)) {
      n++;
      this.bots.forEach((bot, p) => {
        if (bot && w.players[p].alive && w.tick % BOT_EVERY === Math.floor((p * BOT_EVERY) / this.bots.length)) this.runBot(bot, p);
      });
      this.sim.tick();
      if (w.tick % SNAP_EVERY === 0 && !w.over) {
        const s = this.snapshot();
        this.hooks.snap?.(s, w.events.slice(this.latest?.events ?? 0));
        this.latest = s;
      }
    }
    if (n) {
      this.listen();
      this.hooks.send({
        t: "clock", tick: w.tick, thinking: [...this.thinking], over: this.over,
        ...(w.tick % 50 < n ? { hash: hashWorld(w) } : {}),
      });
    }
    if (w.over) this.stop();
  }

  private runBot(bot: Bot, p: number) {
    const l = this.last[p], guest = this.guests.get(p);
    if (guest && this.tick - guest.acted < STEWARD_AFTER) return;
    const d = bot.decide(observe(this.sim, p, l.tick, l.results));
    if (guest) {
      const { x, y } = this.sim.w.starts[p];
      const commands = d.commands.filter((c) => TOWN.has(c.do) || (c.do === "attack" && Math.abs(c.x - x) + Math.abs(c.y - y) < 32));
      if (commands.length) this.submit(p, { by: "steward", seen: this.tick, latencyMs: 0, intent: d.intent, expect: d.expect, plan: d.plan, thoughts: d.thoughts, commands });
      return;
    }
    // A bot thinks every six seconds; only moments when it did or changed something go on record.
    if (!d.commands.length && d.intent === l.intent) { l.tick = this.tick; l.results = []; return; }
    this.submit(p, { seen: this.tick, latencyMs: 0, intent: d.intent, expect: d.expect, plan: d.plan, thoughts: d.thoughts, commands: d.commands });
  }

  submit(p: number, d: Draft): DecisionRecord {
    const rec: DecisionRecord = { id: this.log.length + 1, player: p, tick: this.tick, ...d };
    this.log.push(rec);
    const said = this.sim.apply(rec);
    if (!rec.by) {
      const l = this.last[p];
      l.results = said;
      l.tick = d.seen;
      l.intent = d.intent;
      l.calls++;
    }
    this.hooks.send({ t: "decision", d: rec });
    return rec;
  }

  // ---- somebody's own AI

  /** Seats a new AI can still take over. */
  vacant(): number[] {
    if (!this.config.open || this.over || this.tick > this.config.setup.timeLimit * TPS * YOUNG) return [];
    return this.config.seats.flatMap((s, p) => (s.kind === "bot" && !this.guests.has(p) && this.sim.w.players[p].alive ? [p] : []));
  }

  enter(p: number, name: string, ai: string) {
    this.guests.set(p, { acted: this.tick, seen: this.tick, report: "" });
    this.submit(p, { by: "herald", seen: this.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands: [{ do: "enter", name, ai }] });
    this.last[p] = { tick: this.tick, results: [], intent: "", notes: "", calls: 0 };
  }

  /** Let one of the arena's own models take the seat over, for a visitor who brings none. */
  hire(p: number, name: string, model: string) {
    this.enter(p, name, modelById(model)?.label ?? model);
    this.hired.set(p, model);
    if (this.running) void this.play(p, model, "low");
  }

  /** What a guest's AI reads. With `wait` it is held back until something happens or the time is up. */
  async look(p: number, wait = 0): Promise<string> {
    const c = this.calls[p], g = this.guests.get(p), alive = () => !this.over && this.sim.w.players[p].alive;
    if (!g) return "";
    if (wait > 0 && !c.urgent && alive()) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((r) => { c.wake = r; timer = setTimeout(r, wait); });
      clearTimeout(timer);
      c.wake = null;
    }
    c.urgent = 0;
    const l = this.last[p];
    g.seen = this.tick;
    g.report = render(observe(this.sim, p, l.tick, l.results));
    const minded = this.log.findLast((d) => d.player === p)?.by === "steward";
    return minded ? `${g.report}\n\nYou sent no orders for a while, so a steward is minding your town. Your next orders take over again.` : g.report;
  }

  /** Orders from a guest's AI. Returns what came of each. */
  orders(p: number, a: ParsedReply, latencyMs: number): string[] {
    const g = this.guests.get(p);
    if (!g || this.over || !this.sim.w.players[p].alive) return [];
    if (this.last[p].calls > 4000) return ["You have given more orders than one battle allows."];
    g.acted = this.tick;
    const rec = this.submit(p, { seen: g.seen, latencyMs, intent: clean(a.intent, 160), expect: clean(a.expect, 240), plan: clean(a.plan, 280), thoughts: clean(a.reasoning, 1400), commands: this.answered(p, a, g.seen) });
    if (g.report) this.hooks.saw?.(rec.id, g.report);
    this.last[p].results.push(...a.rejected);
    return this.last[p].results;
  }

  human(p: number, commands: Command[]) {
    if (this.over || !this.sim.w.players[p]?.alive || this.last[p].calls > 12_000) return;
    this.submit(p, { seen: this.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands });
  }

  /** Words from the person who seated a model or brought an AI of their own. They go on record, and the seat looks up at once. */
  counsel(p: number, said: string): boolean {
    const text = said.replace(/\s+/g, " ").trim().slice(0, COUNSEL_MAX);
    if (!text || this.over || (this.config.seats[p]?.kind !== "model" && !this.guests.has(p)) || !this.sim.w.players[p].alive) return false;
    this.submit(p, { by: "commander", seen: this.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands: [{ do: "counsel", text }] });
    this.alert(p, 2);
    return true;
  }

  /** An answer to the commander counts only while a question it could have read is waiting. */
  private answered(p: number, a: ParsedReply, seen: number): Command[] {
    return a.reply && this.sim.w.players[p].counsel.some((c) => !c.done && c.tick <= seen) ? [{ do: "reply", text: a.reply }, ...a.commands] : a.commands;
  }

  // ---- attention

  private alert(p: number, urgent: 1 | 2) {
    const c = this.calls[p];
    if (urgent > c.urgent) c.urgent = urgent;
    c.wake?.();
  }

  private thinks(p: number) { return this.config.seats[p].kind === "model" || this.guests.has(p); }

  /** Wake the seats that something has just happened to. */
  private listen() {
    const w = this.sim.w;
    for (let i = this.heard; i < w.events.length; i++) {
      const e = w.events[i];
      const to = e.type === "plan_fired" ? e.owner : ["say", "offer", "declined", "pact", "pact_broken", "trade", "tribute", "caught"].includes(e.type) || (e.type === "theft" && !e.data.home) ? e.other : -1;
      if (to >= 0 && this.thinks(to)) this.alert(to, 1);
    }
    this.heard = w.events.length;
    this.calls.forEach((c, p) => {
      if (!this.thinks(p) || w.players[p].hurt < w.tick - 10 || w.tick - c.alarm < ALARM_EVERY) return;
      c.alarm = w.tick;
      this.alert(p, 1);
    });
  }

  /** Rest between two looks at the world, cut short when something needs an answer. */
  private async rest(p: number, entry: ModelEntry, spent: number, atLeast: number) {
    const c = this.calls[p], gap = entry.gapMs ?? GAP_MS, minutes = this.config.setup.timeLimit / 60;
    // Alerts spend decisions early; the seat makes up for it in quiet times, so it never runs dry.
    const ahead = this.last[p].calls - (this.tick / TPS) * (1000 / gap), allowed = Math.min(AHEAD, (minutes - this.tick / TPS / 60) * (60_000 / gap) * 0.25);
    const slow = gap * (ahead > 0 ? 1 + Math.min(1, ahead / AHEAD) : 1), t0 = Date.now() - spent;
    for (;;) {
      const due = entry.free ? gap : c.urgent === 2 ? 0 : c.urgent === 1 && ahead < allowed ? Math.min(ALERT_GAP_MS, slow) : slow;
      const wait = Math.max(due - (Date.now() - t0), atLeast - (Date.now() - t0 - spent), 0);
      if (wait <= 0 || this.over || this.stopper.signal.aborted) break;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((r) => { c.wake = r; timer = setTimeout(r, wait); });
      clearTimeout(timer);
      c.wake = null;
    }
    c.urgent = 0;
  }

  /** Start the think loops of every model seat. Safe to call again after a restore. */
  start() {
    if (this.running || this.over) return;
    this.running = true;
    this.config.seats.forEach((s, p) => { if (s.kind === "model") void this.play(p, s.model, s.effort); });
    this.hired.forEach((model, p) => void this.play(p, model, "low"));
  }

  stop() { this.stopper.abort(); this.calls.forEach((c) => c.wake?.()); }

  private async play(p: number, model: string, effort: "low" | "medium" | "high") {
    const l = this.last[p], w = this.sim.w;
    const entry = modelById(model);
    const system = playerSystem(w.players[p].name);
    let driver: Driver;
    let failures = 0;
    try {
      if (!entry || !this.hooks.driver) throw new SeatError("This model is not available here");
      driver = this.hooks.driver(model);
    } catch (e) {
      this.submit(p, { seen: this.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands: [], error: e instanceof SeatError ? e.message : "The seat could not be started" });
      return;
    }
    const ceiling = maxDecisions(this.config.setup.timeLimit / 60, entry);
    // A battle may stand open for minutes before it begins. Nobody should spend moves on that.
    while (entry.free && this.tick === 0 && !this.stopper.signal.aborted) await new Promise((r) => setTimeout(r, 250));
    while (!this.over && w.players[p].alive && l.calls < ceiling && !this.stopper.signal.aborted) {
      const seen = this.tick, t0 = Date.now();
      const text = render(observe(this.sim, p, l.tick, l.results));
      this.calls[p].urgent = 0;
      this.thinking.add(p);
      const draft: Draft = { seen, latencyMs: 0, intent: "", expect: "", thoughts: "", commands: [] };
      let final = false;
      let rejected: string[] = [];
      try {
        const r = await driver({
          system, turns: [{ role: "user", content: playerTurn(text, l.notes) }], effort, maxTokens: 12_000,
          signal: AbortSignal.any([this.stopper.signal, AbortSignal.timeout(DECISION_TIMEOUT_MS)]),
        });
        draft.tokensIn = r.tokensIn;
        draft.tokensOut = r.tokensOut;
        const a = parseReply(r.text);
        Object.assign(draft, { intent: a.intent, expect: a.expect, plan: a.plan, thoughts: a.reasoning, commands: a.commands, notes: a.notes });
        draft.commands = this.answered(p, a, seen);
        if (r.thinking) draft.thinking = r.thinking.slice(0, 6000);
        l.notes = a.notes || l.notes;
        rejected = a.rejected;
        failures = 0;
        const g = this.guests.get(p);
        if (g) g.acted = this.tick;
      } catch (e) {
        if (this.stopper.signal.aborted) return;
        failures++;
        draft.error = e instanceof SeatError ? e.message : "The answer could not be read as orders";
        final = e instanceof SeatError && e.final;
        rejected = [`your last answer was lost: ${draft.error}`];
      } finally {
        this.thinking.delete(p);
      }
      if (this.over) return;
      draft.latencyMs = Date.now() - t0;
      const rec = this.submit(p, draft);
      l.results = [...l.results, ...rejected];
      this.hooks.saw?.(rec.id, text);
      if (final) return;
      await this.rest(p, entry!, draft.latencyMs, failures ? Math.min(60_000, 3000 * 2 ** failures) : 250);
    }
  }
}
