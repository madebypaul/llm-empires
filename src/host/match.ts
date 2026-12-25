import { Bot } from "../agents/bots.ts";
import { DECISION_TIMEOUT_MS, MAX_DECISIONS, MIN_GAP_MS, SeatError, modelById } from "../agents/catalog.ts";
import type { Driver } from "../agents/drivers.ts";
import { observe, render } from "../agents/observe.ts";
import { parseReply } from "../agents/parse.ts";
import { playerSystem, playerTurn } from "../agents/prompt.ts";
import { TPS } from "../engine/rules.ts";
import { Sim, createWorld, hashWorld } from "../engine/sim.ts";
import type { Command, DecisionRecord } from "../engine/types.ts";
import type { MatchConfig, Wire } from "./protocol.ts";

type Draft = Omit<DecisionRecord, "id" | "player" | "tick">;

export interface HostHooks {
  send: (w: Wire) => void;
  /** How to call the model in a seat. Absent in a browser-only match. */
  driver?: (model: string) => Driver;
  /** Keep the report a player was reading, for later questions. */
  saw?: (decision: number, text: string) => void;
}

const BOT_EVERY = 4 * TPS;

/**
 * Runs one match: owns the authoritative world, lets bots and models act on it, and writes every
 * decision to a log. It knows nothing about where it runs; a Durable Object or a browser tab
 * calls advanceTo() with the tick the wall clock has reached.
 */
export class MatchHost {
  readonly config: MatchConfig;
  readonly sim: Sim;
  readonly log: DecisionRecord[] = [];
  private hooks: HostHooks;
  private bots: (Bot | null)[];
  private last: { tick: number; results: string[]; intent: string; notes: string; idle: number }[];
  private thinking = new Set<number>();
  private stopper = new AbortController();
  private running = false;

  constructor(config: MatchConfig, hooks: HostHooks) {
    this.config = config;
    this.hooks = hooks;
    this.sim = new Sim(createWorld(config.setup));
    this.bots = config.seats.map((s) => (s.kind === "bot" ? new Bot(s.persona) : null));
    this.last = config.seats.map(() => ({ tick: 0, results: [], intent: "", notes: "", idle: 0 }));
  }

  get tick() { return this.sim.w.tick; }
  get over() { return this.sim.w.over !== null; }

  /** Rebuild from a saved log, for example after the server restarted mid-match. */
  restore(log: DecisionRecord[], tick: number) {
    let i = 0;
    while (this.tick < tick && !this.over) {
      while (i < log.length && log[i].tick <= this.tick) this.replay(log[i++]);
      this.sim.tick();
    }
    while (i < log.length) this.replay(log[i++]);
  }

  private replay(d: DecisionRecord) {
    this.log.push(d);
    const l = this.last[d.player];
    l.results = this.sim.apply(d);
    l.tick = d.seen;
    if (d.notes) l.notes = d.notes;
  }

  hello(seat: number): Wire {
    return { t: "hello", config: this.config, log: this.log, tick: this.tick, over: this.over, seat };
  }

  /** Bring the world up to a tick. Work per call is capped so a late call cannot stall the host. */
  advanceTo(tick: number, cap = 400) {
    const w = this.sim.w;
    let n = 0;
    while (w.tick < tick && !w.over && n++ < cap) {
      this.bots.forEach((bot, p) => {
        if (bot && w.players[p].alive && w.tick % BOT_EVERY === (p * TPS) % BOT_EVERY) this.runBot(bot, p);
      });
      this.sim.tick();
    }
    if (n) {
      this.hooks.send({
        t: "clock", tick: w.tick, thinking: [...this.thinking], over: this.over,
        ...(w.tick % 50 < n ? { hash: hashWorld(w) } : {}),
      });
    }
    if (w.over) this.stop();
  }

  private runBot(bot: Bot, p: number) {
    const l = this.last[p];
    const d = bot.decide(observe(this.sim, p, l.tick, l.results));
    // A bot thinks every four seconds; only moments when it did or changed something go on record.
    if (!d.commands.length && d.intent === l.intent) { l.tick = this.tick; l.results = []; return; }
    this.submit(p, { seen: this.tick, latencyMs: 0, intent: d.intent, expect: d.expect, thoughts: d.thoughts, commands: d.commands });
  }

  submit(p: number, d: Draft): DecisionRecord {
    const rec: DecisionRecord = { id: this.log.length + 1, player: p, tick: this.tick, ...d };
    this.log.push(rec);
    const l = this.last[p];
    l.results = this.sim.apply(rec);
    l.tick = d.seen;
    l.intent = d.intent;
    this.hooks.send({ t: "decision", d: rec });
    return rec;
  }

  human(p: number, commands: Command[]) {
    if (this.over || !this.sim.w.players[p]?.alive || this.log.length > 6000) return;
    this.submit(p, { seen: this.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands });
  }

  /** Start the think loops of every model seat. Safe to call again after a restore. */
  start() {
    if (this.running || this.over) return;
    this.running = true;
    this.config.seats.forEach((s, p) => { if (s.kind === "model") void this.play(p, s.model, s.effort); });
  }

  stop() { this.stopper.abort(); }

  private async play(p: number, model: string, effort: "low" | "medium" | "high") {
    const w = this.sim.w, l = this.last[p];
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
    let calls = this.log.filter((d) => d.player === p).length;
    while (!this.over && w.players[p].alive && calls++ < MAX_DECISIONS && !this.stopper.signal.aborted) {
      const seen = this.tick, t0 = Date.now();
      const text = render(observe(this.sim, p, l.tick, l.results));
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
        Object.assign(draft, { intent: a.intent, expect: a.expect, thoughts: a.reasoning, commands: a.commands, notes: a.notes });
        if (r.thinking) draft.thinking = r.thinking.slice(0, 6000);
        l.notes = a.notes || l.notes;
        rejected = a.rejected;
        failures = 0;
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
      const wait = Math.max((entry!.gapMs ?? MIN_GAP_MS) - draft.latencyMs, failures ? Math.min(45_000, 3000 * 2 ** failures) : 250);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}
