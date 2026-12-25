import type { Persona } from "../agents/bots.ts";
import type { Effort } from "../agents/catalog.ts";
import type { Command, DecisionRecord, MatchSetup } from "../engine/types.ts";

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
}

export type Wire =
  | { t: "hello"; config: MatchConfig; log: DecisionRecord[]; tick: number; over: boolean; seat: number }
  | { t: "decision"; d: DecisionRecord }
  /** The world has reached `tick`; every decision for earlier ticks has been sent. */
  | { t: "clock"; tick: number; thinking: number[]; over: boolean; hash?: number };

export type ClientWire = { t: "command"; commands: Command[] };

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
  kinds: SeatConfig["kind"][];
  models: string[];
  map: string;
  minutes: number;
  winner: number;
  reason: string;
  seconds: number;
  renown: number[];
}
