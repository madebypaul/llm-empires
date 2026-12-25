import { useSyncExternalStore } from "react";
import { SeatError } from "../agents/catalog.ts";
import type { Driver } from "../agents/drivers.ts";
import { answerFromRecord, askPrompt, type AskContext } from "../agents/interrogate.ts";
import { TPS } from "../engine/rules.ts";
import type { Command, DecisionRecord } from "../engine/types.ts";
import { MatchHost } from "../host/match.ts";
import type { AskBody, MatchConfig, Wire } from "../host/protocol.ts";
import type { Feed } from "./store.ts";

/** Asks Claude from inside the page, when the page is hosted somewhere that offers it. */
export type Sampler = (prompt: string, opts: { onText?: (all: string) => void; signal?: AbortSignal }) => Promise<{ text: string; truncated?: boolean }>;
let sampler: Sampler | null = null;
const waiting = new Set<() => void>();
export const setSampler = (s: Sampler | null) => { sampler = s; waiting.forEach((f) => f()); };
export const usePageClaude = () => useSyncExternalStore((f) => { waiting.add(f); return () => { waiting.delete(f); }; }, () => sampler !== null);

const WHY: Record<string, string> = { not_granted: "This page was not allowed to ask Claude", rate_limited: "Claude is rate limited for this account" };

/** What a page keeps of a match so that a reload can pick it up again. */
export interface Saved { config: MatchConfig; log: DecisionRecord[]; tick: number }

/** A match running entirely in this tab. */
export class LocalFeed implements Feed {
  readonly host: MatchHost;
  setRate?: (r: number) => void;
  private on: (w: Wire) => void = () => {};
  private clock = 0;
  private rate = 1;
  private saw = new Map<number, string>();
  /** The match has a model in it, which thinks in real time: no speeding up, no running unseen. */
  private models: boolean;
  /** Held at the opening bell until Claude has been allowed to play, so rivals get no head start. */
  private held: boolean;
  private open_ = false;
  private awake: (() => void)[] = [];

  constructor(config: MatchConfig, private warm = 0, saved?: Saved) {
    this.models = config.seats.some((s) => s.kind === "model");
    this.held = this.models && !saved;
    this.host = new MatchHost(config, { send: (w) => this.on(w), driver: () => this.claude(), saw: (id, text) => this.saw.set(id, text) });
    if (saved) this.host.restore(saved.log, saved.tick);
    if (!this.models) this.setRate = (r) => { this.rate = r; };
  }

  get saved(): Saved { return { config: this.host.config, log: this.host.log, tick: this.host.tick }; }
  private get resting() { return !this.open_ || (this.models && document.hidden); }

  private claude(): Driver {
    let misses = 0;
    return async ({ system, turns, signal }) => {
      // Nobody is watching: the match is standing still, so no question is worth asking yet.
      while (this.resting) await new Promise<void>((r) => this.awake.push(r));
      if (!sampler) throw new SeatError("Claude is not available on this page", true);
      try {
        const r = await sampler(`${system}\n\n${turns.map((t) => t.content).join("\n\n")}`, { signal, onText: () => { this.held = false; } });
        if (r.truncated) throw new SeatError("The answer ran past its length limit");
        misses = 0;
        return { text: r.text, thinking: "", tokensIn: 0, tokensOut: 0 };
      } catch (e) {
        if (e instanceof SeatError) throw e;
        const code = (e as { code?: string } | null)?.code ?? "";
        throw new SeatError(signal?.aborted ? "Took too long and was cut off" : WHY[code] ?? "Claude did not answer", code === "not_granted" || ++misses >= 4);
      } finally { this.held = false; }
    };
  }

  open(on: (w: Wire) => void) {
    if (this.host.tick < this.warm) this.host.advanceTo(this.warm, this.warm + 1);
    this.clock = this.host.tick;
    this.on = on;
    this.open_ = true;
    on(this.host.hello(this.host.config.seats.findIndex((s) => s.kind === "human")));
    this.host.start();
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now(), dt = Math.min(1, (now - last) / 1000);
      last = now;
      if (this.resting) return;
      this.awake.splice(0).forEach((f) => f());
      if (this.held) return;
      // A background tab is throttled; the match waits for it rather than racing to catch up.
      this.clock += dt * TPS * this.rate;
      this.host.advanceTo(Math.floor(this.clock));
      if (this.host.over) clearInterval(id);
    }, 50);
    return () => { clearInterval(id); this.open_ = false; this.on = () => {}; };
  }

  send(commands: Command[]) { const p = this.host.config.seats.findIndex((s) => s.kind === "human"); if (p >= 0) this.host.human(p, commands); }

  async ask(b: AskBody, onText: (t: string) => void) {
    const h = this.host, w = h.sim.w;
    const ctx: AskContext = {
      name: w.players[b.player].name, kind: h.config.seats[b.player].kind, players: w.players, events: w.events, log: h.log, player: b.player,
      decision: h.log.find((d) => d.id === b.decision) ?? null, event: w.events[b.event - 1] ?? null, saw: this.saw.get(b.decision) ?? "", now: w.tick,
    };
    if (sampler) {
      const { system, turns } = askPrompt(ctx, b.question, b.history);
      try {
        let told = "";
        // The page hears the whole answer so far each time; the panel wants only what is new.
        const more = (all: string) => { if (all.startsWith(told)) { onText(all.slice(told.length)); told = all; } };
        const talk = turns.map((t) => `${t.role === "user" ? "Spectator" : "You"}: ${t.content}`).join("\n\n");
        const r = await sampler(`${system}\n\n${talk}\n\nReply to the spectator's last message.`, { onText: (all) => { if (!all.startsWith("Thinking")) more(all); } });
        more(r.text);
        return ctx.kind === "model" ? ("player" as const) : ("analyst" as const);
      } catch { /* fall back to the record */ }
    }
    onText(answerFromRecord(ctx));
    return "record" as const;
  }
}

/** A match on the arena server. */
export class SocketFeed implements Feed {
  private ws: WebSocket | null = null;
  constructor(private id: string, private key = "") {}

  open(on: (w: Wire) => void, state: (s: "open" | "lost" | "missing") => void) {
    let closed = false, tries = 0, done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const u = new URL(`/api/matches/${this.id}/ws`, location.href);
      u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
      if (this.key) u.searchParams.set("key", this.key);
      const ws = (this.ws = new WebSocket(u));
      let heard = false;
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data as string) as Wire;
        heard = true; tries = 0;
        if (m.t !== "decision" && m.over) done = true;
        on(m);
        if (m.t === "hello") state("open");
      };
      ws.onclose = () => {
        if (closed || done) return;
        if (!heard && tries >= 3) return state("missing");
        state("lost");
        timer = setTimeout(connect, Math.min(8000, 500 * 2 ** tries++));
      };
    };
    connect();
    return () => { closed = true; clearTimeout(timer); this.ws?.close(); };
  }

  send(commands: Command[]) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: "command", commands })); }

  async ask(b: AskBody, onText: (t: string) => void) {
    const r = await fetch(`/api/matches/${this.id}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "The question did not get through.");
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; onText(value); }
    return (r.headers.get("x-answered-by") ?? "record") as "player" | "analyst" | "record";
  }
}
