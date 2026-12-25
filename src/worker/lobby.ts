import { DurableObject } from "cloudflare:workers";
import { modelById } from "../agents/catalog.ts";
import type { MatchSummary } from "../host/protocol.ts";
import type { Env } from "./env.ts";
import { hasKeyFor } from "./models.ts";
import { autoplay, build } from "./setup.ts";

const MAX_LIVE = 8;
/** Finished matches kept for replay. Older ones are forgotten so that storage cannot grow for ever. */
const KEEP = 150;
/** A live match reports every five minutes. One that has been silent this long is gone. */
const SILENT_MS = 20 * 60_000;
const LOOK_MS = 60_000;

/** The notice board: which matches are live, how finished ones ended, and simple rate limits. */
export class Lobby extends DurableObject<Env> {
  private recent = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, created INTEGER, status TEXT, body TEXT)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, questions INTEGER)`);
    // From the first visit on, the lobby looks after itself.
    void ctx.blockConcurrencyWhile(async () => { if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + 1000); });
  }

  private rows(status: string, n: number) {
    return this.ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM matches WHERE status = ? ORDER BY created DESC LIMIT ?`, status, n).toArray().map((r) => JSON.parse(r.body) as MatchSummary);
  }

  list(): { live: MatchSummary[]; past: MatchSummary[] } {
    // A match whose room died without reporting back should not look live forever.
    for (const m of this.rows("live", 50)) if (Date.now() - (m.at ?? m.createdAt) > SILENT_MS) this.ctx.storage.sql.exec(`DELETE FROM matches WHERE id = ?`, m.id);
    return { live: this.rows("live", 20), past: this.rows("over", KEEP) };
  }

  /** Keep one match going at all times, watched or not. */
  async alarm() {
    try {
      const setup = this.list().live.length ? null : autoplay(this.env.AUTOPLAY, (id) => { const m = modelById(id); return !!m && hasKeyFor(m, this.env); });
      const made = setup && build(setup);
      if (made) await this.env.MATCH.get(this.env.MATCH.idFromName(made.id)).open({ ...made, auto: true });
      const old = this.ctx.storage.sql.exec<{ id: string }>(`SELECT id FROM matches WHERE status = 'over' ORDER BY created DESC LIMIT 10 OFFSET ?`, KEEP).toArray();
      for (const { id } of old) {
        await this.env.MATCH.get(this.env.MATCH.idFromName(id)).forget();
        this.ctx.storage.sql.exec(`DELETE FROM matches WHERE id = ?`, id);
      }
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + LOOK_MS);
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

  admit(ip: string): string | null {
    const live = this.list().live.length;
    if (live >= MAX_LIVE) return `All ${MAX_LIVE} fields are in use. Try again when a match ends.`;
    return this.throttle(`m:${ip}`, 6, 10 * 60_000) ? "You have started several matches already. Wait a few minutes." : null;
  }

  admitQuestion(ip: string): string | null {
    if (this.throttle(`q:${ip}`, 8, 60_000)) return "One question at a time. Try again in a minute.";
    const day = new Date().toISOString().slice(0, 10);
    const used = this.ctx.storage.sql.exec<{ questions: number }>(`SELECT questions FROM usage WHERE day = ?`, day).toArray()[0]?.questions ?? 0;
    if (used >= Number(this.env.DAILY_QUESTIONS ?? 200)) return "The arena has answered its last question for today.";
    this.ctx.storage.sql.exec(`INSERT INTO usage (day, questions) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET questions = questions + 1`, day);
    return null;
  }
}
