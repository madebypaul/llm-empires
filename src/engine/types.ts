/**
 * The world is plain data: numbers, strings, arrays and typed arrays only, so it can be
 * structured-cloned into keyframes, hashed for desync checks and rebuilt from a command log.
 */

export type Res = "food" | "wood" | "stone" | "iron";
export type Stock = Record<Res, number>;

export type UnitType =
  | "villager" | "scout" | "spearman" | "archer" | "knight" | "ram" | "fisher" | "galley";
export type BuildingType =
  | "keep" | "village" | "farm" | "armory" | "blacksmith" | "hospital" | "tower" | "dock";
export type Tech = "mail" | "plate" | "bodkin" | "blades";

/** Terrain codes stored one byte per tile. */
export const T = { grass: 0, tall: 1, forest: 2, hill: 3, mountain: 4, water: 5, ford: 6 } as const;
/** Resource node codes stored one byte per tile. */
export const N = { none: 0, wood: 1, stone: 2, iron: 3, berries: 4, fish: 5 } as const;

export type MapKind = "riverlands" | "lakeland" | "highlands";

export interface SeatInfo {
  /** Display name, unique within a match. */
  name: string;
}

export interface MatchSetup {
  seed: number;
  map: MapKind;
  /** Match length in simulated seconds. Highest renown wins when the bell rings. */
  timeLimit: number;
  seats: SeatInfo[];
}

export type Order =
  | { k: "idle" }
  | { k: "move"; x: number; y: number }
  | { k: "gather"; res: Res; tile: number; farm: number; back: boolean; nx: number; ny: number }
  | { k: "fish"; tile: number; back: boolean }
  | { k: "build"; id: number }
  | { k: "pave"; tiles: number[]; left: number }
  | { k: "lay"; tiles: number[]; left: number }
  | { k: "attack"; x: number; y: number; target: number; arrived: boolean }
  | { k: "guard"; x: number; y: number }
  | { k: "ambush"; x: number; y: number; r: number; group: number; sprung: number }
  | { k: "retreat"; x: number; y: number }
  | { k: "board"; boat: number; x: number; y: number }
  | {
      k: "ferry"; phase: "load" | "sail"; load: number; land: number; since: number;
      expect: number[]; x: number; y: number;
    };

export interface Unit {
  id: number;
  type: UnitType;
  owner: number;
  x: number; y: number;
  /** Position one tick ago, for render interpolation. */
  px: number; py: number;
  /** 1 facing right, -1 facing left. */
  face: number;
  hp: number;
  cd: number;
  stun: number;
  order: Order;
  /** The decision that gave this unit its current order (0 = none, acting on instinct). */
  dec: number;
  path: number[];
  target: number;
  carry: number;
  carryRes: Res | "";
  hidden: boolean;
  /** Tick until which this unit gave its position away (it attacked or was hit). */
  loud: number;
  still: number;
  /** Distance galloped without stopping; a knight past CHARGE_RUN lands a charge. */
  run: number;
  flee: number;
  aboard: number;
  squad: string;
  /** Tile the current path leads to, and the earliest tick to search again. */
  goal: number;
  repath: number;
  /** Resource a villager goes back to after a building job. */
  job: Res | "";
}

export interface Building {
  id: number;
  type: BuildingType;
  owner: number;
  x: number; y: number;
  w: number; h: number;
  hp: number;
  /** Construction work done, in worker-ticks; complete when done === need. */
  done: number;
  need: number;
  queue: { unit: UnitType; left: number; dec: number }[];
  research: { tech: Tech; left: number; dec: number } | null;
  rx: number; ry: number;
  cd: number;
  dec: number;
  hit: number;
  hitBy: number;
}

export interface Trap {
  id: number;
  owner: number;
  tile: number;
  tick: number;
  dec: number;
  event: number;
  /** Bitmask of rivals who have noticed it. */
  known: number;
}

export type Condition =
  | { if: "enemy_near"; x: number; y: number; r?: number; unit?: UnitType | "any"; count?: number }
  | { if: "attacked" }
  | { if: "have"; food?: number; wood?: number; stone?: number; iron?: number }
  | { if: "built"; building: BuildingType }
  | { if: "researched"; tech: Tech }
  | { if: "time"; at: number };

export type BasicCommand =
  | { do: "gather"; units: string[]; resource: Res; x?: number; y?: number }
  | { do: "build"; building: BuildingType; x: number; y: number; units?: string[] }
  | { do: "road"; x: number; y: number; x2: number; y2: number; units?: string[] }
  | { do: "repair"; building: number; units?: string[] }
  | { do: "train"; unit: UnitType; count?: number; x?: number; y?: number }
  | { do: "research"; tech: Tech }
  | { do: "move"; units: string[]; x: number; y: number }
  | { do: "attack"; units: string[]; x: number; y: number }
  | { do: "guard"; units: string[]; x: number; y: number }
  | { do: "ambush"; units: string[]; x: number; y: number; trigger?: number }
  | { do: "retreat"; units: string[] }
  | { do: "chains"; x: number; y: number; x2?: number; y2?: number; units?: string[] }
  | { do: "ferry"; units: string[]; x: number; y: number }
  | { do: "squad"; units: string[]; name: string }
  | { do: "say"; text: string };

export type Command =
  | BasicCommand
  | { do: "plan"; name: string; when: Condition; then: BasicCommand[] }
  | { do: "cancel_plan"; name: string };

export interface Plan {
  name: string;
  when: Condition;
  then: BasicCommand[];
  dec: number;
  event: number;
  tick: number;
}

export interface Sighting {
  id: number; type: BuildingType; owner: number; x: number; y: number; tick: number;
}

export interface Player {
  id: number;
  name: string;
  alive: boolean;
  res: Stock;
  techs: Tech[];
  plans: Plan[];
  /** Remembered rival buildings, updated only while in sight. */
  known: Sighting[];
  /** Tick a rival's army was last reported, per rival, and the event that reported it. */
  spotted: number[];
  spotEvent: number[];
  techEvent: Partial<Record<Tech, number>>;
  raidedAt: number;
  savedAt: number;
  gathered: Stock;
  kills: number;
  losses: number;
  razed: number;
  /** Value of enemy units and buildings destroyed. */
  plunder: number;
  mustered: number;
  hurt: number;
  /** Renown sampled every five seconds for the standings graph. */
  history: number[];
}

export interface Battle {
  id: number;
  start: number;
  last: number;
  x: number; y: number;
  sides: number[];
  fighters: number[];
  /** Soldiers each side has committed so far. */
  force: Record<number, number>;
  /** Losses per side, by unit type. */
  lost: Record<number, Partial<Record<UnitType, number>>>;
  lostValue: Record<number, number>;
  glances: Record<number, number>;
  charges: number;
  started: number;
  place: string;
  nth: number;
  causes: number[];
  decs: number[];
}

export type EventType =
  | "begin" | "built" | "founded" | "road" | "muster" | "research" | "spotted"
  | "ambush_set" | "ambush_sprung" | "chains_laid" | "chains_sprung" | "charge" | "glance"
  | "battle" | "battle_end" | "raid" | "razed" | "launched" | "landed" | "saved"
  | "plan_set" | "plan_fired" | "say" | "meanwhile" | "fallen" | "victory";

export interface GameEvent {
  id: number;
  tick: number;
  type: EventType;
  owner: number;
  other: number;
  x: number; y: number;
  /** 1 routine, 2 notable, 3 decisive. */
  weight: 1 | 2 | 3;
  causes: number[];
  decs: number[];
  /** Plain JSON. Events never change once raised, so replay keyframes can share them. */
  data: Record<string, any>;
}

/** Short-lived effects used only for drawing. */
export interface Fx {
  k: "arrow" | "clang" | "hit" | "chain" | "dust" | "heal" | "fall";
  tick: number;
  x: number; y: number; x2: number; y2: number;
  owner: number;
}

export interface Place {
  name: string;
  kind: "forest" | "reeds" | "hill" | "ford" | "lake" | "isle";
  x: number; y: number;
  size: number;
}

export interface World {
  tick: number;
  rng: number;
  nextId: number;
  setup: MatchSetup;
  starts: { x: number; y: number }[];
  terrain: Uint8Array;
  node: Uint8Array;
  amount: Uint16Array;
  road: Uint8Array;
  block: Uint8Array;
  places: Place[];
  battleNames: Record<string, number>;
  players: Player[];
  units: Unit[];
  buildings: Building[];
  traps: Trap[];
  battles: Battle[];
  /** Ambush parties by group id: the events raised when they hid and when they struck. */
  groups: Record<number, { set: number; sprung: number }>;
  /** Per player: 0 unexplored, 1 explored, 2 in sight. */
  vis: Uint8Array[];
  fx: Fx[];
  events: GameEvent[];
  over: { winner: number; reason: "conquest" | "renown"; tick: number } | null;
}

/** One player's answer at one moment: the unit of transparency in this game. */
export interface DecisionRecord {
  id: number;
  player: number;
  /** Tick of the observation the player was looking at. */
  seen: number;
  /** Tick the commands took effect; the clock ran between the two. */
  tick: number;
  latencyMs: number;
  /** What the player says it is trying to do. */
  intent: string;
  /** What it predicts will happen. */
  expect: string;
  /** Its reasoning, in the words it chose for spectators. */
  thoughts: string;
  /** The provider's summary of the model's private thinking, when there is one. */
  thinking?: string;
  commands: Command[];
  notes?: string;
  tokensIn?: number;
  tokensOut?: number;
  error?: string;
}
