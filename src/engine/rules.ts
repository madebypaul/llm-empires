import type { BuildingType, Res, Stock, Tech, UnitType } from "./types.ts";

/** Simulation ticks per second. Every duration in the engine is in ticks. */
export const TPS = 5;
export const SIZE = 64;
export const ticks = (seconds: number) => Math.round(seconds * TPS);

export const RES: Res[] = ["food", "wood", "stone", "iron"];
export const stock = (food = 0, wood = 0, stone = 0, iron = 0): Stock => ({ food, wood, stone, iron });

export interface UnitDef {
  label: string; plural: string;
  cost: Stock; time: number;
  hp: number; atk: number; range: number; armor: number;
  speed: number; sight: number; cooldown: number;
  kind: "worker" | "scout" | "foot" | "cavalry" | "siege" | "boat";
  from: BuildingType[]; needs?: BuildingType;
  blurb: string;
}

export const UNITS: Record<UnitType, UnitDef> = {
  villager: {
    label: "villager", plural: "villagers", cost: stock(50), time: 9,
    hp: 32, atk: 3, range: 0.9, armor: 0, speed: 1.35, sight: 5, cooldown: 1.6,
    kind: "worker", from: ["keep", "village"],
    blurb: "Gathers, builds, paves roads and lays chains. Runs for shelter when struck.",
  },
  scout: {
    label: "scout", plural: "scouts", cost: stock(40), time: 7,
    hp: 45, atk: 4, range: 0.9, armor: 0, speed: 2.7, sight: 9, cooldown: 1.6,
    kind: "scout", from: ["keep"],
    blurb: "Fast eyes. Notices hidden troops and chains from 4 tiles away; everyone else needs 2.",
  },
  spearman: {
    label: "spearman", plural: "spearmen", cost: stock(45, 25), time: 9,
    hp: 65, atk: 8, range: 1.2, armor: 1, speed: 1.25, sight: 6, cooldown: 1.5,
    kind: "foot", from: ["armory"],
    blurb: "Cheap line infantry. +14 damage to cavalry, and a braced spear wall stops a charge dead.",
  },
  archer: {
    label: "archer", plural: "archers", cost: stock(35, 45), time: 10,
    hp: 40, atk: 9, range: 5.5, armor: 0, speed: 1.3, sight: 7, cooldown: 1.8,
    kind: "foot", from: ["armory"],
    blurb: "Ranged. Vanishes when standing still in forest; the first volley from hiding does double damage. Arrows can glance off armor.",
  },
  knight: {
    label: "knight", plural: "knights", cost: stock(65, 0, 0, 50), time: 14,
    hp: 115, atk: 13, range: 1.1, armor: 3, speed: 2.3, sight: 7, cooldown: 1.5,
    kind: "cavalry", from: ["armory"], needs: "blacksmith",
    blurb: "Heavy cavalry. After 3.5 tiles at the gallop its first blow does 2.4x damage. Slow in forest, ruined by chains.",
  },
  ram: {
    label: "ram", plural: "rams", cost: stock(0, 130, 0, 30), time: 18,
    hp: 180, atk: 48, range: 1.4, armor: 5, speed: 0.8, sight: 4, cooldown: 2.4,
    kind: "siege", from: ["armory"], needs: "blacksmith",
    blurb: "Breaks buildings, ignores soldiers. Needs an escort.",
  },
  fisher: {
    label: "fishing boat", plural: "fishing boats", cost: stock(0, 60), time: 10,
    hp: 60, atk: 0, range: 0, armor: 0, speed: 1.6, sight: 5, cooldown: 2,
    kind: "boat", from: ["dock"],
    blurb: "Hauls food from the lake on its own until sunk.",
  },
  galley: {
    label: "galley", plural: "galleys", cost: stock(0, 110, 0, 20), time: 16,
    hp: 170, atk: 11, range: 5.5, armor: 2, speed: 2, sight: 8, cooldown: 1.7,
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
  keep: {
    label: "keep", cost: stock(0, 400, 400), time: 90, hp: 950, w: 3, h: 3, sight: 9, pop: 12, atk: 9, range: 6.5,
    blurb: "Your seat of power. Lose it and you are out of the match.",
  },
  village: {
    label: "village", cost: stock(0, 80, 20), time: 18, hp: 300, w: 2, h: 2, sight: 6, pop: 8,
    blurb: "Raises the population limit by 8, takes in resources and trains villagers.",
  },
  farm: {
    label: "farm", cost: stock(0, 50), time: 8, hp: 110, w: 2, h: 2, sight: 3,
    blurb: "Endless food, worked by one villager.",
  },
  armory: {
    label: "armory", cost: stock(0, 120, 30), time: 20, hp: 420, w: 2, h: 2, sight: 5,
    blurb: "Trains spearmen, archers, knights and rams.",
  },
  blacksmith: {
    label: "blacksmith", cost: stock(0, 100, 50), time: 20, hp: 380, w: 2, h: 2, sight: 4,
    blurb: "Forges mail, plate, bodkin arrows and blades. Needed for knights, rams and chains.",
  },
  hospital: {
    label: "hospital", cost: stock(0, 80, 60), time: 18, hp: 320, w: 2, h: 2, sight: 4,
    blurb: "Heals your units within 6 tiles and rescues about half of the soldiers who fall within 14.",
  },
  tower: {
    label: "watchtower", cost: stock(0, 40, 70), time: 15, hp: 380, w: 1, h: 1, sight: 10, atk: 9, range: 7,
    blurb: "Sees far, shoots, and notices hidden troops within 4 tiles.",
  },
  dock: {
    label: "dock", cost: stock(0, 90), time: 15, hp: 320, w: 2, h: 2, sight: 6,
    blurb: "Must touch water. Launches fishing boats and galleys.",
  },
};

export interface TechDef { label: string; cost: Stock; time: number; needs?: Tech; blurb: string }

export const TECHS: Record<Tech, TechDef> = {
  mail: { label: "mail armor", cost: stock(80, 0, 0, 60), time: 22, blurb: "+2 armor for all soldiers. Plain arrows start to glance off." },
  plate: { label: "plate armor", cost: stock(140, 0, 0, 120), time: 35, needs: "mail", blurb: "+2 more armor. Plain arrows mostly glance off." },
  bodkin: { label: "bodkin arrows", cost: stock(0, 70, 0, 50), time: 22, blurb: "Arrows punch through 3 more armor. The answer to mail and plate." },
  blades: { label: "steel blades", cost: stock(60, 0, 0, 55), time: 22, blurb: "+3 damage for spearmen and knights." },
};

export const MAX_POP = 60;
export const CHARGE_RUN = 3.5;
export const CHARGE_MULT = 2.4;
export const CHAIN_COST: Stock = stock(0, 0, 0, 8);
export const MAX_CHAINS_PER_ORDER = 6;
export const MAX_PLANS = 6;
export const GALLEY_CAPACITY = 8;
export const CARRY = 10;
/** Resource per second per worker. */
export const GATHER = { berries: 1.35, farm: 1.05, wood: 1.15, stone: 0.95, iron: 0.9, fish: 1.15 };
export const NODE_AMOUNT = { wood: 90, stone: 280, iron: 320, berries: 190, fish: 400 };

export const START_RES: Stock = stock(250, 260, 90, 0);

export const isSoldier = (t: UnitType) => UNITS[t].kind === "foot" || UNITS[t].kind === "cavalry";
export const isMilitary = (t: UnitType) => isSoldier(t) || t === "ram" || t === "galley";
export const isBoat = (t: UnitType) => UNITS[t].kind === "boat";

export const worth = (s: Stock) => s.food + s.wood + s.stone * 1.2 + s.iron * 1.5;

/** Chance that an arrow with the given penetration glances off armor. */
export const glanceChance = (armor: number, pen: number) => Math.max(0, Math.min(0.8, (armor - pen) * 0.17));
