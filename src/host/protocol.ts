import type { BotMemory, Persona } from "../agents/bots.ts";
import type { Effort } from "../agents/catalog.ts";
import type { Snapshot } from "../engine/snapshot.ts";
import type { Command, DecisionRecord, GameEvent, MatchSetup } from "../engine/types.ts";

export type SeatConfig =
  | { kind: "bot"; persona: Persona }
  | { kind: "model"; model: string; effort: Effort }
  | { kind: "human" };

/** With the log of decisions, this is all it takes to rebuild a match tick for tick. */
export interface MatchConfig {
  id: string;
  createdAt: number;
  setup: MatchSetup;
  seats: SeatConfig[];
  /** Started by the arena itself, because nothing else was on. */
  auto?: boolean;
  /** Anybody's AI may take over a house's empire while the battle is young. */
  open?: boolean;
  /** The version of the rules it is played by. */
  engine?: number;
}

/**
 * The world at one moment, with the number of decisions already in it. It saves replaying hours of
 * match: only the decisions after `applied` still have to be played.
 */
export interface Moment extends Snapshot { applied: number }
/** What the host itself restarts from. `minds` lets house bots pick up their thread. */
export interface HostSnapshot extends Moment { minds: (BotMemory | null)[] }

/** What a spectator needs to jump to a moment: a world, and the events up to it that are new to them. */
export interface Jump { snapshot: Moment; events: GameEvent[] }

export type Wire =
  | {
      t: "hello"; config: MatchConfig; log: DecisionRecord[]; tick: number; over: boolean; seat: number;
      /** Model seats this connection may counsel. */
      mine: number[];
      /** A recent world to start from instead of the opening. */
      from?: Jump;
      /** Milliseconds until the battle begins, while it is still gathering. */
      waits?: number;
    }
  | { t: "decision"; d: DecisionRecord }
  /** The battle is still gathering and begins in this many milliseconds. */
  | { t: "waits"; ms: number }
  /** The world has reached `tick`; every decision for earlier ticks has been sent. */
  | { t: "clock"; tick: number; thinking: number[]; over: boolean; hash?: number };

export type ClientWire = { t: "command"; commands: Command[] } | { t: "counsel"; player: number; text: string };

export interface AskBody {
  player: number;
  decision: number;
  event: number;
  question: string;
  history: { role: "user" | "assistant"; content: string }[];
}

export interface MatchSummary {
  id: string;
  createdAt: number;
  status: "live" | "over";
  names: string[];
  /** "guest" for an empire played by somebody's own AI. */
  kinds: (SeatConfig["kind"] | "guest")[];
  models: string[];
  map: string;
  minutes: number;
  winner: number;
  reason: string;
  seconds: number;
  renown: number[];
  /** 1 for the winner, 16 for the first of sixteen to fall, 0 while it stands. */
  places: number[];
  engine?: number;
  open?: boolean;
  startsAt?: number;
  /** Seats that free models still hold. */
  hired?: number[];
  auto?: boolean;
  /** When this was written, in wall clock milliseconds. */
  at?: number;
}

/** Match lengths on offer, in minutes. */
export const LENGTHS = [60, 120, 180] as const;
/** A message to one's own model may be this long. */
export const COUNSEL_MAX = 400;
