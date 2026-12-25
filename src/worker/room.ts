import { DurableObject } from "cloudflare:workers";
import { SeatError, modelById } from "../agents/catalog.ts";
import { driverFor, hasKey } from "../agents/drivers.ts";
import { answerFromRecord, askPrompt, type AskContext } from "../agents/interrogate.ts";
import { parseCommands } from "../agents/parse.ts";
import { TPS } from "../engine/rules.ts";
import type { DecisionRecord } from "../engine/types.ts";
import { MatchHost } from "../host/match.ts";
import type { AskBody, MatchConfig, MatchSummary, Wire } from "../host/protocol.ts";
import type { Env } from "./env.ts";

const HEARTBEAT_MS = 20_000;
const MAX_VIEWERS = 200;

/**
 * One live match. The match clock is derived from the wall clock, and the decision log is written
 * as it grows, so if the object is moved or restarted it replays the log and picks up on time.
 */
export class MatchRoom extends DurableObject<Env> {
  private host: MatchHost | null = null;
  private startsAt = 0;
  private keys: string[] = [];
  private viewers = new Map<WebSocket, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS decisions (id INTEGER PRIMARY KEY, body TEXT)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS saw (id INTEGER PRIMARY KEY, body TEXT)`);
    void ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<{ config: MatchConfig; startsAt: number; keys: string[]; endTick: number }>("match");
      if (!saved) return;
      this.startsAt = saved.startsAt;
      this.keys = saved.keys;
      this.host = this.build(saved.config);
      const log = ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM decisions ORDER BY id`).toArray().map((r) => JSON.parse(r.body) as DecisionRecord);
      this.host.restore(log, saved.endTick || this.due());
      if (this.host.over) this.closed = true;
      else this.run();
    });
  }

  private due() { return Math.max(0, Math.floor(((Date.now() - this.startsAt) / 1000) * TPS)); }

  private build(config: MatchConfig) {
    return new MatchHost(config, {
      send: (w) => {
        if (w.t === "decision") this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO decisions (id, body) VALUES (?, ?)`, w.d.id, JSON.stringify(w.d));
        this.cast(w);
      },
      driver: (model) => driverFor(modelById(model)!, this.env),
      saw: (id, text) => { this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO saw (id, body) VALUES (?, ?)`, id, text); },
    });
  }

  /** Called once by the Worker. Returns a private key per human seat. */
  async open(config: MatchConfig): Promise<string[]> {
    if (this.host) throw new Error("This room is already in use");
    this.keys = config.seats.map((s) => (s.kind === "human" ? crypto.randomUUID() : ""));
    this.startsAt = Date.now() + 2500;
    await this.ctx.storage.put("match", { config, startsAt: this.startsAt, keys: this.keys, endTick: 0 });
    this.host = this.build(config);
    this.run();
    await this.lobby().report(this.summary());
    return this.keys;
  }

  private lobby() { return this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby")); }

  private run() {
    this.host!.start();
    this.timer = setInterval(() => this.beat(), 1000 / TPS);
    void this.ctx.storage.setAlarm(Date.now() + HEARTBEAT_MS);
  }

  private beat() {
    const h = this.host!;
    h.advanceTo(this.due());
    if (h.over && !this.closed) void this.finish();
  }

  /** Keeps the object awake while a match runs, even with nobody watching. */
  async alarm() {
    if (!this.host || this.closed) return;
    this.beat();
    if (!this.closed) await this.ctx.storage.setAlarm(Date.now() + HEARTBEAT_MS);
  }

  private async finish() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    const saved = await this.ctx.storage.get<{ config: MatchConfig; startsAt: number; keys: string[]; endTick: number }>("match");
    if (saved) await this.ctx.storage.put("match", { ...saved, endTick: this.host!.tick });
    await this.lobby().report(this.summary());
  }

  private summary(): MatchSummary {
    const { config, sim, over } = this.host!;
    return {
      id: config.id, createdAt: config.createdAt, status: over ? "over" : "live",
      names: config.setup.seats.map((s) => s.name), kinds: config.seats.map((s) => s.kind),
      models: config.seats.map((s) => (s.kind === "model" ? s.model : s.kind === "bot" ? s.persona : "human")),
      map: config.setup.map, minutes: config.setup.timeLimit / 60, winner: sim.w.over?.winner ?? -1, reason: sim.w.over?.reason ?? "",
      seconds: Math.round(this.host!.tick / TPS), renown: sim.w.players.map((p) => sim.renown(p.id)),
    };
  }

  private cast(w: Wire) {
    const text = JSON.stringify(w);
    for (const ws of this.viewers.keys()) {
      try { ws.send(text); } catch { this.viewers.delete(ws); }
    }
  }

  record() {
    const h = this.host;
    return h ? { config: h.config, log: h.log, tick: h.tick, over: h.over } : null;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (!this.host) return Response.json({ error: "No such match." }, { status: 404 });
    if (url.pathname === "/ask") return this.ask((await req.json()) as AskBody);
    if (req.headers.get("upgrade") !== "websocket") return Response.json({ error: "Expected a WebSocket." }, { status: 426 });
    if (this.viewers.size >= MAX_VIEWERS) return Response.json({ error: "The stands are full." }, { status: 503 });

    const key = url.searchParams.get("key");
    const seat = key ? this.keys.indexOf(key) : -1;
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.viewers.set(server, seat);
    server.addEventListener("message", (e) => this.hear(server, e.data));
    const leave = () => this.viewers.delete(server);
    server.addEventListener("close", leave);
    server.addEventListener("error", leave);
    server.send(JSON.stringify(this.host.hello(seat)));
    return new Response(null, { status: 101, webSocket: client });
  }

  private hear(ws: WebSocket, data: unknown) {
    const seat = this.viewers.get(ws) ?? -1;
    if (seat < 0 || typeof data !== "string" || data.length > 8000) return;
    try {
      const m = JSON.parse(data) as { t?: string; commands?: unknown };
      if (m.t !== "command") return;
      const { commands } = parseCommands(m.commands);
      if (commands.length) this.host!.human(seat, commands);
    } catch { /* not JSON: ignore it */ }
  }

  /** Put a spectator's question to the player who made the call, with the record in front of it. */
  private async ask(b: AskBody): Promise<Response> {
    const h = this.host!, w = h.sim.w;
    const seat = h.config.seats[b.player];
    if (!seat) return Response.json({ error: "No such player." }, { status: 400 });
    const decision = h.log.find((d) => d.id === b.decision && d.player === b.player) ?? null;
    const saw = decision ? this.ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM saw WHERE id = ?`, decision.id).toArray()[0]?.body ?? "" : "";
    const ctx: AskContext = {
      name: w.players[b.player].name, kind: seat.kind, players: w.players, events: w.events, log: h.log, player: b.player,
      decision, event: w.events[Number(b.event) - 1] ?? null, saw, now: w.tick,
    };
    const model = modelById(seat.kind === "model" ? seat.model : "claude-opus-5-6")!;
    if (!hasKey(model, this.env)) return new Response(answerFromRecord(ctx), { headers: { "content-type": "text/plain; charset=utf-8", "x-answered-by": "record" } });

    const history = (Array.isArray(b.history) ? b.history : []).filter((t) => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string").map((t) => ({ role: t.role, content: t.content.slice(0, 2000) }));
    const { system, turns } = askPrompt(ctx, b.question, history);
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const out = writable.getWriter(), enc = new TextEncoder();
    void (async () => {
      let sent = false;
      try {
        await driverFor(model, this.env)({
          system, turns, effort: "low", maxTokens: 4000, signal: AbortSignal.timeout(60_000),
          onText: (t) => { sent = true; void out.write(enc.encode(t)).catch(() => {}); },
        });
      } catch (e) {
        const why = e instanceof SeatError ? e.message : "The answer did not arrive";
        await out.write(enc.encode(sent ? ` [${why}.]` : `${why}. From the record instead: ${answerFromRecord(ctx)}`)).catch(() => {});
      } finally {
        await out.close().catch(() => {});
      }
    })();
    return new Response(readable, { headers: { "content-type": "text/plain; charset=utf-8", "x-answered-by": seat.kind === "model" ? "player" : "analyst" } });
  }
}
