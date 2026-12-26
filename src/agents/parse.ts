import { z } from "zod";
import { BUILDINGS, RES, TECHS, UNITS } from "../engine/rules.ts";
import type { BasicCommand, BuildingType, Command, Res, Tech, UnitType } from "../engine/types.ts";

const keys = <T extends string>(o: Record<T, unknown>) => Object.keys(o) as [T, ...T[]];
const lower = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);
const coord = z.coerce.number().finite();
const opt = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v === null || v === "" ? undefined : v), s.optional());
const sel = z.preprocess(
  (v) => (Array.isArray(v) ? v : v === undefined || v === null ? undefined : [v]),
  z.array(z.union([z.string(), z.number()]).transform(String)).max(60),
);
const unit = z.preprocess((v) => {
  const s = lower(v);
  return typeof s === "string" ? (keys(UNITS).find((k) => k === s || `${k}s` === s || UNITS[k].plural === s || UNITS[k].label === s) ?? s) : s;
}, z.enum(keys<UnitType>(UNITS)));
const building = z.preprocess((v) => {
  const s = lower(v);
  return s === "watchtower" ? "tower" : s;
}, z.enum(keys<BuildingType>(BUILDINGS)));
const tech = z.preprocess(lower, z.enum(keys<Tech>(TECHS)));
const resource = z.preprocess(lower, z.enum(RES as [Res, ...Res[]]));
const at = { x: coord, y: coord };
const yes = z.preprocess((v) => (typeof v === "string" ? /^(true|yes|y|1|accept)$/i.test(v.trim()) : v), z.boolean());
const swim = opt(yes);
const number = z.preprocess((v) => (typeof v === "string" ? v.replace("#", "") : v), z.coerce.number());
const words = opt(z.string().max(400));
const amount = opt(z.coerce.number().nonnegative());
const amounts = { food: amount, wood: amount, stone: amount, iron: amount, gold: amount };
const goods = opt(z.object(amounts));
const rival = z.string().max(60);

const basic = z.discriminatedUnion("do", [
  z.object({ do: z.literal("gather"), units: sel, resource, x: opt(coord), y: opt(coord) }),
  z.object({ do: z.literal("build"), building, ...at, units: opt(sel) }),
  z.object({ do: z.literal("road"), ...at, x2: coord, y2: coord, units: opt(sel) }),
  z.object({ do: z.literal("repair"), building: number, units: opt(sel) }),
  z.object({ do: z.literal("train"), unit, count: opt(z.coerce.number()), x: opt(coord), y: opt(coord), building: opt(number) }),
  z.object({ do: z.literal("research"), tech }),
  z.object({ do: z.literal("move"), units: sel, ...at, swim }),
  z.object({ do: z.literal("attack"), units: sel, ...at, swim }),
  z.object({ do: z.literal("guard"), units: sel, ...at }),
  z.object({ do: z.literal("ambush"), units: sel, ...at, trigger: opt(z.coerce.number()) }),
  z.object({ do: z.literal("retreat"), units: sel, swim }),
  z.object({ do: z.literal("chains"), ...at, x2: opt(coord), y2: opt(coord), units: opt(sel) }),
  z.object({ do: z.literal("ferry"), units: sel, ...at }),
  z.object({ do: z.literal("squad"), units: sel, name: z.string().max(40) }),
  z.object({ do: z.literal("say"), text: z.string().max(400), to: opt(rival), reply: opt(number) }),
  z.object({ do: z.literal("offer"), to: rival, kind: z.preprocess(lower, z.enum(["peace", "alliance", "trade"])), minutes: opt(z.coerce.number()), give: goods, want: goods, text: words }),
  z.object({ do: z.literal("answer"), offer: number, accept: yes, text: words }),
  z.object({ do: z.literal("break"), with: rival, text: words }),
  z.object({ do: z.literal("tribute"), to: rival, ...amounts }),
  z.object({ do: z.literal("exchange"), give: resource, amount: z.coerce.number(), want: resource }),
  z.object({ do: z.literal("path"), name: z.string().max(60), why: z.string().max(400).default("") }),
  z.object({ do: z.literal("steal"), units: sel, to: rival, x: opt(coord), y: opt(coord), swim }),
  z.object({ do: z.literal("spy"), units: sel, to: rival }),
  z.object({ do: z.literal("sabotage"), units: sel, ...at }),
]);

const condition = z.discriminatedUnion("if", [
  z.object({ if: z.literal("enemy_near"), ...at, r: opt(z.coerce.number()), unit: opt(z.preprocess((v) => (lower(v) === "any" ? "any" : v), z.union([z.literal("any"), unit]))), count: opt(z.coerce.number()) }),
  z.object({ if: z.literal("attacked") }),
  z.object({ if: z.literal("have"), food: opt(z.coerce.number()), wood: opt(z.coerce.number()), stone: opt(z.coerce.number()), iron: opt(z.coerce.number()), gold: opt(z.coerce.number()) }),
  z.object({ if: z.literal("built"), building }),
  z.object({ if: z.literal("researched"), tech }),
  z.object({ if: z.literal("time"), at: z.coerce.number() }),
]);

const command = z.union([
  basic,
  z.object({ do: z.literal("plan"), name: z.string().max(60), when: condition, then: z.array(basic).min(1).max(8) }),
  z.object({ do: z.literal("cancel_plan"), name: z.string().max(60) }),
]);

export interface ParsedReply {
  reasoning: string;
  intent: string;
  expect: string;
  /** Its next move, what that waits for, and when. */
  plan: string;
  notes: string;
  /** The answer to its commander, when counsel was waiting. */
  reply: string;
  commands: Command[];
  /** One line per command that could not be understood, fed back to the player. */
  rejected: string[];
}

/** Validate commands one by one: a typo in one order must not lose the others. */
export function parseCommands(raw: unknown): { commands: Command[]; rejected: string[] } {
  const commands: Command[] = [], rejected: string[] = [];
  for (const c of Array.isArray(raw) ? raw.slice(0, 24) : []) {
    const r = command.safeParse(c);
    if (r.success) commands.push(r.data as Command | BasicCommand);
    else {
      const issue = r.error.issues[0];
      rejected.push(`${String((c as { do?: unknown })?.do ?? "command")} was not understood: ${issue.path.join(".") || "shape"}, ${issue.message}`.slice(0, 200));
    }
  }
  return { commands, rejected };
}

/** End of the balanced object that opens at `start`, or -1. */
function closing(text: string, start: number): number {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = inStr; continue; }
    if (ch === '"') inStr = !inStr;
    if (inStr) continue;
    if (ch === "{") depth++;
    if (ch === "}" && --depth === 0) return i;
  }
  return -1;
}

/** Find the answer object in a reply that may be fenced, chatty or cut short. */
export function extractJson(text: string): unknown {
  let cut = false;
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    const end = closing(text, start);
    if (end < 0) { cut = true; continue; }
    try {
      const o = JSON.parse(text.slice(start, end + 1)) as object;
      // A reply cut short still holds complete inner objects; only the whole answer will do.
      if ("commands" in o || "intent" in o) return o;
    } catch { /* braces in prose: keep looking */ }
  }
  throw new Error(cut ? "The reply was cut off before its JSON object closed" : "The reply held no JSON object");
}

export const parseReply = (text: string): ParsedReply => readReply(extractJson(text) as Record<string, unknown>);

export function readReply(o: Record<string, unknown>): ParsedReply {
  const s = (k: string, n: number) => (typeof o[k] === "string" ? (o[k] as string).trim().slice(0, n) : "");
  return { reasoning: s("reasoning", 1400), intent: s("intent", 160), expect: s("expect", 240), plan: s("plan", 280), notes: s("notes", 900), reply: s("reply", 600), ...parseCommands(o.commands) };
}
