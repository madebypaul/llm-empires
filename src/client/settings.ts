import { useSyncExternalStore } from "react";
import type { Quality } from "./map/renderer.ts";

/** What this viewer prefers, kept in this browser. */
export interface Settings { quality: Quality; names: boolean }

const KEY = "llm-empires:view", start: Settings = { quality: "auto", names: true };
const listeners = new Set<() => void>();
let now = start;
// Storage can be switched off, or missing altogether on a hosted page.
try { const had = JSON.parse(localStorage.getItem(KEY) ?? "{}"); now = { quality: ["auto", "low", "hd", "uhd"].includes(had.quality) ? had.quality : start.quality, names: had.names !== false }; } catch { /* the defaults will do */ }

export const settings = () => now;
export function setSettings(v: Partial<Settings>) {
  now = { ...now, ...v };
  try { localStorage.setItem(KEY, JSON.stringify(now)); } catch { /* it holds until the page closes */ }
  listeners.forEach((f) => f());
}
export const useSettings = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, settings);
