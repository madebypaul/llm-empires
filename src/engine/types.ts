/**
 * The world is plain data: numbers, strings, arrays and typed arrays only, so it can be
 * structured-cloned into keyframes, hashed for desync checks and rebuilt from a command log.
 */

export type Res = "food" | "wood" | "stone" | "iron" | "gold";
export type Stock = Record<Res, number>;

export type UnitType =
  | "villager" | "scout" | "thief" | "spearman" | "archer" | "knight" | "ram" | "fisher" | "galley";
export type BuildingType =
  | "camp" | "house" | "storehouse" | "farm" | "village" | "keep" | "market"
  | "armory" | "blacksmith" | "hospital" | "tower" | "dock";
export type Tech = "mail" | "plate" | "bodkin" | "blades";

/** Terrain codes stored one byte per tile. */
export const T = { grass: 0, tall: 1, forest: 2, hill: 3, mountain: 4, water: 5, ford: 6 } as const;
/** Resource node codes stored one byte per tile. */
export const N = { none: 0, wood: 1, stone: 2, iron: 3, berries: 4, fish: 5, gold: 6 } as const;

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
  /** See RULES. */
  rules?: number;
}

export type Order =
  | { k: "idle" }
  | { k: "move"; x: number; y: number; swim: number }
  | { k: "gather"; res: Res; tile: number; farm: number; back: boolean; nx: number; ny: number }
  | { k: "fish"; tile: number; back: boolean }
  | { k: "build"; id: number }
  | { k: "pave"; tiles: number[]; left: number }
  | { k: "lay"; tiles: number[]; left: number }
  | { k: "attack"; x: number; y: number; target: number; arrived: boolean; swim: number }
  | { k: "guard"; x: number; y: number }
  | { k: "ambush"; x: number; y: number; r: number; group: number; sprung: number }
  | { k: "retreat"; x: number; y: number; swim: number }
  /** A thief's errand: go to a rival's building, work unseen for a while, come home. */
  | { k: "steal" | "spy" | "sabotage"; to: number; id: number; left: number; seen: boolean; home: boolean; swim: number }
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
  /** Stolen goods, which count for nobody until they reach the thief's home. */
  loot: { goods: Stock; from: number; event: number } | null;
  /** The event of the last river it swam, and the last tile of deep water it entered. */
  swam: number;
  wet: number;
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
  /** Set on fire: burns until the tick `until` or until repaired. */
  fire: { until: number; by: number; dec: number; event: number; seen: boolean } | null;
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
  | { if: "have"; food?: number; wood?: number; stone?: number; iron?: number; gold?: number }
  | { if: "built"; building: BuildingType }
  | { if: "researched"; tech: Tech }
  | { if: "time"; at: number };

export type BasicCommand =
  | { do: "gather"; units: string[]; resource: Res; x?: number; y?: number }
  | { do: "build"; building: BuildingType; x: number; y: number; units?: string[] }
  | { do: "road"; x: number; y: number; x2: number; y2: number; units?: string[] }
  | { do: "repair"; building: number; units?: string[] }
  | { do: "train"; unit: UnitType; count?: number; x?: number; y?: number; building?: number }
  | { do: "research"; tech: Tech }
  | { do: "move"; units: string[]; x: number; y: number; swim?: boolean }
  | { do: "attack"; units: string[]; x: number; y: number; swim?: boolean }
  | { do: "guard"; units: string[]; x: number; y: number }
  | { do: "ambush"; units: string[]; x: number; y: number; trigger?: number }
  | { do: "retreat"; units: string[]; swim?: boolean }
  | { do: "chains"; x: number; y: number; x2?: number; y2?: number; units?: string[] }
  | { do: "ferry"; units: string[]; x: number; y: number }
  | { do: "squad"; units: string[]; name: string }
  /** `to` is a rival's name for a private message; without it everyone hears. `reply` is the event id of the message it answers. */
  | { do: "say"; text: string; to?: string; reply?: number }
  | { do: "offer"; to: string; kind: OfferKind; minutes?: number; give?: Partial<Stock>; want?: Partial<Stock>; text?: string }
  | { do: "answer"; offer: number; accept: boolean; text?: string }
  | { do: "break"; with: string; text?: string }
  | ({ do: "tribute"; to: string } & Partial<Stock>)
  /** At a market: one resource for another, at a loss. */
  | { do: "exchange"; give: Res; amount: number; want: Res }
  | { do: "path"; name: string; why: string }
  | { do: "steal"; units: string[]; to: string; x?: number; y?: number; swim?: boolean }
  | { do: "spy"; units: string[]; to: string }
  | { do: "sabotage"; units: string[]; x: number; y: number };

export type PactKind = "peace" | "alliance";
export type OfferKind = PactKind | "trade";

export type Command =
  | BasicCommand
  | { do: "plan"; name: string; when: Condition; then: BasicCommand[] }
  | { do: "cancel_plan"; name: string }
  /** From the person who seated a model, and the model's answer to them. Written by the host, never by a player. */
  | { do: "counsel"; text: string }
  /** Somebody's own AI takes this empire over from the house, under its own name. */
  | { do: "enter"; name: string; ai: string }
  | { do: "reply"; text: string };

export interface Pact { a: number; b: number; kind: PactKind; since: number; until: number; event: number }

export interface Offer {
  id: number; from: number; to: number; kind: OfferKind;
  /** What `from` hands over and what it asks for, on acceptance. */
  give: Stock; want: Stock;
  minutes: number; text: string; tick: number; event: number;
}

/** A pact somebody walked out of, kept so that what follows can be traced to it. */
export interface Breach { by: number; against: number; kind: PactKind; tick: number; event: number; grounds: boolean; answered: boolean }

/** One party swimming one stretch of deep water. */
export interface Crossing { id: number; owner: number; dec: number; tick: number; last: number; event: number; count: Record<string, number>; drowned: Record<string, number>; x: number; y: number }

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

/** health and happiness 0 to 100; wealth is the stores in gold; power is army, walls and forge work. */
export interface Vitals { health: number; happiness: number; wealth: number; power: number }
export interface Mood { tick: number; stat: "health" | "happiness"; delta: number; why: string; event: number; key: string; n: number }
export type Track = Record<"renown" | "health" | "happiness" | "wealth" | "power" | "people", number[]>;

export interface Player {
  id: number;
  name: string;
  alive: boolean;
  /** Where it finished: 16 for the first of sixteen to fall, 1 for the winner, 0 while it stands. */
  place: number;
  /** The AI playing this empire, when somebody has brought one. */
  guest: string;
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
  /** Per rival: tick of the last blow taken from them, and tick they were last seen wronging us. */
  hurtBy: number[];
  wronged: number[];
  /** Pacts this empire broke without grounds. Everyone can see the number. */
  broken: number;
  /** The way of playing this empire has said it is following. */
  path: { name: string; why: string; tick: number } | null;
  /** What it last said it was trying to do. A spy can find this out. */
  intent: string;
  /** Rivals a spy has reported on, and until when that report is current. */
  intel: { of: number; until: number; event: number }[];
  /** Latest advice from the person who seated this model. */
  counsel: { text: string; tick: number; event: number; done: boolean }[];
  /** Ticks without food, and the event that began the present hunger. */
  hungry: number;
  hungerEvent: number;
  /** Tick the last home was lost, or 0, and who brought it down. */
  homeless: number;
  ruin: { by: number; event: number };
  /** Tick each rival's people or buildings were last in sight, or -9999. */
  met: number[];
  vitals: Vitals;
  /** The latest changes of more than a few points, with the reason. */
  moods: Mood[];
  /** Drift not yet explained in `moods`, and what is behind it. */
  drift: { health: number; happiness: number };
  /** One sample every ten seconds, for live graphs. */
  track: Track;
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
  | "plan_set" | "plan_fired" | "say" | "meanwhile" | "fallen" | "victory"
  | "dusk" | "dawn" | "hunger" | "homeless" | "path"
  | "offer" | "declined" | "pact" | "pact_broken" | "pact_over" | "trade" | "tribute"
  | "theft" | "caught" | "looted" | "spied" | "sabotage"
  | "crossing" | "drowned" | "unrest" | "settlers"
  | "counsel" | "reply"
  | "blight" | "withered" | "moved" | "entered";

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
  k: "arrow" | "clang" | "hit" | "chain" | "dust" | "heal" | "fall" | "fire" | "splash";
  tick: number;
  x: number; y: number; x2: number; y2: number;
  owner: number;
}

export interface Place {
  name: string;
  kind: "forest" | "reeds" | "hill" | "ford" | "lake" | "isle" | "mountain" | "river";
  x: number; y: number;
  size: number;
}

export interface Circle { x: number; y: number; r: number }
/** One closing of the blight: when it is announced, starts and ends, and the ring that is left. */
export interface Stage extends Circle { told: number; from: number; to: number }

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
  /** The rings of living land, decided at the start and announced one at a time. */
  blight: Stage[];
  battleNames: Record<string, number>;
  players: Player[];
  units: Unit[];
  buildings: Building[];
  traps: Trap[];
  battles: Battle[];
  /** Ambush parties by group id: the events raised when they hid and when they struck. */
  groups: Record<number, { set: number; sprung: number }>;
  pacts: Pact[];
  offers: Offer[];
  breaches: Breach[];
  crossings: Crossing[];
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
  /**
   * Set when this came from somebody other than the player: the person who seated the model, the
   * steward who minds an empire whose AI has gone quiet, or the herald who lets a new AI in.
   */
  by?: "commander" | "steward" | "herald";
  /** Tick of the observation the player was looking at. */
  seen: number;
  /** Tick the commands took effect; the clock ran between the two. */
  tick: number;
  latencyMs: number;
  /** What the player says it is trying to do. */
  intent: string;
  /** What it predicts will happen. */
  expect: string;
  /** What it means to do next, what that waits for and when, for whoever asks. */
  plan?: string;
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
