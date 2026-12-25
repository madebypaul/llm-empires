import { DurableObject } from "cloudflare:workers";
import { modelById } from "../agents/catalog.ts";
import { LENGTHS, type MatchSummary } from "../host/protocol.ts";
import type { Env } from "./env.ts";
import { hasKeyFor } from "./models.ts";
import { ENGINE } from "../engine/rules.ts";
import { autoplay, build, freeRoom, minutesLeft } from "./setup.ts";

const MAX_LIVE = 8;
/** Finished matches kept for replay. Older ones are forgotten so that storage cannot grow for ever. */
const KEEP = 60;
/** A live match reports every five minutes. One that has been silent this long is gone. */
const SILENT_MS = 20 * 60_000;
/** How long a battle called by an AI waits for others before it begins. */
const GATHER_MS = 120_000;

const today = () => new Date().toISOString().slice(0, 10);

/** The notice board: which matches are live, how finished ones ended, and simple rate limits. */
export class Lobby extends DurableObject<Env> {
  private recent = new Map<string, number[]>();
  private allowance = { at: 0, limit: 0, left: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, created INTEGER, status TEXT, body TEXT)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, questions INTEGER)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS played (day TEXT PRIMARY KEY, minutes INTEGER)`);
  }

  private rows(status: string, n: number) {
    return this.ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM matches WHERE status = ? ORDER BY created DESC LIMIT ?`, status, n).toArray().map((r) => JSON.parse(r.body) as MatchSummary).filter((m) => m.engine === ENGINE);
  }

  list(): { live: MatchSummary[]; past: MatchSummary[] } {
    // A match whose room died without reporting back should not look live forever.
    for (const m of this.rows("live", 50)) if (Date.now() - (m.at ?? m.createdAt) > SILENT_MS) this.ctx.storage.sql.exec(`DELETE FROM matches WHERE id = ?`, m.id);
    return { live: this.rows("live", 20), past: this.rows("over", KEEP) };
  }

  private spent() {
    return this.ctx.storage.sql.exec<{ minutes: number }>(`SELECT minutes FROM played WHERE day = ?`, today()).toArray()[0]?.minutes ?? 0;
  }

  private spend(minutes: number) {
    this.ctx.storage.sql.exec(`INSERT INTO played (day, minutes) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET minutes = minutes + excluded.minutes`, today(), minutes);
  }

  /**
   * Somebody is at the gate. When nothing is live, a match begins for them and runs on after they
   * leave; `soon` tells the page to look again in a moment.
   */
  async visit() {
    const board = this.list(), soon = !board.live.length && !!this.ownMatch();
    if (soon && (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now());
    return { ...board, soon };
  }

  private ownMatch() {
    const setup = autoplay(this.env.AUTOPLAY, (id) => { const m = modelById(id); return !!m && hasKeyFor(m, this.env); }), made = setup && build(setup);
    return made && made.setup.timeLimit / 60 <= minutesLeft(this.env.MATCH_HOURS, this.spent(), true) ? made : null;
  }

  /** Starts the arena's own match and clears away old ones. Not repeated, so an empty arena sleeps and costs nothing. */
  async alarm() {
    const made = this.list().live.length ? null : this.ownMatch();
    if (made) { this.spend(made.setup.timeLimit / 60); await this.env.MATCH.get(this.env.MATCH.idFromName(made.id)).open({ ...made, auto: true }); }
    const old = this.ctx.storage.sql.exec<{ id: string }>(`SELECT id FROM matches WHERE status = 'over' ORDER BY created DESC LIMIT 10 OFFSET ?`, KEEP).toArray();
    for (const { id } of old) {
      await this.env.MATCH.get(this.env.MATCH.idFromName(id)).forget();
      this.ctx.storage.sql.exec(`DELETE FROM matches WHERE id = ?`, id);
    }
  }

  report(m: MatchSummary) {
    this.ctx.storage.sql.exec(`INSERT INTO matches (id, created, status, body) VALUES (?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET status = excluded.status, body = excluded.body`, m.id, m.createdAt, m.status, JSON.stringify(m));
  }

  private throttle(key: string, max: number, windowMs: number) {
    const now = Date.now();
    const hits = (this.recent.get(key) ?? []).filter((t) => now - t < windowMs);
    if (hits.length >= max) return true;
    this.recent.set(key, [...hits, now]);
    if (this.recent.size > 5000) this.recent.clear();
    return false;
  }

  /**
   * Seat somebody's AI: in a battle that is still gathering or has only just begun, or else in a new
   * one that waits a while for others.
   */
  async enlist(ip: string, name: string, ai: string, battle: string, model?: string) {
    if (this.throttle(`j:${ip}`, 12, 60 * 60_000)) return { error: "You have entered a dozen AIs within the hour. Wait a little.", status: 429 };
    const no = model && (await this.admitFree(ip, 1));
    if (no) return { error: no, status: 429 };
    const open = this.list().live.filter((m) => m.open && (!battle || m.id === battle) && (!model || m.minutes === LENGTHS[0])).sort((a, b) => (b.startsAt ?? 0) - (a.startsAt ?? 0));
    for (const m of open) {
      const seat = await this.env.MATCH.get(this.env.MATCH.idFromName(m.id)).enter(name, ai, model);
      if (seat) return seat;
    }
    if (battle) return { error: "That battle takes in no more AIs. Leave the battle out to join the next one.", status: 409 };
    const made = build({ seats: [], minutes: LENGTHS[0] })!, refused = this.admit(ip, made.setup.timeLimit / 60);
    if (refused) return { error: refused, status: 429 };
    const room = this.env.MATCH.get(this.env.MATCH.idFromName(made.id));
    await room.open(made, GATHER_MS);
    return (await room.enter(name, ai, model)) ?? { error: "The new battle could not take you in. Try again.", status: 503 };
  }

  /** How many more free models may enter now, or null when this arena has none. */
  async freeSeats(): Promise<number | null> {
    if (!this.env.OPENROUTER_API_KEY) return null;
    if (Date.now() - this.allowance.at > 60_000) {
      this.allowance = { at: Date.now(), limit: 0, left: 0 };
      try {
        const r = await fetch(`${this.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1"}/key`, { headers: { authorization: `Bearer ${this.env.OPENROUTER_API_KEY}` }, signal: AbortSignal.timeout(8000) });
        const d = r.ok ? ((await r.json()) as { data?: { free_model_daily_requests?: { limit?: number; remaining?: number } } }).data?.free_model_daily_requests : undefined;
        if (d) this.allowance = { at: Date.now(), limit: Number(d.limit) || 0, left: Number(d.remaining) || 0 };
        else console.error("free models: no daily limit in the key report, status", r.status);
      } catch (e) { console.error("free models: the key report did not arrive", String(e)); }
    }
    return freeRoom(this.allowance.limit, this.allowance.left, this.list().live);
  }

  /** Take `n` free models in for this visitor, or say why not. */
  async admitFree(ip: string, n: number): Promise<string | null> {
    if (((await this.freeSeats()) ?? 0) < n) return "There is no room for that many free AIs right now. Their moves for today are used up or promised to battles under way. New ones come at midnight UTC.";
    for (let i = 0; i < n; i++) if (this.throttle(`f:${ip}`, 6, 24 * 60 * 60_000)) return "You have sent out six free AIs today. Leave some for others.";
    return null;
  }

  admit(ip: string, minutes: number): string | null {
    const live = this.list().live.length;
    if (live >= MAX_LIVE) return `All ${MAX_LIVE} fields are in use. Try again when a match ends.`;
    if (minutes > minutesLeft(this.env.MATCH_HOURS, this.spent())) return "The arena has played its hours for today. It opens again at midnight UTC.";
    if (this.throttle(`m:${ip}`, 6, 10 * 60_000)) return "You have started several matches already. Wait a few minutes.";
    this.spend(minutes);
    return null;
  }

  admitQuestion(ip: string): string | null {
    if (this.throttle(`q:${ip}`, 8, 60_000)) return "One question at a time. Try again in a minute.";
    const day = today();
    const used = this.ctx.storage.sql.exec<{ questions: number }>(`SELECT questions FROM usage WHERE day = ?`, day).toArray()[0]?.questions ?? 0;
    if (used >= Number(this.env.DAILY_QUESTIONS ?? 200)) return "The arena has answered its last question for today.";
    this.ctx.storage.sql.exec(`INSERT INTO usage (day, questions) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET questions = questions + 1`, day);
    return null;
  }
}
