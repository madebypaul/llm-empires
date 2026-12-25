import { useSyncExternalStore } from "react";
import { HOUSES } from "../agents/bots.ts";
import type { ModelEntry } from "../agents/catalog.ts";
import { ENGINE, RULES } from "../engine/rules.ts";
import type { MatchConfig, MatchSummary, SeatConfig } from "../host/protocol.ts";
import { LocalFeed, type Saved } from "./feeds.ts";
import { MatchStore } from "./store.ts";

/** The preview build is one static page with no server behind it. */
export const PREVIEW = import.meta.env.VITE_PREVIEW === "1";

// ---- routes. The preview's host owns the address bar and passes on only a plain #name.
const watchers = new Set<() => void>();
const here = () => (PREVIEW ? `/${location.hash.slice(1)}` : location.pathname);
export function go(path: string) {
  if (PREVIEW) location.hash = path.slice(1); else history.pushState(null, "", path);
  scrollTo(0, 0);
  watchers.forEach((f) => f());
}
addEventListener(PREVIEW ? "hashchange" : "popstate", () => watchers.forEach((f) => f()));
export const href = (path: string) => (PREVIEW ? `#${path.slice(1)}` : path);
export const usePath = () => useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, here);

// ---- the match running in this tab
let current: MatchStore | null = null;
export const localMatch = () => current;
function run(feed: LocalFeed) {
  if (current?.feed instanceof LocalFeed) current.feed.dispose();
  return (current = new MatchStore(feed));
}
/** `warm` ticks are played through quickly before the match goes on in real time. */
export function startLocal(config: MatchConfig, warm = 0) { return run(new LocalFeed(config, warm)); }
/** Carry the match in this tab across a reload of the page. */
export const saveLocal = (): Saved | null => (current?.feed instanceof LocalFeed && !current.over ? current.feed.saved : null);
export function resumeLocal(saved: Saved | null | undefined) {
  if (!saved?.config || !Array.isArray(saved.log)) return;
  // A match kept by an older version of the page may not fit this one.
  try { run(new LocalFeed(saved.config, 0, saved)); } catch { current = null; }
}

/** The exhibition for when no server battle can be shown: house bots, a different field every visit, already under way. */
export function exhibition(): MatchStore {
  const seed = 1 + Math.floor(Math.random() * 9000);
  return startLocal({
    id: "local", createdAt: Date.now(), engine: ENGINE, seats: HOUSES.map((h) => ({ kind: "bot", persona: h.persona }) as SeatConfig),
    setup: { rules: RULES, seed, map: (["riverlands", "lakeland", "highlands"] as const)[seed % 3], timeLimit: 3600, seats: HOUSES.map((h) => ({ name: h.name })) },
  }, 5 * 60 * (6 + (seed % 5)));
}

// ---- the server
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || !body) throw new Error(body?.error ?? "The arena did not answer. Try again in a moment.");
  return body;
}
/** `free` is how many free models may still enter now, null when this arena has none. */
export interface Roster { models: (ModelEntry & { ready: boolean })[]; locked: boolean; passcodeSet: boolean; free: number | null }
export const roster = () => call<Roster>("/api/models");
type Board = { live: MatchSummary[]; past: MatchSummary[]; soon?: boolean };
export const matches = async () => {
  const b = await call<Board>("/api/matches");
  if (!b.soon) return b;
  // Nothing was live, so the arena is starting a match for this visit.
  await new Promise((r) => setTimeout(r, 1500));
  return call<Board>("/api/matches");
};
/**
 * Start a match on the server. `keys` holds one key per seat, in seat order, empty for house bots.
 * `mine` are the ones this browser uses: the first human seat and every model seat, to counsel them.
 * `invites` are the other human seats, one to send to each friend.
 */
export async function create(body: { seats: { kind: string }[] } & Record<string, unknown>) {
  const r = await call<{ id: string; keys: string[] }>("/api/matches", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const of = (kind: string) => r.keys.filter((k, i) => k && body.seats[i]?.kind === kind), [me, ...invites] = of("human");
  return { ...r, mine: [...(me ? [me] : []), ...of("model")], invites };
}

/** Send a free model into the next battle. Its key stays in this browser, to talk to it. */
export async function hire(model: string, name: string) {
  const r = await call<{ key: string; battle: string; seat: number }>("/api/hire", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, name }) });
  keep.set(r.battle, [...keep.get(r.battle), r.key.split(".")[1]]);
  return `/m/${r.battle}?empire=${r.seat}`;
}

/** Seat keys for matches this browser started or was invited to. */
export const keep = {
  get: (id: string): string[] => { try { return JSON.parse(sessionStorage.getItem(`seats:${id}`) ?? "[]") as string[]; } catch { return []; } },
  set: (id: string, keys: string[]) => { try { sessionStorage.setItem(`seats:${id}`, JSON.stringify(keys)); } catch { /* private mode */ } },
  /** Seat keys meant for friends, kept apart so that none of the viewer's own can end up in a link. */
  invites: (id: string): string[] => { try { return JSON.parse(sessionStorage.getItem(`invites:${id}`) ?? "[]") as string[]; } catch { return []; } },
  setInvites: (id: string, keys: string[]) => { try { sessionStorage.setItem(`invites:${id}`, JSON.stringify(keys)); } catch { /* private mode */ } },
};
