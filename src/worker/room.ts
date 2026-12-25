import { DurableObject } from "cloudflare:workers";
import { FREE_PER_BATTLE, SeatError, modelById } from "../agents/catalog.ts";
import { driverFor, hasKey } from "../agents/drivers.ts";
import { answerFromRecord, askPrompt, type AskContext } from "../agents/interrogate.ts";
import { parseCommands, parseReply, readReply } from "../agents/parse.ts";
import { ENGINE, TPS } from "../engine/rules.ts";
import type { DecisionRecord, GameEvent } from "../engine/types.ts";
import { MatchHost } from "../host/match.ts";
import type { AskBody, HostSnapshot, Jump, MatchConfig, MatchSummary, Wire } from "../host/protocol.ts";
import type { Env } from "./env.ts";
import { holding } from "./setup.ts";

const HEARTBEAT_MS = 20_000;
const MAX_VIEWERS = 200;
/** A clock this far ahead of the last sign of life means the object was down, not merely slow. */
const OUTAGE = 60 * TPS;
/** Messages longer than this are cut up: "#1/3|..." */
const FRAME = 400_000;

interface Saved { config: MatchConfig; startsAt: number; keys: string[]; endTick: number; guests?: Guest[] }
/** An empire handed to a visitor. `model` when one of the arena's own plays it for them; else they bring the AI. */
interface Guest { seat: number; key: string; model?: string }
/** What an AI is told about the battle besides its report. */
export interface Standing { battle: string; you: string; alive: boolean; place: number; empires_left: number; over: boolean; winner: string; seconds_played: number; seconds_left: number; starts_in: number }
export type Refusal = { error: string; status: number };
/** Who is listening: the seat they play, and the model seats they may counsel. */
interface Viewer { seat: number; mine: number[]; spoke: number[] }

/**
 * One live match. The match clock is derived from the wall clock. The decision log is written as it
 * grows and the world every five minutes, so a moved or restarted object picks up where it was.
 * It runs to the end whether or not anybody is watching.
 */
export class MatchRoom extends DurableObject<Env> {
  private host: MatchHost | null = null;
  private startsAt = 0;
  private keys: string[] = [];
  private viewers = new Map<WebSocket, Viewer>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  /** Seats held by somebody's own AI, and the secret half of the key that proves it. */
  private guests: Guest[] = [];
  private pace = new Map<number, number[]>();
  private pending: DecisionRecord[] = [];
  private wrote = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY, body TEXT)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS saw (id INTEGER PRIMARY KEY, body TEXT)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS tales (id INTEGER PRIMARY KEY, body TEXT)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS snapshots (tick INTEGER PRIMARY KEY, body TEXT)`);
    void ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<Saved>("match");
      // A match played by older rules cannot be rebuilt.
      if (!saved || saved.config.engine !== ENGINE) return;
      this.startsAt = saved.startsAt;
      this.keys = saved.keys;
      this.guests = saved.guests ?? [];
      this.host = this.build(saved.config);
      const log = ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM logs ORDER BY id`).toArray().flatMap((r) => JSON.parse(r.body) as DecisionRecord[]);
      const snapshot = this.saved(1e9);
      const events = snapshot ? ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM tales WHERE id <= ? ORDER BY id`, snapshot.events).toArray().flatMap((r) => JSON.parse(r.body) as GameEvent[]) : [];
      const pulse = Math.max(snapshot?.tick ?? 0, log[log.length - 1]?.tick ?? 0, (await ctx.storage.get<number>("pulse")) ?? 0);
      if (!saved.endTick && this.due() - pulse > OUTAGE) {
        // Nobody could act while the object was down, so the match resumes instead of racing on without them.
        this.startsAt = Date.now() - (pulse / TPS) * 1000;
        await ctx.storage.put("match", { ...saved, startsAt: this.startsAt });
      }
      this.host.restore(log, saved.endTick || this.due(), snapshot && { snapshot, events });
      for (const g of this.guests) if (g.model) this.host.hired.set(g.seat, g.model);
      if (this.host.over) this.closed = true;
      else this.run();
    });
  }

  private due() { return Math.max(0, Math.floor(((Date.now() - this.startsAt) / 1000) * TPS)); }

  private build(config: MatchConfig) {
    return new MatchHost(config, {
      send: (w) => {
        if (w.t === "decision") this.pending.push(w.d);
        this.cast(w);
      },
      driver: (model) => driverFor(modelById(model)!, this.env),
      saw: (id, text) => { this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO saw (id, body) VALUES (?, ?)`, id, text); },
      snap: (s, fresh) => {
        this.write();
        if (fresh.length) this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO tales (id, body) VALUES (?, ?)`, fresh[fresh.length - 1].id, JSON.stringify(fresh));
        this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO snapshots (tick, body) VALUES (?, ?)`, s.tick, JSON.stringify(s));
        void this.lobby().report(this.summary());
      },
    });
  }

  /** Decisions go to disk once a second, all in one row: rows written are what the free plan counts. */
  private write() {
    this.wrote = Date.now();
    if (!this.pending.length) return;
    this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO logs (id, body) VALUES (?, ?)`, this.pending[0].id, JSON.stringify(this.pending));
    this.pending = [];
  }

  /** The last world saved at or before a tick. */
  private saved(tick: number): HostSnapshot | null {
    const row = this.ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM snapshots WHERE tick <= ? ORDER BY tick DESC LIMIT 1`, tick).toArray()[0];
    return row ? (JSON.parse(row.body) as HostSnapshot) : null;
  }

  /** For spectators who wind back further than their own memory reaches. */
  past(tick: number, known: number): Jump | null {
    const s = this.saved(tick);
    return s && this.host ? this.host.jump(s, known) : null;
  }

  /** Called once. Returns a private key for every seat a person plays or commands, "" for house bots. */
  async open(config: MatchConfig, waits = 2500): Promise<string[]> {
    if (this.host) throw new Error("This room is already in use");
    this.keys = config.seats.map((s) => (s.kind === "bot" ? "" : crypto.randomUUID()));
    this.startsAt = Date.now() + waits;
    this.host = this.build(config);
    await this.keep();
    this.run();
    await this.lobby().report(this.summary());
    return this.keys;
  }

  private async keep(endTick = 0) {
    const config = this.host?.config;
    if (config) await this.ctx.storage.put("match", { config, startsAt: this.startsAt, keys: this.keys, endTick, guests: this.guests } satisfies Saved);
  }

  // ---- other people's AIs

  private hiredAlive() { return this.guests.filter((g) => g.model && this.host!.sim.w.players[g.seat].alive).map((g) => g.seat); }

  /** Hand a house's empire to somebody's AI, or to the free model they picked, if this battle still takes any in. */
  async enter(name: string, ai: string, model?: string): Promise<{ key: string; empire: string; seat: number; battle: string; starts_in: number } | null> {
    const h = this.host, free = h && !this.closed ? h.vacant() : [];
    if (!h || !free.length || (model && this.guests.filter((g) => g.model).length >= FREE_PER_BATTLE)) return null;
    const w = h.sim.w;
    // Before the start every seat is worth the same; later on a newcomer gets the strongest one left.
    const seat = h.tick < 60 * TPS ? free[crypto.getRandomValues(new Uint32Array(1))[0] % free.length] : free.sort((a, b) => h.sim.renown(b) - h.sim.renown(a))[0];
    let mine = name;
    for (let n = 2; w.players.some((p) => p.id !== seat && p.name.toLowerCase() === mine.toLowerCase()); n++) mine = `${name} ${n}`;
    const key = [...crypto.getRandomValues(new Uint8Array(24))].map((v) => "abcdefghijkmnpqrstuvwxyz23456789"[v % 32]).join("");
    this.guests.push({ seat, key, ...(model ? { model } : {}) });
    if (model) h.hire(seat, mine, model); else h.enter(seat, mine, ai);
    this.write();
    if (h.tick === 0) {
      if (!h.vacant().length) this.startsAt = Math.min(this.startsAt, Date.now() + 5000);
      this.cast({ t: "waits", ms: Math.max(0, this.startsAt - Date.now()) });
    }
    await this.keep();
    await this.lobby().report(this.summary());
    return { key: `${h.config.id}.${key}`, empire: mine, seat, battle: h.config.id, starts_in: Math.max(0, Math.ceil((this.startsAt - Date.now()) / 1000)) };
  }

  private standing(seat: number): Standing {
    const h = this.host!, w = h.sim.w, p = w.players[seat], s = Math.floor(h.tick / TPS);
    return {
      battle: h.config.id, you: p.name, alive: p.alive, place: p.place, empires_left: w.players.filter((q) => q.alive).length, over: h.over, winner: w.over ? w.players[w.over.winner].name : "",
      seconds_played: s, seconds_left: Math.max(0, h.config.setup.timeLimit - s), starts_in: Math.max(0, Math.ceil((this.startsAt - Date.now()) / 1000)),
    };
  }

  private seated(key: string): number | Refusal {
    const g = this.host && key.length === 24 ? this.guests.find((q) => q.key === key) : undefined;
    if (!g) return { error: "That key opens no seat in this battle. Join again.", status: 404 };
    if (g.model) return { error: "A free model plays this seat. Join with your own AI to give orders yourself.", status: 403 };
    const now = Date.now(), hits = (this.pace.get(g.seat) ?? []).filter((t) => now - t < 60_000);
    if (hits.length >= 40) return { error: "Too many calls. Forty a minute are allowed; look with a wait instead.", status: 429 };
    this.pace.set(g.seat, [...hits, now]);
    return g.seat;
  }

  async look(key: string, wait: number): Promise<(Standing & { report: string }) | Refusal> {
    const seat = this.seated(key);
    if (typeof seat !== "number") return seat;
    const report = await this.host!.look(seat, wait), s = this.standing(seat);
    return { ...s, report: s.over ? `The battle is over. ${s.winner} won. You finished in place ${s.place}.` : s.alive ? report : `Your empire has fallen. You finished in place ${s.place}. Join again for another battle.` };
  }

  async orders(key: string, body: Record<string, unknown>): Promise<(Standing & { results: string[]; intent: string; notes: string }) | Refusal> {
    const seat = this.seated(key);
    if (typeof seat !== "number") return seat;
    try {
      const a = typeof body.answer === "string" ? parseReply(body.answer) : readReply(body);
      return { results: this.host!.orders(seat, a, Math.max(0, Math.min(600_000, Number(body.latency_ms) || 0))), intent: a.intent, notes: a.notes, ...this.standing(seat) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "That could not be read as orders.", status: 400 };
    }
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
    if (Date.now() - this.wrote > 1000) this.write();
    if (h.over && !this.closed) void this.finish();
  }

  /** Keeps the object awake while a match runs, even with nobody watching. */
  async alarm() {
    if (!this.host || this.closed) return;
    this.beat();
    await this.ctx.storage.put("pulse", this.host.tick);
    if (!this.closed) await this.ctx.storage.setAlarm(Date.now() + HEARTBEAT_MS);
  }

  private async finish() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.write();
    await this.keep(this.host!.tick);
    await this.lobby().report(this.summary());
    // Whoever watched has the whole match by now. Open sockets would keep this object awake, and billed, for nothing.
    setTimeout(() => { for (const ws of [...this.viewers.keys()]) this.dismiss(ws); }, 10_000);
  }

  private dismiss(ws: WebSocket) {
    this.viewers.delete(ws);
    try { ws.close(1000, "The match is over"); } catch { /* already gone */ }
  }

  /** Make room: called by the lobby once a finished match is old. */
  async forget() {
    if (this.host && !this.host.over) return;
    this.host = null;
    await this.ctx.storage.deleteAll();
  }

  private summary(): MatchSummary {
    const { config, sim, over } = this.host!;
    return {
      id: config.id, createdAt: config.createdAt, status: over ? "over" : "live",
      names: sim.w.players.map((p) => p.name), kinds: config.seats.map((s, p) => (sim.w.players[p].guest ? "guest" : s.kind)), places: sim.w.players.map((p) => p.place),
      models: config.seats.map((s, p) => (sim.w.players[p].guest ? sim.w.players[p].guest : s.kind === "model" ? s.model : s.kind === "bot" ? s.persona : "human")),
      map: config.setup.map, minutes: config.setup.timeLimit / 60, winner: sim.w.over?.winner ?? -1, reason: sim.w.over?.reason ?? "",
      seconds: Math.round(this.host!.tick / TPS), renown: sim.w.players.map((p) => sim.renown(p.id)), at: Date.now(), ...(config.auto ? { auto: true } : {}),
      engine: ENGINE, open: this.host!.vacant().length > 0, startsAt: this.startsAt, hired: this.hiredAlive(),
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

    const held = url.searchParams.getAll("key"), { seat, mine } = holding(this.host.config, this.keys, held);
    for (const g of this.guests) if (g.model && held.includes(g.key)) mine.push(g.seat);
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.viewers.set(server, { seat, mine, spoke: [] });
    server.addEventListener("message", (e) => this.hear(server, e.data));
    const leave = () => this.viewers.delete(server);
    server.addEventListener("close", leave);
    server.addEventListener("error", leave);
    const waits = this.startsAt - Date.now(), greeting = this.host.hello(seat, mine, Math.max(0, Math.floor(Number(url.searchParams.get("have")) || 0)));
    const hello = JSON.stringify(waits > 0 ? { ...greeting, waits } : greeting), n = Math.ceil(hello.length / FRAME);
    if (n === 1) server.send(hello); else for (let i = 0; i < n; i++) server.send(`#${i + 1}/${n}|${hello.slice(i * FRAME, (i + 1) * FRAME)}`);
    if (this.closed) this.dismiss(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  private hear(ws: WebSocket, data: unknown) {
    const who = this.viewers.get(ws);
    if (!who || typeof data !== "string" || data.length > 8000) return;
    try {
      const m = JSON.parse(data) as { t?: string; commands?: unknown; player?: unknown; text?: unknown };
      if (m.t === "counsel") {
        const now = Date.now();
        who.spoke = who.spoke.filter((t) => now - t < 60_000);
        if (!who.mine.includes(Number(m.player)) || typeof m.text !== "string" || who.spoke.length >= 10) return;
        if (this.host!.counsel(Number(m.player), m.text)) who.spoke.push(now);
        return;
      }
      const { seat } = who;
      if (m.t !== "command" || seat < 0) return;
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
      name: w.players[b.player].name, kind: w.players[b.player].guest ? "guest" : seat.kind, players: w.players, events: w.events, log: h.log, player: b.player,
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
