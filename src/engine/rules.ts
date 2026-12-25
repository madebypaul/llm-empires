import type { BuildingType, Res, Stock, Tech, UnitType } from "./types.ts";

/** Simulation ticks per second. Every duration in the engine is in ticks. */
export const TPS = 5;
/** Width and height of the map in tiles. The starts in map.ts are laid out for this size. */
export const SIZE = 256;
/** Raised whenever the rules change so much that older matches can no longer be replayed. */
export const ENGINE = 2;
/**
 * Raised for smaller changes to how orders are carried out. A match is played to its end, and replayed
 * for ever, by the rules it began with; one without a number began before there were any.
 */
export const RULES = 3;
/** Empires on one map. */
export const MAX_SEATS = 16;
export const ticks = (seconds: number) => Math.round(seconds * TPS);

export const RES: Res[] = ["food", "wood", "stone", "iron", "gold"];
export const stock = (food = 0, wood = 0, stone = 0, iron = 0, gold = 0): Stock => ({ food, wood, stone, iron, gold });

export interface UnitDef {
  label: string; plural: string;
  cost: Stock; time: number;
  hp: number; atk: number; range: number; armor: number;
  speed: number; sight: number; cooldown: number;
  kind: "worker" | "scout" | "thief" | "foot" | "cavalry" | "siege" | "boat";
  from: BuildingType[]; needs?: BuildingType;
  blurb: string;
}

export const UNITS: Record<UnitType, UnitDef> = {
  villager: {
    label: "villager", plural: "villagers", cost: stock(50), time: 35,
    hp: 32, atk: 3, range: 0.9, armor: 0, speed: 0.75, sight: 6, cooldown: 2.6,
    kind: "worker", from: ["camp", "village", "keep"],
    blurb: "Gathers, builds, paves roads and lays chains. Runs for shelter when struck.",
  },
  scout: {
    label: "scout", plural: "scouts", cost: stock(50), time: 35,
    hp: 45, atk: 4, range: 0.9, armor: 0, speed: 1.5, sight: 11, cooldown: 2.6,
    kind: "scout", from: ["camp", "village", "keep"],
    blurb: "Fast eyes. Notices hidden troops and chains from 4 tiles away; everyone else needs 2.",
  },
  thief: {
    label: "thief", plural: "thieves", cost: stock(55, 10), time: 45,
    hp: 36, atk: 4, range: 0.9, armor: 0, speed: 0.95, sight: 7, cooldown: 2.6,
    kind: "thief", from: ["camp", "village", "keep"], needs: "house",
    blurb: "Steals, spies and sets fires. Hard to see even in the open, harder at night, when it also moves a quarter faster.",
  },
  spearman: {
    label: "spearman", plural: "spearmen", cost: stock(45, 25), time: 45,
    hp: 65, atk: 8, range: 1.2, armor: 1, speed: 0.68, sight: 7, cooldown: 2.4,
    kind: "foot", from: ["armory"],
    blurb: "Cheap line infantry. +14 damage to cavalry, and a braced spear wall stops a charge dead.",
  },
  archer: {
    label: "archer", plural: "archers", cost: stock(35, 45), time: 50,
    hp: 40, atk: 9, range: 5.5, armor: 0, speed: 0.72, sight: 8, cooldown: 2.9,
    kind: "foot", from: ["armory"],
    blurb: "Ranged. Vanishes when standing still in forest; the first volley from hiding does double damage. Arrows can glance off armor.",
  },
  knight: {
    label: "knight", plural: "knights", cost: stock(80, 0, 0, 45, 15), time: 75,
    hp: 115, atk: 13, range: 1.1, armor: 3, speed: 1.25, sight: 8, cooldown: 2.4,
    kind: "cavalry", from: ["armory"], needs: "blacksmith",
    blurb: "Heavy cavalry. After 3.5 tiles at the gallop its first blow does 2.4x damage. Slow in forest, ruined by chains, drowns easily.",
  },
  ram: {
    label: "ram", plural: "rams", cost: stock(0, 150, 0, 40), time: 110,
    hp: 180, atk: 48, range: 1.4, armor: 5, speed: 0.42, sight: 5, cooldown: 3.8,
    kind: "siege", from: ["armory"], needs: "blacksmith",
    blurb: "Breaks buildings, ignores soldiers. Needs an escort. Cannot swim.",
  },
  fisher: {
    label: "fishing boat", plural: "fishing boats", cost: stock(0, 60), time: 50,
    hp: 60, atk: 0, range: 0, armor: 0, speed: 0.85, sight: 6, cooldown: 3,
    kind: "boat", from: ["dock"],
    blurb: "Hauls food from the water on its own until sunk.",
  },
  galley: {
    label: "galley", plural: "galleys", cost: stock(0, 130, 0, 30), time: 95,
    hp: 170, atk: 11, range: 5.5, armor: 2, speed: 1.05, sight: 9, cooldown: 2.7,
    kind: "boat", from: ["dock"],
    blurb: "Warship. Controls the water, shells the shore and ferries up to 8 soldiers.",
  },
};

export interface BuildingDef {
  label: string;
  cost: Stock; time: number;
  hp: number; w: number; h: number; sight: number;
  pop?: number; atk?: number; range?: number; needs?: BuildingType;
  blurb: string;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  camp: {
    label: "camp", cost: stock(0, 40), time: 40, hp: 260, w: 2, h: 2, sight: 10, pop: 8,
    blurb: "Tents and a fire, where everyone begins. Takes in resources and trains villagers, scouts and thieves slowly.",
  },
  house: {
    label: "house", cost: stock(0, 30), time: 30, hp: 160, w: 1, h: 1, sight: 3, pop: 4,
    blurb: "Raises the population limit by 4.",
  },
  storehouse: {
    label: "storehouse", cost: stock(0, 60), time: 35, hp: 300, w: 2, h: 2, sight: 6,
    blurb: "Takes in resources. Put one beside a far forest, quarry or mine.",
  },
  farm: {
    label: "farm", cost: stock(0, 60), time: 35, hp: 110, w: 3, h: 3, sight: 3,
    blurb: "Endless food, worked by one villager. Yields little in winter.",
  },
  village: {
    label: "village", cost: stock(0, 130, 60), time: 90, hp: 650, w: 3, h: 3, sight: 8, pop: 10,
    blurb: "Raises the population limit by 10, takes in resources and trains villagers, scouts and thieves at full speed.",
  },
  keep: {
    label: "keep", cost: stock(0, 450, 550, 0, 150), time: 240, hp: 2600, w: 5, h: 5, sight: 11, pop: 16, atk: 9, range: 7.5,
    blurb: "A stronghold: a home that shoots back and is very hard to bring down. Everything a village does, at a great price.",
  },
  market: {
    label: "market", cost: stock(0, 120, 40), time: 70, hp: 380, w: 3, h: 3, sight: 5,
    blurb: "Fewer goods are lost on the road when you trade or send tribute, and you can exchange one resource for another at a loss, gold included.",
  },
  armory: {
    label: "armory", cost: stock(0, 140, 40), time: 75, hp: 700, w: 3, h: 3, sight: 5,
    blurb: "Trains spearmen, archers, knights and rams.",
  },
  blacksmith: {
    label: "blacksmith", cost: stock(0, 120, 60), time: 75, hp: 600, w: 2, h: 2, sight: 4,
    blurb: "Forges mail, plate, bodkin arrows and blades. Needed for knights, rams and chains.",
  },
  hospital: {
    label: "hospital", cost: stock(0, 100, 80), time: 70, hp: 550, w: 3, h: 3, sight: 4,
    blurb: "Heals your units within 6 tiles and rescues about half of the soldiers who fall within 14.",
  },
  tower: {
    label: "watchtower", cost: stock(0, 50, 90), time: 60, hp: 700, w: 1, h: 1, sight: 12, atk: 9, range: 7,
    blurb: "Sees far, shoots, and notices hidden troops within 4 tiles and thieves within 5.",
  },
  dock: {
    label: "dock", cost: stock(0, 100), time: 60, hp: 500, w: 2, h: 2, sight: 7,
    blurb: "Must touch water. Launches fishing boats and galleys.",
  },
};

/** Homes. An empire with none left, and nobody to raise another, is out of the match. */
export const HUBS: BuildingType[] = ["camp", "village", "keep"];
/** Where goods are unloaded, and where thieves look for them. */
export const STORES: BuildingType[] = ["camp", "village", "keep", "storehouse"];

export interface TechDef { label: string; cost: Stock; time: number; needs?: Tech; blurb: string }

export const TECHS: Record<Tech, TechDef> = {
  mail: { label: "mail armor", cost: stock(120, 0, 0, 90), time: 100, blurb: "+2 armor for all soldiers. Plain arrows start to glance off. Heavier in the water." },
  plate: { label: "plate armor", cost: stock(150, 0, 0, 160, 120), time: 160, needs: "mail", blurb: "+2 more armor. Plain arrows mostly glance off. Heavier still in the water." },
  bodkin: { label: "bodkin arrows", cost: stock(0, 100, 0, 75), time: 100, blurb: "Arrows punch through 3 more armor. The answer to mail and plate." },
  blades: { label: "steel blades", cost: stock(90, 0, 0, 80), time: 100, blurb: "+3 damage for spearmen and knights." },
};

/** A camp takes this many times longer to train somebody. */
export const CAMP_SLOW = 1.5;
export const MAX_POP = 90;
export const CHARGE_RUN = 3.5;
export const CHARGE_MULT = 2.4;
export const CHAIN_COST: Stock = stock(0, 0, 0, 8);
export const MAX_CHAINS_PER_ORDER = 6;
export const MAX_PLANS = 6;
export const GALLEY_CAPACITY = 8;
export const CARRY = 10;
/** When a seam is full, villagers look for another one no more than this many tiles farther away. */
export const ROAM = 20;
/** Villagers whose work runs out do not set off on their own for anything farther than this. */
export const TREK = 45;
/** Resource per second per worker. */
export const GATHER = { berries: 0.4, farm: 0.27, wood: 0.34, stone: 0.24, iron: 0.22, gold: 0.18, fish: 0.34 };
/** What a tile near home holds. Deposits farther out hold several times more: see map.ts. */
export const NODE_AMOUNT = { wood: 120, stone: 260, iron: 300, berries: 240, fish: 900, gold: 180 };

export const START_RES: Stock = stock(140);
export const START_VILLAGERS = 6;

/** Food eaten per second by one person. Soldiers eat half as much again. */
export const UPKEEP = { worker: 0.03, soldier: 0.045 };

/**
 * Health and happiness run from 0 to 100 and drift toward what conditions deserve, with jolts from
 * events. Together they set how fast people work and how well they fight.
 */
export const VITALS = {
  start: { health: 80, happiness: 65 },
  /** Below this health people start to die; below this happiness soldiers slip away; below this the town riots. */
  dying: 20, desert: 30, unrest: 15,
  /** Above this happiness, with room to house them, settlers arrive. */
  settlers: 71,
};
export const workRate = (v: { health: number; happiness: number }) => 0.65 + (v.health + v.happiness) * 0.0025;
export const fightRate = (v: { health: number; happiness: number }) => 0.75 + (v.health + v.happiness) * 0.00175;
/** Fighting worth of one healthy soldier, in spearmen. */
export const STRENGTH: Partial<Record<UnitType, number>> = { spearman: 1, archer: 1.1, knight: 2.4, ram: 0.4, galley: 1.8 };

/** Once the last home is gone the people have this many seconds to found another. */
export const HOMELESS_GRACE = 180;

/** A thief carries this much at most, and never more than a share of what is there. Gold first. */
export const THIEF_LOAD = 60;
export const THIEF_SHARE = 0.12;
export const THIEF_WORK = 12;
/** How long what a spy learned stays current, in seconds. */
export const SPY_FOR = 300;
/** Share of a loser's stores carried off when soldiers burn down a place that holds goods. */
export const LOOT: Partial<Record<BuildingType, number>> = { storehouse: 0.15, camp: 0.25, village: 0.2, keep: 0.35 };

/** Offers lapse after this many seconds without an answer. */
export const OFFER_FOR = 240;
export const PACT_MINUTES = { peace: 15, alliance: 30 };
/** Share of goods that survives the road between two empires, by how many of them have a market. */
export const CARRIAGE = [0.75, 0.9, 1];
export const EXCHANGE_RATE = 0.6;

/** Swimming: how much slower than open ground, and the chance to drown on each tile of deep water. */
export const SWIM_COST = 3.5;
export const DROWN: Partial<Record<UnitType, number>> = { villager: 0.05, scout: 0.03, thief: 0.02, spearman: 0.045, archer: 0.03, knight: 0.09 };
export const DROWN_ARMOR = { mail: 0.03, plate: 0.04 };
export const drownChance = (t: UnitType, techs: readonly Tech[]) =>
  (DROWN[t] ?? 0) + (isSoldier(t) ? (techs.includes("mail") ? DROWN_ARMOR.mail : 0) + (techs.includes("plate") ? DROWN_ARMOR.plate : 0) : 0);

// ---------------------------------------------------------------- time

/** A day and a night last 24 minutes, and the night is the short part. Matches begin in the morning. */
export const DAY_TICKS = 24 * 60 * TPS;
/** How far into the day a match begins, and how much of a day and night is day. */
const MORNING = 0.1, DAY = 0.74;
/** Ticks into every 24 minutes at which the sun rises and sets. */
export const SUNRISE = Math.round(DAY_TICKS * (1 - MORNING)), SUNSET = Math.round(DAY_TICKS * (DAY - MORNING));
/** 0 dawn, 0.25 noon, 0.5 dusk, 0.75 midnight. */
export const dayPhase = (tick: number) => {
  const t = (tick / DAY_TICKS + MORNING) % 1;
  return t < DAY ? (t / DAY) * 0.5 : 0.5 + ((t - DAY) / (1 - DAY)) * 0.5;
};
const ease = (v: number) => { const c = Math.max(0, Math.min(1, v)); return c * c * (3 - 2 * c); };
/** 1 in full day, 0 in full night, changing smoothly around dawn and dusk. */
export const daylight = (tick: number) => {
  const p = dayPhase(tick);
  // Distance into the day from the nearer of dawn and dusk; negative at night.
  return ease((p < 0.25 ? p : p < 0.75 ? 0.5 - p : p - 1) / 0.1 + 0.5);
};
export const NIGHT_SIGHT = 0.7;
export const sightAt = (sight: number, light: number) => Math.round(sight * (NIGHT_SIGHT + (1 - NIGHT_SIGHT) * light));

/** Ten minutes at the table are a month in the world, so two hours are a year. */
export const MONTH_TICKS = 10 * 60 * TPS;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Matches begin on the first of March, year 1. `month` counts from 0 for January. */
export const calendar = (tick: number) => {
  const n = 2 + Math.floor(tick / MONTH_TICKS);
  return { month: n % 12, year: 1 + Math.floor(n / 12), day: 1 + Math.floor(((tick % MONTH_TICKS) * 30) / MONTH_TICKS), name: MONTHS[n % 12] };
};
/** 0 start of spring, 1 summer, 2 autumn, 3 winter, and the fractions between. */
export const season = (tick: number) => (tick / MONTH_TICKS / 3) % 4;
/** Share of the usual yield that farms and berry bushes give: half in the depth of winter. */
export const harvest = (tick: number) => {
  const s = season(tick), d = s < 3.5 ? 3.5 - s : s - 3.5;
  return 1 - 0.5 * ease(1.5 - d / 0.5);
};

export const isSoldier = (t: UnitType) => UNITS[t].kind === "foot" || UNITS[t].kind === "cavalry";
export const isMilitary = (t: UnitType) => isSoldier(t) || t === "ram" || t === "galley";
export const isBoat = (t: UnitType) => UNITS[t].kind === "boat";

export const VALUE: Stock = stock(1, 1, 1.2, 1.5, 2);
export const worth = (s: Partial<Stock>) => RES.reduce((n, r) => n + (s[r] ?? 0) * VALUE[r], 0);

/** Chance that an arrow with the given penetration glances off armor. */
export const glanceChance = (armor: number, pen: number) => Math.max(0, Math.min(0.8, (armor - pen) * 0.17));
