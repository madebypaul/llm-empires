import { PERSONAS } from "../agents/bots.ts";
import { modelById } from "../agents/catalog.ts";
import type { MapKind } from "../engine/types.ts";
import { LENGTHS, type MatchConfig, type SeatConfig } from "../host/protocol.ts";

const MAPS: MapKind[] = ["riverlands", "lakeland", "highlands"];

export interface CreateBody { seats?: unknown; map?: unknown; seed?: unknown; minutes?: unknown; passcode?: unknown }

/** Check a request for a match and turn it into a full setup, or null when it makes no sense. */
export function build(b: CreateBody): MatchConfig | null {
  if (!Array.isArray(b.seats) || b.seats.length < 2 || b.seats.length > 4) return null;
  const seats: SeatConfig[] = [];
  const names: string[] = [];
  for (const s of b.seats as Record<string, unknown>[]) {
    let base: string;
    if (s?.kind === "bot" && typeof s.persona === "string" && Object.hasOwn(PERSONAS, s.persona)) {
      const persona = s.persona as keyof typeof PERSONAS;
      seats.push({ kind: "bot", persona });
      base = PERSONAS[persona].name;
    } else if (s?.kind === "model" && typeof s.model === "string" && modelById(s.model)) {
      const effort = s.effort === "medium" || s.effort === "high" ? s.effort : "low";
      seats.push({ kind: "model", model: s.model, effort });
      base = modelById(s.model)!.label;
    } else if (s?.kind === "human") {
      seats.push({ kind: "human" });
      base = (typeof s.name === "string" && s.name.replace(/[^\p{L}\p{N} _.'-]/gu, "").trim().slice(0, 20)) || "Challenger";
    } else return null;
    let name = base;
    for (let n = 2; names.includes(name); n++) name = `${base} ${["", "", "II", "III", "IV"][n]}`;
    names.push(name);
  }
  const minutes = LENGTHS.find((n) => n === Number(b.minutes)) ?? LENGTHS[0];
  const seed = Number.isFinite(Number(b.seed)) && b.seed !== "" && b.seed !== undefined ? Math.abs(Math.floor(Number(b.seed))) % 1_000_000 : crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const map = MAPS.includes(b.map as MapKind) ? (b.map as MapKind) : MAPS[seed % 3];
  const id = [...crypto.getRandomValues(new Uint8Array(10))].map((v) => "abcdefghijkmnpqrstuvwxyz23456789"[v % 32]).join("");
  return { id, createdAt: Date.now(), setup: { seed, map, timeLimit: minutes * 60, seats: names.map((name) => ({ name })) }, seats };
}

/** What a set of keys opens: the seat its holder plays, and the model seats they may counsel. */
export function holding(config: MatchConfig, keys: string[], held: string[]): { seat: number; mine: number[] } {
  const at = [...new Set(held.slice(0, 8).filter(Boolean).map((k) => keys.indexOf(k)))].filter((i) => i >= 0);
  return { seat: at.find((i) => config.seats[i].kind === "human") ?? -1, mine: at.filter((i) => config.seats[i].kind === "model") };
}

/** Hours of play per day, all matches together. Twelve fit the free allowance and leave a third of it for the owner's other Workers. */
const HOURS = 12;

/** Minutes of play still to be given out today. The arena's own matches leave a quarter of the day to visitors. */
export function minutesLeft(setting: string | undefined, played: number, own = false): number {
  const n = Number(setting?.trim() || HOURS), hours = Number.isFinite(n) && n >= 0 ? n : HOURS;
  return Math.max(0, hours * 60 * (own ? 0.75 : 1) - played);
}

/**
 * The match the arena runs by itself when a visitor finds nothing live. AUTOPLAY unset or "bots" seats
 * the four house bots; a comma list of model ids seats those that have a key, and spends credit.
 */
export function autoplay(setting: string | undefined, usable: (model: string) => boolean): CreateBody | null {
  const say = (setting ?? "bots").trim();
  if (say.toLowerCase() === "off") return null;
  const models = say === "" || say.toLowerCase() === "bots" ? [] : say.split(",").map((s) => s.trim()).filter(usable).slice(0, 4);
  const bots = (Object.keys(PERSONAS) as (keyof typeof PERSONAS)[]).map((persona) => ({ kind: "bot", persona }));
  const turn = Math.floor(Math.random() * 4);
  const seats = [...models.map((model) => ({ kind: "model", model, effort: "low" })), ...bots.map((_, i) => bots[(i + turn) % 4])].slice(0, 4);
  return { seats, minutes: LENGTHS[0] };
}
