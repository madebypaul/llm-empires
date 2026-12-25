import { answerFromRecord, askPrompt, type AskContext } from "../agents/interrogate.ts";
import { TPS } from "../engine/rules.ts";
import type { Command } from "../engine/types.ts";
import { MatchHost } from "../host/match.ts";
import type { AskBody, MatchConfig, Wire } from "../host/protocol.ts";
import type { Feed } from "./store.ts";

/** Asks Claude from inside the page, when the page is hosted somewhere that offers it. */
export type Sampler = (system: string, prompt: string, onText: (t: string) => void) => Promise<void>;
let sampler: Sampler | null = null;
export const setSampler = (s: Sampler | null) => { sampler = s; };

/** A match running entirely in this tab, against house bots. */
export class LocalFeed implements Feed {
  readonly host: MatchHost;
  private on: (w: Wire) => void = () => {};
  private clock = 0;
  private rate = 1;

  constructor(config: MatchConfig, private warm = 0) {
    this.host = new MatchHost(config, { send: (w) => this.on(w) });
  }

  open(on: (w: Wire) => void) {
    if (this.host.tick < this.warm) this.host.advanceTo(this.warm, this.warm + 1);
    this.clock = this.host.tick;
    this.on = on;
    on(this.host.hello(this.host.config.seats.findIndex((s) => s.kind === "human")));
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      // A background tab is throttled; the match waits for it rather than racing to catch up.
      this.clock += Math.min(1, (now - last) / 1000) * TPS * this.rate;
      last = now;
      this.host.advanceTo(Math.floor(this.clock));
      if (this.host.over) clearInterval(id);
    }, 50);
    return () => { clearInterval(id); this.on = () => {}; };
  }

  setRate(r: number) { this.rate = r; }
  send(commands: Command[]) { const p = this.host.config.seats.findIndex((s) => s.kind === "human"); if (p >= 0) this.host.human(p, commands); }

  async ask(b: AskBody, onText: (t: string) => void) {
    const h = this.host, w = h.sim.w;
    const ctx: AskContext = {
      name: w.players[b.player].name, kind: h.config.seats[b.player].kind, players: w.players, events: w.events, log: h.log, player: b.player,
      decision: h.log.find((d) => d.id === b.decision) ?? null, event: w.events[b.event - 1] ?? null, saw: "", now: w.tick,
    };
    if (sampler) {
      const { system, turns } = askPrompt(ctx, b.question, b.history);
      try {
        await sampler(system, turns.map((t) => `${t.role === "user" ? "Spectator" : "You"}: ${t.content}`).join("\n\n"), onText);
        return "analyst" as const;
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
