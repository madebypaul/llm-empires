import { useSyncExternalStore } from "react";
import { SeatError } from "../agents/catalog.ts";
import type { Driver } from "../agents/drivers.ts";
import { answerFromRecord, askPrompt, type AskContext } from "../agents/interrogate.ts";
import { TPS } from "../engine/rules.ts";
import type { Command, DecisionRecord, GameEvent } from "../engine/types.ts";
import { MatchHost } from "../host/match.ts";
import type { AskBody, ClientWire, HostSnapshot, Jump, MatchConfig, Moment, Wire } from "../host/protocol.ts";
import type { Feed } from "./store.ts";

/** Asks Claude from inside the page, when the page is hosted somewhere that offers it. */
export type Sampler = (prompt: string, opts: { onText?: (all: string) => void; signal?: AbortSignal }) => Promise<{ text: string; truncated?: boolean }>;
let sampler: Sampler | null = null;
const waiting = new Set<() => void>();
export const setSampler = (s: Sampler | null) => { sampler = s; waiting.forEach((f) => f()); };
export const usePageClaude = () => useSyncExternalStore((f) => { waiting.add(f); return () => { waiting.delete(f); }; }, () => sampler !== null);

const WHY: Record<string, string> = { not_granted: "This page was not allowed to ask Claude", rate_limited: "Claude is rate limited for this account" };

/** What a page keeps of a match so that a reload can pick it up again. */
export interface Saved { config: MatchConfig; log: DecisionRecord[]; tick: number; from?: { snapshot: HostSnapshot; events: GameEvent[] } }

/** Claude gets this long to be allowed onto the field before the match starts without it. */
const HOLD_MS = 20_000;
/** A sleeping laptop resumes the match where it was; a merely throttled tab catches up. */
const NAP = 90;

/** A match running entirely in this tab, for as long as the page is open, watched or not. */
export class LocalFeed implements Feed {
  readonly host: MatchHost;
  setRate?: (r: number) => void;
  private on: ((w: Wire) => void) | null = null;
  private clock = 0;
  private rate = 1;
  private saw = new Map<number, string>();
  private moments: Moment[] = [];
  /** Playing through the opening before anyone sees it, a slice at a time. */
  private warming: boolean;
  /** Held at the opening bell until Claude has been allowed to play, so rivals get no head start. */
  private held: boolean;
  private timer: ReturnType<typeof setInterval> | undefined;
  private ended = false;

  constructor(config: MatchConfig, private warm = 0, saved?: Saved) {
    const models = config.seats.some((s) => s.kind === "model");
    this.held = models && !saved;
    this.warming = warm > 0 && !saved;
    this.host = new MatchHost(config, {
      send: (w) => { if (!this.warming) this.on?.(w); },
      driver: () => this.claude(),
      saw: (id, text) => this.saw.set(id, text),
      snap: (s) => { this.keep(s); if (this.warming) setTimeout(() => this.greet()); },
    });
    if (saved) this.host.restore(saved.log, saved.tick, saved.from);
    // A model thinks in real time, so a match with one in it cannot be sped up.
    if (!models) this.setRate = (r) => { this.rate = r; };
  }

  get saved(): Saved {
    const h = this.host;
    return { config: h.config, log: h.log, tick: h.tick, from: { snapshot: h.snapshot(), events: h.sim.w.events } };
  }

  private keep(s: Moment) { this.moments.push({ tick: s.tick, events: s.events, applied: s.applied, world: s.world }); }
  private greet() {
    const seats = this.host.config.seats;
    this.on?.(this.host.hello(seats.findIndex((s) => s.kind === "human"), seats.flatMap((s, p) => (s.kind === "model" ? [p] : []))));
  }

  private claude(): Driver {
    let misses = 0;
    return async ({ system, turns, signal }) => {
      // After a reload the match is back before the page has been handed its line to Claude.
      if (!sampler) await new Promise<void>((r) => { const go = () => { waiting.delete(go); r(); }; waiting.add(go); setTimeout(go, 10_000); });
      if (!sampler) { this.held = false; throw new SeatError("Claude is not available on this page", true); }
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

  /** The match goes on after the listener leaves; only dispose() ends it. */
  open(on: (w: Wire) => void) {
    this.on = on;
    this.greet();
    if (!this.timer && !this.ended) this.run();
    return () => { if (this.on === on) this.on = null; };
  }

  private run() {
    this.timer = setInterval(() => this.beat(), 50);
    if (this.warming) this.warmUp(); else this.begin();
  }

  private warmUp() {
    if (this.ended) return;
    // A tab out of sight gets one turn a second, and has no frames to keep smooth.
    const until = performance.now() + (document.hidden ? 250 : 14);
    while (this.host.tick < this.warm && !this.host.over && performance.now() < until) this.host.advanceTo(this.host.tick + 5);
    if (this.host.tick < this.warm && !this.host.over) { setTimeout(() => this.warmUp()); return; }
    this.host.latest = this.host.snapshot();
    this.keep(this.host.latest);
    this.warming = false;
    this.greet();
    this.begin();
  }

  private last = 0;
  private begin() {
    this.clock = this.host.tick;
    this.last = performance.now();
    if (this.held) setTimeout(() => { this.held = false; }, HOLD_MS);
    this.host.start();
  }

  private beat() {
    if (this.warming) return;
    const now = performance.now(), dt = Math.min(NAP, (now - this.last) / 1000);
    this.last = now;
    if (this.held) return;
    this.clock += dt * TPS * this.rate;
    this.host.advanceTo(Math.floor(this.clock), document.hidden ? 600 : 60);
    if (this.host.over) clearInterval(this.timer);
  }

  /** Another match takes this one's place. */
  dispose() { this.ended = true; clearInterval(this.timer); this.host.stop(); this.on = null; }

  send(commands: Command[]) { const p = this.host.config.seats.findIndex((s) => s.kind === "human"); if (p >= 0 && !this.warming) this.host.human(p, commands); }
  counsel(player: number, text: string) { this.host.counsel(player, text); }

  async past(tick: number, known: number) {
    const s = this.moments.findLast((m) => m.tick <= tick);
    return s ? this.host.jump(s, known) : null;
  }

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
  private keys: string[];
  /** Decisions received so far; after a lost connection only the later ones are sent again. */
  private have = 0;
  /** One key per seat this viewer plays or commands. */
  constructor(private id: string, keys: string | string[] = []) { this.keys = [keys].flat().filter(Boolean); }

  open(on: (w: Wire) => void, state: (s: "open" | "lost" | "missing") => void) {
    let closed = false, tries = 0, done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const u = new URL(`/api/matches/${this.id}/ws`, location.href);
      u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
      for (const k of this.keys) u.searchParams.append("key", k);
      if (this.have) u.searchParams.set("have", String(this.have));
      const ws = (this.ws = new WebSocket(u));
      let heard = false, parts = "";
      ws.onmessage = (e) => {
        let text = e.data as string;
        heard = true; tries = 0;
        // A long greeting arrives cut up: "#2/3|..."
        const cut = /^#(\d+)\/(\d+)\|/.exec(text);
        if (cut) { parts += text.slice(cut[0].length); if (cut[1] !== cut[2]) return; text = parts; parts = ""; }
        const m = JSON.parse(text) as Wire;
        if (m.t === "decision") this.have = Math.max(this.have, m.d.id);
        if (m.t === "hello") this.have = Math.max(this.have, m.log[m.log.length - 1]?.id ?? 0);
        if (m.t !== "decision" && m.t !== "waits" && m.over) done = true;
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

  private say(m: ClientWire) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  send(commands: Command[]) { this.say({ t: "command", commands }); }
  counsel(player: number, text: string) { this.say({ t: "counsel", player, text }); }

  async past(tick: number, known: number) {
    const r = await fetch(`/api/matches/${this.id}/snapshot?tick=${Math.floor(tick)}&known=${known}`);
    return r.ok ? ((await r.json()) as Jump) : null;
  }

  async ask(b: AskBody, onText: (t: string) => void) {
    const r = await fetch(`/api/matches/${this.id}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "The question did not get through.");
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; onText(value); }
    return (r.headers.get("x-answered-by") ?? "record") as "player" | "analyst" | "record";
  }
}
