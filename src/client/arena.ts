import { useSyncExternalStore } from "react";
import type { ModelEntry } from "../agents/catalog.ts";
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
export function startLocal(config: MatchConfig, warm = 0) { current = new MatchStore(new LocalFeed(config, warm)); return current; }
/** Carry the match in this tab across a reload of the page. */
export const saveLocal = (): Saved | null => (current?.feed instanceof LocalFeed && !current.over ? current.feed.saved : null);
export function resumeLocal(saved: Saved | null | undefined) { if (saved?.config && Array.isArray(saved.log)) current = new MatchStore(new LocalFeed(saved.config, 0, saved)); }

/** The exhibition on the front page: house bots, a different field every visit. */
export function exhibition(): MatchStore {
  const seed = 1 + Math.floor(Math.random() * 9000), order = ["warden", "lancer", "steward", "corsair"] as const;
  const names = { warden: "The Warden", lancer: "The Lancer", steward: "The Steward", corsair: "The Corsair" };
  const seats = order.map((_, i) => order[(i + seed) % 4]);
  return startLocal({
    id: "local", createdAt: Date.now(), seats: seats.map((persona) => ({ kind: "bot", persona }) as SeatConfig),
    setup: { seed, map: (["riverlands", "lakeland", "highlands"] as const)[seed % 3], timeLimit: 720, seats: seats.map((s) => ({ name: names[s] })) },
  }, 5 * (250 + (seed % 60)));
}

// ---- the server
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || !body) throw new Error(body?.error ?? "The arena did not answer. Try again in a moment.");
  return body;
}
export interface Roster { models: (ModelEntry & { ready: boolean })[]; locked: boolean; passcodeSet: boolean }
export const roster = () => call<Roster>("/api/models");
export const matches = () => call<{ live: MatchSummary[]; past: MatchSummary[] }>("/api/matches");
export const create = (body: unknown) => call<{ id: string; keys: string[] }>("/api/matches", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Seat keys for matches this browser started or was invited to. */
export const keep = {
  get: (id: string): string[] => { try { return JSON.parse(sessionStorage.getItem(`seats:${id}`) ?? "[]") as string[]; } catch { return []; } },
  set: (id: string, keys: string[]) => { try { sessionStorage.setItem(`seats:${id}`, JSON.stringify(keys)); } catch { /* private mode */ } },
};
