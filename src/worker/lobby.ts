import { DurableObject } from "cloudflare:workers";
import type { MatchSummary } from "../host/protocol.ts";
import type { Env } from "./env.ts";

const MAX_LIVE = 8;

/** The notice board: which matches are live, how finished ones ended, and simple rate limits. */
export class Lobby extends DurableObject<Env> {
  private recent = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, created INTEGER, status TEXT, body TEXT)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, questions INTEGER)`);
  }

  list(): { live: MatchSummary[]; past: MatchSummary[] } {
    // A match whose room died without reporting back should not look live forever.
    this.ctx.storage.sql.exec(`DELETE FROM matches WHERE status = 'live' AND created < ?`, Date.now() - 40 * 60_000);
    const rows = (status: string, n: number) => this.ctx.storage.sql.exec<{ body: string }>(`SELECT body FROM matches WHERE status = ? ORDER BY created DESC LIMIT ?`, status, n).toArray().map((r) => JSON.parse(r.body) as MatchSummary);
    return { live: rows("live", 20), past: rows("over", 200) };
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
