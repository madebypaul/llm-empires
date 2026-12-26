import { a as an, force } from "../engine/chronicle.ts";
import {
  BUILDINGS, GATHER, HUBS, MAX_POP, RES, SIZE, STORES, TECHS, UNITS, UPKEEP, isMilitary, isSoldier, stock,
} from "../engine/rules.ts";
import { T, type BuildingType, type Command, type Res, type Stock, type Tech, type UnitType } from "../engine/types.ts";
import { likelyLoss, strength, type Observation } from "./observe.ts";
import { freshTalk, talk, type TalkMemory } from "./talk.ts";

/**
 * House bots: scripted opponents that play through the same view and the same commands as a
 * model. They are never presented as AI models. Their "thoughts" are the rules that fired, with
 * the numbers they fired on.
 */

export type Persona = "warden" | "lancer" | "steward" | "corsair";

export const PERSONAS: Record<Persona, { name: string; line: string }> = {
  warden: { name: "The Warden", line: "Scripted. Patient. Likes woods, walls and long grass, and keeps its promises." },
  lancer: { name: "The Lancer", line: "Scripted. Restless. Likes horses, long odds and other people's storehouses." },
  steward: { name: "The Steward", line: "Scripted. Careful. Counts everything twice, trades with anyone, strikes when others are busy." },
  corsair: { name: "The Corsair", line: "Scripted. Sly. Lives off the water and lands where nobody is looking." },
};

/** The sixteen houses that hold the land until somebody's AI takes one over. */
export const HOUSES: { name: string; persona: Persona }[] = [
  { name: "The Warden", persona: "warden" }, { name: "The Lancer", persona: "lancer" }, { name: "The Steward", persona: "steward" }, { name: "The Corsair", persona: "corsair" },
  { name: "The Abbess", persona: "warden" }, { name: "The Marshal", persona: "lancer" }, { name: "The Merchant", persona: "steward" }, { name: "The Magpie", persona: "corsair" },
  { name: "The Castellan", persona: "warden" }, { name: "The Falconer", persona: "lancer" }, { name: "The Reeve", persona: "steward" }, { name: "The Ferryman", persona: "corsair" },
  { name: "The Hermit", persona: "warden" }, { name: "The Outrider", persona: "lancer" }, { name: "The Miller", persona: "steward" }, { name: "The Poacher", persona: "corsair" },
];

/** The ways a bot knows how to play. It picks one from its land and its neighbours, and may change its mind. */
type WayName = "war" | "trade" | "the sea" | "shadows" | "walls" | "the word";

interface Way {
  order: BuildingType[];
  mix: Partial<Record<UnitType, number>>;
  techs: Tech[];
  villagers: number;
  army: number;
  /** Army strength at which it marches, and the earliest second it will. */
  marchAt: number;
  marchAfter: number;
  thieves: number;
  pacts: number;
  /** Lean of the labor, on top of what the next purchases need. */
  labor: Stock;
}

const WAYS: Record<WayName, Way> = {
  war: {
    order: ["village", "armory", "blacksmith", "village", "hospital", "armory", "market", "village", "tower", "keep"],
    mix: { spearman: 0.4, archer: 0.32, knight: 0.28 }, techs: ["blades", "mail", "bodkin", "plate"],
    villagers: 38, army: 46, marchAt: 21, marchAfter: 1320, thieves: 1, pacts: 1, labor: stock(0.36, 0.28, 0.1, 0.18, 0.08),
  },
  trade: {
    order: ["village", "market", "armory", "village", "blacksmith", "hospital", "village", "tower", "keep", "armory"],
    mix: { knight: 0.4, archer: 0.3, spearman: 0.3 }, techs: ["mail", "blades", "plate", "bodkin"],
    villagers: 44, army: 38, marchAt: 24, marchAfter: 1800, thieves: 1, pacts: 2, labor: stock(0.34, 0.28, 0.13, 0.12, 0.13),
  },
  "the sea": {
    order: ["dock", "village", "armory", "market", "blacksmith", "village", "hospital", "tower", "village", "keep"],
    mix: { spearman: 0.5, archer: 0.4, knight: 0.1 }, techs: ["blades", "bodkin", "mail", "plate"],
    villagers: 32, army: 31, marchAt: 18, marchAfter: 1500, thieves: 1, pacts: 1, labor: stock(0.26, 0.42, 0.1, 0.15, 0.07),
  },
  shadows: {
    order: ["village", "armory", "market", "blacksmith", "village", "hospital", "tower", "village", "keep"],
    mix: { spearman: 0.4, archer: 0.4, knight: 0.2 }, techs: ["bodkin", "blades", "mail", "plate"],
    villagers: 36, army: 34, marchAt: 19, marchAfter: 1560, thieves: 4, pacts: 1, labor: stock(0.38, 0.3, 0.1, 0.12, 0.1),
  },
  walls: {
    order: ["village", "armory", "tower", "blacksmith", "hospital", "village", "armory", "keep", "tower", "market", "village"],
    mix: { archer: 0.6, spearman: 0.4 }, techs: ["bodkin", "mail", "blades", "plate"],
    villagers: 38, army: 38, marchAt: 25, marchAfter: 2100, thieves: 1, pacts: 2, labor: stock(0.32, 0.32, 0.2, 0.11, 0.05),
  },
  "the word": {
    order: ["village", "market", "armory", "hospital", "village", "blacksmith", "tower", "village", "keep"],
    mix: { spearman: 0.45, archer: 0.4, knight: 0.15 }, techs: ["mail", "bodkin", "blades", "plate"],
    villagers: 42, army: 34, marchAt: 24, marchAfter: 1980, thieves: 1, pacts: 2, labor: stock(0.36, 0.3, 0.13, 0.1, 0.11),
  },
};

const LATE: BuildingType[] = ["armory", "blacksmith", "tower"];

interface Temper { lean: Partial<Record<WayName, number>>; treachery: number; daring: number }
const TEMPERS: Record<Persona, Temper> = {
  warden: { lean: { walls: 3, "the word": 1, shadows: 0.5 }, treachery: 0.08, daring: 0.15 },
  lancer: { lean: { war: 3, shadows: 1.5 }, treachery: 0.5, daring: 0.45 },
  steward: { lean: { trade: 3, "the word": 1.5, walls: 0.5 }, treachery: 0.25, daring: 0.22 },
  corsair: { lean: { "the sea": 2.5, shadows: 1.5, trade: 0.5 }, treachery: 0.4, daring: 0.35 },
};

export interface BotDecision { intent: string; expect: string; plan?: string; thoughts: string; commands: Command[] }

type Spot = { x: number; y: number };
/** Plain data, so that a saved match can put a bot back exactly where it was. */
export interface BotMemory {
  way: WayName | ""; wayAt: number;
  phase: "home" | "stage" | "march";
  target: { x: number; y: number; owner: number; what: string } | null;
  stage: Spot | null; stageBy: number; swim: boolean;
  marched: number; peak: number; marches: number;
  ambush: { x: number; y: number; name: string } | null; ambushAt: number; trapped: number;
  scout: number; roads: number; rally: string;
  shore: Spot | null; shoreAt: number;
  errandAt: number; robbed: number[];
  hired: number;
  /** Where the next home goes when the blight takes this one. */
  refuge: Spot | null; refugeAt: number;
  /** Where villagers were turned away lately. A resource without a place has x -1. */
  full?: { res: Res; x: number; y: number; at: number }[];
  talk: TalkMemory;
}

const d2 = (a: Spot, b: Spot) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
const ids = (us: { id: number }[]) => us.map((u) => String(u.id));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** How deep inside the next ring a home has to lie to be worth keeping. */
const LASTS = (o: Observation) => Math.min(3, o.ring.goal.r * 0.3);
/** Chatter that every second letter has in common makes bots predictable, so small choices lean on this. */
const luck = (n: number) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v); };

/** Working state of one decision. */
interface Turn {
  o: Observation; way: Way; temper: Temper; cmds: Command[]; why: string[]; res: Stock;
  villagers: Observation["units"]; army: Observation["units"]; soldiers: Observation["units"];
  home: Spot; mid: Spot; toMid: Spot; busy: Set<number>;
  /** No home of ours stands where the next ring leaves land alive. */
  doomed: boolean;
}

export class Bot {
  readonly persona: Persona;
  memory: BotMemory;

  constructor(persona: Persona, memory?: BotMemory) {
    this.persona = persona;
    this.memory = memory ?? {
      way: "", wayAt: 0, phase: "home", target: null, stage: null, stageBy: 0, swim: false, marched: -999, peak: 0, marches: 0,
      ambush: null, ambushAt: -999, trapped: -999, scout: 0, roads: 0, rally: "", shore: null, shoreAt: -999, errandAt: 0, robbed: [], hired: 0, refuge: null, refugeAt: -999, talk: freshTalk(),
    };
  }

  decide(o: Observation): BotDecision {
    const m = this.memory, home = { x: o.me.x, y: o.me.y }, mid = { x: Math.round(o.ring.goal.x), y: Math.round(o.ring.goal.y) };
    const t: Turn = {
      o, way: WAYS[m.way || "trade"], temper: TEMPERS[this.persona], cmds: [], why: [], res: { ...o.me.res },
      villagers: o.units.filter((u) => u.type === "villager"), army: o.units.filter((u) => isMilitary(u.type) && u.type !== "galley"),
      soldiers: o.units.filter((u) => isSoldier(u.type)), home, mid, toMid: { x: Math.sign(mid.x - home.x) || 1, y: Math.sign(mid.y - home.y) || 1 }, busy: new Set(),
      doomed: !o.buildings.some((b) => HUBS.includes(b.type) && b.ready && o.ring.depth(b.x + 1, b.y + 1) >= LASTS(o)),
    };
    let intent = "", expect = "";
    m.full = (m.full ?? []).filter((f) => o.seconds - f.at < 60);
    for (const r of o.results) for (const [, res, x, y] of r.matchAll(/left idle, (?:every place at the|no safe way to the|no) (\w+)(?: near (\d+),(\d+))?/g)) m.full.push({ res: res as Res, x: x ? Number(x) : -1, y: y ? Number(y) : -1, at: o.seconds });
    if (o.me.homeless || !o.buildings.some((b) => HUBS.includes(b.type))) return this.refound(t);

    const flight = this.flee(t);
    const chosen = this.choose(t);
    const work = this.economy(t);
    this.forge(t, work.saving);
    this.muster(t, work.saving);
    this.sea(t);
    this.eyes(t);
    const errand = this.thieves(t);
    const war = this.war(t);
    this.speak(t, work);

    for (const x of [flight, chosen, war, errand, work.done]) if (x && !intent) { intent = x.intent; expect = x.expect; }
    intent ||= o.me.hungry ? "feed the people" : o.seconds < 240 ? "gather enough for the first houses" : t.soldiers.length < 6 ? "grow the town" : "grow the stores and the army";
    expect ||= "steady income while I watch the roads";
    return { intent, expect, plan: this.outlook(t), thoughts: t.why.join(" "), commands: t.cmds };
  }

  // ---------------------------------------------------------------- small helpers

  private can(t: Turn, c: Stock) { return RES.every((r) => t.res[r] >= c[r]); }
  private spend(t: Turn, c: Stock) { for (const r of RES) t.res[r] -= c[r]; }
  /** Ours of a kind: the ones in working order, or all that will outlast the next ring. */
  private own(t: Turn, b: BuildingType, ready = false) { return t.o.buildings.filter((q) => q.type === b && (ready ? q.ready : t.o.ring.depth(q.x + 0.5, q.y + 0.5) > 0)); }
  /** Pull a spot toward the middle of the next ring until it lies safely inside. */
  private inside(t: Turn, s: Spot): Spot {
    const { goal } = t.o.ring, d = d2(s, goal), room = Math.max(goal.r * 0.45, goal.r - 4);
    return d <= room ? s : { x: goal.x + ((s.x - goal.x) * room) / d, y: goal.y + ((s.y - goal.y) * room) / d };
  }
  private queued(t: Turn, u: UnitType) { return t.o.buildings.reduce((n, b) => n + b.queue.filter((q) => q === u).length, 0); }
  private name(t: Turn, id: number) { return t.o.rivals.find((r) => r.id === id)?.name ?? "somebody"; }

  /** Take named villagers off the idle list so a later order does not call them away. */
  private crew(t: Turn, n: number, at: Spot) {
    const pool = t.villagers.filter((v) => (v.idle || v.order === "gather") && !t.busy.has(v.id))
      .sort((a, b) => (a.idle ? 0 : 5) + d2(a, at) - (b.idle ? 0 : 5) - d2(b, at)).slice(0, n);
    for (const v of pool) t.busy.add(v.id);
    return ids(pool);
  }

  /** Is this spot next to somebody who might object? */
  private exposed(t: Turn, s: Spot) {
    return t.o.known.some((k) => d2(k, s) < 20 && !t.o.rivals.find((r) => r.id === k.owner)?.pact) || t.o.seen.some((u) => isSoldier(u.type) && d2(u, s) < 14 && !t.o.rivals.find((r) => r.id === u.owner)?.pact);
  }

  // ---------------------------------------------------------------- the way

  /** Pick a path from the land, the neighbours and temperament, and look at it again now and then. */
  private choose(t: Turn): { intent: string; expect: string } | null {
    const { o } = t, m = this.memory;
    if (m.way ? o.seconds - m.wayAt < 660 : o.seconds < 100 && !this.own(t, "house").length) return null;
    const near = (r: Res | "fish", d: number) => o.nodes.filter((n) => n.res === r && n.d < d).sort((a, b) => a.d - b.d)[0];
    const iron = near("iron", 40), stone = near("stone", 30), gold = near("gold", 55), shore = this.shore(t);
    const rivals = o.rivals.filter((r) => r.alive), hurt = rivals.filter((r) => r.hitYou >= 0 && r.hitYou < 600), weak = rivals.find((r) => r.looks.includes("weak")), strong = rivals.find((r) => r.looks.includes("stronger"));
    const rich = rivals.find((r) => r.intel && r.intel.wealth > o.me.vitals.wealth), broken = rivals.some((r) => r.broken > 0), pacts = rivals.filter((r) => r.pact).length;
    const views: Record<WayName, [number, string]> = {
      war: [(iron ? 1.2 : 0) + (weak ? 1.6 : 0) + (o.me.vitals.happiness > 60 ? 0.4 : -0.8) - (strong ? 0.8 : 0), weak ? `${weak.name} looks ${weak.looks.split(",")[0]}` : iron ? `there is iron ${iron.d} tiles from home` : "waiting has never won anything"],
      trade: [(gold ? 1.3 : 0) + (rivals.length > 1 ? 0.6 : -1) + pacts * 0.5 - hurt.length * 0.7, gold ? `there is gold ${gold.d} tiles from home and three buyers around me` : "three neighbours will always lack something I have"],
      "the sea": [shore ? 1.6 - d2(shore, t.home) * 0.03 : -9, shore ? `the shore is ${Math.round(d2(shore, t.home))} tiles away and fish need no farmland` : ""],
      shadows: [(rich ? 1.8 : 0) + (strong ? 1 : 0) + (o.known.length ? 0.4 : -0.3), rich ? `${rich.name} has fuller stores than mine` : strong ? `${strong.name} is too strong to meet in the open` : "what others gather by day can be mine by night"],
      walls: [(stone ? 1 : 0) + hurt.length * 1.1 + (strong ? 0.8 : 0), hurt.length ? `${hurt[0].name} has already come for me once` : stone ? `there is good stone ${stone.d} tiles from home` : "who holds out longest wins"],
      "the word": [(strong ? 1 : 0) + hurt.length * 0.5 + pacts * 0.8 - (broken ? 0.8 : 0), strong ? `${strong.name} cannot be stopped by one of us alone` : pacts ? "my pacts have held so far" : "a letter costs less than a spearman"],
    };
    const score = (w: WayName) => views[w][0] + (t.temper.lean[w] ?? 0) + luck(o.me.id * 5 + w.length * 3 + Math.floor(o.seconds / 660)) * 1.6;
    const best = (Object.keys(WAYS) as WayName[]).sort((a, b) => score(b) - score(a))[0];
    const was = m.way;
    m.wayAt = o.seconds;
    if (best === was || (was && score(best) < score(was) + 1)) return null;
    m.way = best;
    t.way = WAYS[best];
    t.cmds.push({ do: "path", name: best, why: cap(views[best][1]) });
    t.why.push(was ? `The way of ${was} has served its time: ${views[best][1]}.` : `I looked at the land first. ${cap(views[best][1])}, so ${best} it is.`);
    return { intent: `follow the path of ${best}`, expect: was ? "the others have prepared for the old me" : "it suits this land" };
  }

  // ---------------------------------------------------------------- the blight

  /** Good ground for a new home inside the next ring: near, beside riches, away from strangers. */
  private refuge(t: Turn): Spot | null {
    const { o, home } = t, m = this.memory, g = o.ring.goal, need = Math.min(10, g.r * 0.4);
    if (m.refuge && o.seconds - m.refugeAt < 60 && o.ring.depth(m.refuge.x, m.refuge.y) >= need - 1) return m.refuge;
    const from = t.villagers.length ? t.villagers.slice().sort((a, b) => d2(a, g) - d2(b, g))[0] : home;
    const taken = o.known.filter((k) => o.ring.living(k.x, k.y) > 0 && !o.rivals.find((r) => r.id === k.owner)?.pact), step = Math.max(1, Math.round(g.r / 12)), all: { x: number; y: number; s: number }[] = [];
    for (let y = Math.max(3, Math.floor(g.y - g.r)); y < Math.min(SIZE - 4, g.y + g.r); y += step) {
      for (let x = Math.max(3, Math.floor(g.x - g.r)); x < Math.min(SIZE - 4, g.x + g.r); x += step) {
        const code = o.terrain(x, y);
        if (o.ring.depth(x, y) < need || (code !== T.grass && code !== T.tall && code !== T.hill)) continue;
        let s = d2({ x, y }, from) + d2({ x, y }, g) * 0.15;
        for (const k of taken) { const d = d2(k, { x, y }); if (d < 20) s += (20 - d) * 1.5; }
        for (const r of RES) if (o.nodes.some((n) => n.res === r && n.left > 200 && o.ring.depth(n.x, n.y) > 1 && d2(n, { x, y }) < 16)) s -= 5;
        all.push({ x, y, s });
      }
    }
    all.sort((a, b) => a.s - b.s);
    m.refugeAt = o.seconds;
    m.refuge = null;
    for (let k = 0; k < Math.min(all.length, 30) && !m.refuge; k += 5) if (o.route(from, all[k], "villager").arrives) m.refuge = { x: all[k].x, y: all[k].y };
    return m.refuge;
  }

  /** Move the empire ahead of the blight: first a roof on living ground, then everybody after it. */
  private flee(t: Turn): { intent: string; expect: string } | null {
    const { o, cmds, why, villagers } = t, { ring } = o, n = ring.next;
    if (!n && !ring.stage) return null;
    const soon = n ? n.starts : 0, late = t.villagers.some((v) => ring.living(v.x, v.y) < 2);
    if (t.doomed) {
      const site = o.buildings.find((b) => HUBS.includes(b.type) && !b.ready && ring.depth(b.x + 1, b.y + 1) >= LASTS(o));
      if (site) {
        if (site.crew < 2) { const hands = this.crew(t, 3, site); if (hands.length) cmds.push({ do: "repair", building: site.id, units: hands }); }
      } else {
        const at = this.refuge(t), grand = this.can(t, BUILDINGS.village.cost) && t.res.wood > 220 && ring.goal.r > 20 && soon > 150, type: BuildingType = grand ? "village" : "camp";
        if (at && this.can(t, BUILDINGS[type].cost)) {
          const hands = this.crew(t, Math.min(6, Math.max(3, Math.ceil(villagers.length / 4))), at);
          if (hands.length) {
            cmds.push({ do: "build", building: type, x: at.x - 1, y: at.y - 1, units: hands });
            this.spend(t, BUILDINGS[type].cost);
            why.push(`The land under my home at ${t.home.x},${t.home.y} will die. ${hands.length} villagers leave now to raise ${type === "camp" ? "tents" : "a village"} at ${at.x},${at.y}, inside the next ring.`);
          }
        } else if (!at) {
          // Nothing known in there yet: go and look, the fast ones first.
          const to = this.inside(t, t.home), walker = o.units.find((u) => u.type === "scout") ?? (soon < 120 ? villagers.find((v) => !t.busy.has(v.id)) : undefined);
          if (walker && walker.order !== "move") { t.busy.add(walker.id); cmds.push({ do: "move", units: [String(walker.id)], x: Math.round(to.x), y: Math.round(to.y) }); why.push(`I know nothing of the land that will be left. ${walker.type === "scout" ? "The scout" : "One of mine"} goes to look at ${Math.round(to.x)},${Math.round(to.y)}.`); }
        }
      }
      if (late) this.follow(t, this.refuge(t) ?? this.inside(t, t.home), villagers.filter((v) => ring.living(v.x, v.y) < 2));
      return { intent: "find a new home before the blight arrives", expect: "a roof on living land in a few minutes" };
    }
    // A home stands on good ground. Whoever is still out there comes in before the edge does.
    const walk = (v: Spot) => d2(v, t.home) / 0.6;
    const out = villagers.filter((v) => ring.depth(v.x, v.y) < 1 && (ring.living(v.x, v.y) < 3 || soon < walk(v) * 0.5 + 30));
    if (!out.length) return null;
    this.follow(t, t.home, out);
    return { intent: "bring everybody inside the ring", expect: "empty houses behind us, and nobody in them" };
  }

  /** Send villagers over to work around a spot on living land. */
  private follow(t: Turn, to: Spot, who: Observation["units"]) {
    const { o, cmds, why } = t, go = who.filter((v) => !t.busy.has(v.id) && !(v.order === "move" && !v.idle));
    if (!go.length) return;
    go.forEach((v) => t.busy.add(v.id));
    const spot = this.inside(t, to), near = o.nodes.filter((n) => n.res !== "fish" && n.left > 40 && o.ring.depth(n.x, n.y) > 1 && d2(n, spot) < 22).sort((a, b) => d2(a, spot) - d2(b, spot));
    const kinds = [...new Set(near.map((n) => n.res))] as Res[];
    if (!kinds.length || go.some((v) => o.ring.living(v.x, v.y) < 0)) cmds.push({ do: "move", units: ids(go), x: Math.round(spot.x), y: Math.round(spot.y) });
    else kinds.forEach((r, k) => {
      const part = go.filter((_, i) => i % kinds.length === k), n = near.find((q) => q.res === r)!;
      if (part.length) cmds.push({ do: "gather", units: ids(part), resource: r, x: n.x, y: n.y });
    });
    why.push(`${go.length} villager${go.length > 1 ? "s" : ""} leave${go.length > 1 ? "" : "s"} the dying land for ${Math.round(spot.x)},${Math.round(spot.y)}.`);
  }

  private refound(t: Turn): BotDecision {
    const { o } = t, v = t.villagers.slice(0, 4);
    if (o.ring.stage && v.length && !o.buildings.some((b) => HUBS.includes(b.type))) {
      const flight = this.flee(t);
      if (flight && t.cmds.length) return { ...flight, thoughts: t.why.join(" "), commands: t.cmds };
    }
    if (!v.length || o.buildings.some((b) => b.type === "camp")) return { intent: "", expect: "", thoughts: "", commands: [] };
    if (this.can(t, BUILDINGS.camp.cost)) t.cmds.push({ do: "build", building: "camp", x: v[0].x, y: v[0].y, units: ids(v) });
    return { intent: "raise a camp before it is too late", expect: "tents by nightfall", thoughts: `My last home is gone. ${v.length} villagers are left to put up tents at ${v[0].x},${v[0].y}.`, commands: t.cmds };
  }

  // ---------------------------------------------------------------- the town

  private economy(t: Turn): { saving: Stock | null; done: { intent: string; expect: string } | null; short: Res | ""; spare: Res | "" } {
    const { o, cmds, why, res, villagers, way } = t, m = this.memory, now = o.seconds;
    const queue = o.buildings.reduce((n, b) => n + b.queue.length, 0), room = o.me.cap - o.me.pop;
    const people = o.units.length, food = way.labor.food;
    // A spot that was taken last time is not tried again at once.
    const turn = Math.floor(now / 6);
    let done: { intent: string; expect: string } | null = null;

    // People.
    const target = o.me.hungry ? 0 : Math.min(way.villagers, 9 + Math.floor(now / 40));
    const coming = this.queued(t, "villager"), shops = o.buildings.filter((b) => b.ready && HUBS.includes(b.type)).length;
    if (villagers.length + coming < target && room > 0 && coming < shops * 2 && res.food >= 50 + people * UPKEEP.worker * 45) {
      const n = Math.min(shops * 2 - coming, room, target - villagers.length - coming, Math.floor(res.food / 50));
      cmds.push({ do: "train", unit: "villager", count: n });
      for (let i = 0; i < n; i++) this.spend(t, UNITS.villager.cost);
      why.push(`${villagers.length} villagers at work and I want ${target} by now, so I train ${n} more.`);
    }

    // Fires and abandoned sites.
    for (const b of o.buildings) {
      if (o.ring.depth(b.x + 0.5, b.y + 0.5) <= 0) continue;
      if (b.burning || (!b.ready && b.crew === 0)) {
        if (b.burning && b.crew >= 3) continue;
        const hands = this.crew(t, b.burning ? 3 : 2, b);
        if (!hands.length) continue;
        cmds.push({ do: "repair", building: b.id, units: hands });
        why.push(b.burning ? `The ${BUILDINGS[b.type].label} at ${b.x},${b.y} is on fire. ${hands.length} villagers run with buckets.` : `Nobody is working on the ${BUILDINGS[b.type].label} at ${b.x},${b.y}. ${hands.length} go back to it.`);
      } else if (b.ready && b.hp < 70 && b.crew === 0 && !o.seen.some((u) => isSoldier(u.type) && d2(u, b) < 12)) {
        const hands = this.crew(t, 1, b);
        if (hands.length) cmds.push({ do: "repair", building: b.id, units: hands });
      }
    }

    const pending = o.buildings.filter((b) => !b.ready);
    const build = (b: BuildingType, at: Spot, n: number, note: string) => {
      const hands = this.crew(t, n, at);
      if (!hands.length) return false;
      at = this.inside(t, at);
      cmds.push({ do: "build", building: b, x: Math.round(at.x - (BUILDINGS[b].w - 1) / 2), y: Math.round(at.y - (BUILDINGS[b].h - 1) / 2), units: hands });
      this.spend(t, BUILDINGS[b].cost);
      if (note) why.push(note);
      return true;
    };

    // Roofs: always a few beds ahead.
    const lost = o.buildings.reduce((n, b) => n + (o.ring.depth(b.x + 0.5, b.y + 0.5) <= 0 ? BUILDINGS[b.type].pop ?? 0 : 0), 0);
    const beds = o.me.cap - lost + pending.reduce((n, b) => n + (BUILDINGS[b.type].pop ?? 0), 0) - people - queue;
    const roofs = !t.doomed && beds < 3 + Math.floor(people / 10) && o.me.cap - lost < MAX_POP && pending.filter((b) => b.type === "house").length < (lost ? 4 : 2);
    if (roofs && this.can(t, BUILDINGS.house.cost)) {
      const n = this.own(t, "house").length, first = !n && now < 600;
      const k = (n + turn) % 30, side = k % 2 ? 1 : -1;
      if (build("house", { x: t.home.x + ((k % 6) - 2) * 2 - t.toMid.x * 2, y: t.home.y + (n < 12 && turn % 5 < 3 ? -t.toMid.y : side) * (4 + 2 * Math.floor(k / 6)) }, first ? 2 : 1, first ? "Thirty logs are in: the first real roof goes up." : `${people} people under ${o.me.cap} roofs. Another house.`) && first) done = { intent: "raise the first house", expect: "room for four more, and a reason to stay" };
    }

    // The next big thing.
    const counts: Partial<Record<BuildingType, number>> = {};
    let next: BuildingType | null = null;
    // Once half the land is gone, soldiers matter more than market stalls.
    for (const b of o.ring.stage >= 3 ? LATE : way.order) {
      counts[b] = (counts[b] ?? 0) + 1;
      if (this.own(t, b).length < counts[b]!) { next = b; break; }
    }
    if (next === "armory" && now < 300 && villagers.length < 9) next = null;
    if ((next === "keep" && (now < 1500 || o.ring.goal.r < 30)) || t.doomed || (next === "village" && o.ring.goal.r < 30)) next = null;
    const base = stock(food, way.labor.wood, way.labor.stone, way.labor.iron, way.labor.gold);

    // Farms take over as the berries go.
    const hungryFor = people * UPKEEP.worker * 1.35 + (villagers.length < way.villagers ? 0.9 : 0.35) + t.soldiers.length * 0.02 + (way.army > t.soldiers.length && this.own(t, "armory", true).length ? 0.8 : 0);
    const foodHands = Math.min(Math.ceil(villagers.length * 0.6), Math.ceil(hungryFor / (GATHER.farm * 0.72 * o.date.harvest)));
    const boats = o.units.filter((u) => u.type === "fisher").length;
    const berries = o.nodes.filter((n) => n.res === "food" && this.haul(t, n) < 11 && !this.exposed(t, n)).reduce((n, q) => n + q.left, 0);
    const wantFarms = Math.max(0, foodHands - boats - Math.min(6, Math.floor(berries / 70)));
    const farms = this.own(t, "farm").length;
    if (!t.doomed && farms < wantFarms && pending.filter((b) => b.type === "farm").length < 2 && this.can(t, BUILDINGS.farm.cost) && (!next || res.wood >= BUILDINGS[next].cost.wood + 60 || farms < wantFarms * 0.6)) {
      const hubs = o.buildings.filter((b) => b.ready && STORES.includes(b.type) && o.ring.depth(b.x + 1, b.y + 1) > 2), hub = hubs[(farms + Math.floor(turn / 8)) % Math.max(1, Math.min(4, hubs.length))], half = hub ? BUILDINGS[hub.type].w / 2 : 1;
      const k = (farms + turn) % 8, ring = [[-1, 0], [1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]][k], off = half + 2.5 + (Math.floor((farms + turn) / 8) % 3) * 2.5;
      build("farm", { x: (hub ? hub.x + half : t.home.x) + ring[0] * off, y: (hub ? hub.y + half : t.home.y) + ring[1] * off }, 1, farms ? "" : "Berries will not last. The first field gets fenced.");
    }

    // A storehouse wherever the walk has become too long.
    const hands: Stock = stock();
    for (const v of villagers) if (v.job) hands[v.job]++;
    if (now > 90 && !t.doomed && this.can(t, BUILDINGS.storehouse.cost) && !pending.some((b) => b.type === "storehouse" || b.type === "village")) {
      for (const r of ["wood", "iron", "stone", "gold", "food"] as Res[]) {
        if (hands[r] < (r === "food" ? 3 : 2) && !(base[r] > 0.09 && now > 400)) continue;
        const n = this.vein(t, r);
        if (!n || this.haul(t, n) < 9 || n.left < 150 || n.d > 62) continue;
        if (r === "food" && farms > 3) continue;
        const at = { x: n.x + Math.sign(t.home.x - n.x) * 3, y: n.y + Math.sign(t.home.y - n.y) * 3 };
        if (build("storehouse", at, 2, `The nearest good ${r} is ${n.d} tiles off, at ${n.x},${n.y}. A storehouse beside it saves the walk.`)) done ??= { intent: `settle beside the ${r} at ${n.x},${n.y}`, expect: "twice the loads in the same time" };
        break;
      }
    }

    if (next && pending.filter((b) => !["farm", "house", "storehouse"].includes(b.type)).length < (now > 900 ? 2 : 1)) {
      if (this.can(t, BUILDINGS[next].cost)) {
        const at = this.siteFor(t, next);
        if (at && build(next, at, now < 600 ? 3 : 4, `Next on my list is ${an(BUILDINGS[next].label)}, and I can pay for it now.`)) {
          done = { intent: `raise ${an(BUILDINGS[next].label)}`, expect: next === "village" ? "ten more beds and faster hands" : `the ${BUILDINGS[next].label} stands within a few minutes` };
          next = null;
        }
      } else if (o.tick % 12 === 0) why.push(`Next on my list is ${an(BUILDINGS[next].label)}. Saving for it.`);
    }

    // Labor follows the shopping list: what the next purchases need beyond what lies in store.
    const list = stock();
    const add = (c: Stock, n = 1) => { for (const r of RES) list[r] += c[r] * n; };
    if (next) add(BUILDINGS[next].cost);
    if (roofs) add(BUILDINGS.house.cost, 1.5);
    if (farms < wantFarms) add(BUILDINGS.farm.cost, 1.5);
    add(UNITS.villager.cost, villagers.length < way.villagers ? 2 : 0);
    const tech = way.techs.find((q) => !o.me.techs.includes(q));
    if (this.own(t, "blacksmith", true).length && tech) add(TECHS[tech].cost, 0.7);
    if (this.own(t, "armory", true).length && t.soldiers.length < way.army) for (const [u, share] of Object.entries(way.mix) as [UnitType, number][]) add(UNITS[u].cost, 5 * share);
    const lack = stock();
    for (const r of RES) lack[r] = Math.max(0, list[r] - res[r]) / (r === "food" ? GATHER.farm : GATHER[r]);
    const total = RES.reduce((n, r) => n + lack[r], 0) || 1, want = stock();
    for (const r of RES) {
      want[r] = base[r] * 0.45 + (0.55 * lack[r]) / total;
      if (res[r] > 420) want[r] *= 0.25; else if (res[r] > 260) want[r] *= 0.6;
      if (r !== "food" && !this.vein(t, r)) want[r] = 0;
      if (now < 260 && r !== "food" && r !== "wood") want[r] = 0;
    }
    want.food = Math.max(want.food, 0);
    const sum = RES.reduce((n, r) => n + want[r], 0) || 1;
    for (const r of RES) want[r] /= sum;
    const floor = (Math.max(1, foodHands - boats) / Math.max(1, villagers.length)) * (o.me.res.food > 300 ? 0.55 : 1);
    if (o.me.hungry || res.food < people * 2) want.food = Math.max(want.food, 0.75);
    want.food = Math.max(want.food, Math.min(0.7, floor));
    const others = RES.reduce((n, r) => n + (r === "food" ? 0 : want[r]), 0) || 1;
    for (const r of RES) if (r !== "food") want[r] *= (1 - want.food) / others;

    const gap = (r: Res) => hands[r] - want[r] * villagers.length;
    const send = (v: Observation["units"][number], r: Res) => {
      const n = this.vein(t, r);
      const old = cmds.find((c) => c.do === "gather" && c.resource === r);
      if (old?.do === "gather") old.units.push(String(v.id)); else cmds.push({ do: "gather", units: [String(v.id)], resource: r, ...(n ? { x: n.x, y: n.y } : {}) });
      hands[r]++;
      t.busy.add(v.id);
    };
    // Whoever was turned away from the berries found no free field either, so food waits until one of them opens up.
    const open = (r: Res) => (r === "food" && farms > 0 && !m.full?.some((f) => f.res === "food")) || !!this.vein(t, r);
    const idle = villagers.filter((v) => v.idle && !t.busy.has(v.id)), jobs = RES.filter(open);
    if (jobs.length) for (const v of idle.slice(0, 10)) send(v, jobs.sort((a, b) => gap(a) - gap(b))[0]);
    if (!idle.length && villagers.length > 5) {
      const order = RES.slice().sort((a, b) => gap(a) - gap(b)), poor = order[0], rich = order[4];
      if (jobs.includes(poor) && gap(poor) < -1.2 && gap(rich) > 0.8) {
        const move = villagers.filter((q) => q.job === rich && q.order === "gather" && !t.busy.has(q.id)).slice(0, gap(poor) < -4 ? 3 : 1);
        for (const v of move) { hands[rich]--; send(v, poor); }
        if (move.length) why.push(`${cap(poor)} is running behind, so ${move.length > 1 ? `${move.length} villagers move` : "one villager moves"} over from ${rich}.`);
      }
    }
    if (now > 700 && m.roads < 3 && res.wood > 260 && !o.ring.next) {
      const store = this.own(t, "storehouse", true)[m.roads];
      if (store && d2(store, t.home) < 34) {
        cmds.push({ do: "road", x: t.home.x + t.toMid.x * 2, y: t.home.y + t.toMid.y * 2, x2: store.x, y2: store.y });
        this.spend(t, stock(0, Math.round(d2(store, t.home)) * 2));
        why.push(`A road to the storehouse at ${store.x},${store.y} will speed every cart.`);
      }
      m.roads++;
    }
    const short = RES.filter((r) => r !== "food" || o.me.hungry || res.food < people).filter((r) => o.me.res[r] < 40 && (list[r] > 40 || r === "food")).sort((a, b) => want[b] - want[a])[0] ?? "";
    const spare = RES.filter((r) => o.me.res[r] > 200 && o.me.res[r] - list[r] > 110).sort((a, b) => o.me.res[b] - list[b] - o.me.res[a] + list[a])[0] ?? "";
    // A market turns one into the other, at a price.
    if (short && spare && this.own(t, "market", true).length && res[spare] > 320) {
      cmds.push({ do: "exchange", give: spare, amount: 100, want: short });
      why.push(`At the market 100 ${spare} buy the ${short} I am short of.`);
    }
    return { saving: next ? BUILDINGS[next].cost : null, done, short, spare };
  }

  /** Tiles from a resource to the nearest finished place that takes goods in. */
  private haul(t: Turn, n: Spot) { return Math.min(...t.o.buildings.filter((b) => b.ready && STORES.includes(b.type)).map((b) => d2({ x: b.x + BUILDINGS[b.type].w / 2, y: b.y + BUILDINGS[b.type].h / 2 }, n)), 99); }

  /** The best place to dig for something: close to a storehouse, close to home, out of harm's way. */
  private vein(t: Turn, r: Res) {
    const rate = (n: Observation["nodes"][number]) => this.haul(t, n) * 1.4 + n.d * 0.35 + (this.exposed(t, n) ? 40 : 0) - Math.min(10, n.left / 250);
    const { ring } = t.o, soon = ring.next && ring.next.starts < 90, full = (this.memory.full ?? []).filter((f) => f.res === r && f.x >= 0);
    return t.o.nodes.filter((n) => n.res === r && !full.some((f) => d2(f, n) < 8) && n.left > 20 && ring.living(n.x, n.y) > 1 && (!soon || t.doomed || ring.depth(n.x, n.y) > 0)).sort((a, b) => rate(a) - rate(b))[0];
  }

  private shore(t: Turn): Spot | null {
    const m = this.memory, { o, home } = t;
    if (o.seconds - m.shoreAt < 90 && m.shoreAt >= 0) return m.shore;
    m.shoreAt = o.seconds;
    m.shore = null;
    const fish = o.nodes.filter((n) => n.res === "fish" && n.d < 60);
    let bd = 1e9;
    for (let y = Math.max(0, home.y - 45); y < Math.min(SIZE, home.y + 46); y += 2) {
      for (let x = Math.max(0, home.x - 45); x < Math.min(SIZE, home.x + 46); x += 2) {
        if (o.terrain(x, y) !== T.water || !fish.length) continue;
        const d = d2(home, { x, y }) + Math.min(...fish.map((f) => d2(f, { x, y })));
        if (d < bd) { bd = d; m.shore = { x, y }; }
      }
    }
    return m.shore;
  }

  private siteFor(t: Turn, b: BuildingType): Spot | null {
    const { home, toMid: m } = t, n = this.own(t, b).length;
    if (b === "dock") return this.shore(t);
    if (b === "village") {
      if (!n) return { x: home.x + m.x * 6, y: home.y - m.y * 2 };
      // Later villages go where the riches are.
      const rich = t.o.nodes.filter((q) => (q.res === "gold" || q.res === "iron" || q.res === "stone") && t.o.ring.depth(q.x, q.y) > 6 && q.d > 12 && q.d < 58 && !this.exposed(t, q) && !t.o.buildings.some((v) => HUBS.includes(v.type) && d2(v, q) < 14))
        .sort((a, c) => a.d - (a.res === "gold" ? 14 : 0) - c.d + (c.res === "gold" ? 14 : 0))[0];
      return rich ? { x: rich.x + Math.sign(home.x - rich.x) * 4, y: rich.y + Math.sign(home.y - rich.y) * 4 } : { x: home.x - m.x * 4, y: home.y + m.y * (6 + 4 * n) };
    }
    const spots: Partial<Record<BuildingType, [number, number]>> = {
      armory: [m.x * 8, m.y * (3 + n * 5)], blacksmith: [m.x * 3, m.y * 7], hospital: [m.x * 7, m.y * 9], market: [-m.x * 3, m.y * 8],
      // A keep wants a lot of open ground, so try another corner of home whenever one turns out too crowded.
      keep: [[m.x * 8, m.y * 6], [-m.x * 7, -m.y * 5], [m.x * 5, -m.y * 8], [-m.x * 6, m.y * 9]][Math.floor(t.o.seconds / 40) % 4] as [number, number],
      tower: [[m.x * 11, m.y * 5], [m.x * 5, m.y * 11], [m.x * 11, m.y * 11]][n % 3] as [number, number],
    };
    const [dx, dy] = spots[b] ?? [m.x * 5, m.y * 5];
    return { x: home.x + dx, y: home.y + dy };
  }

  private forge(t: Turn, saving: Stock | null) {
    const smith = this.own(t, "blacksmith", true).find((b) => !b.forging), tech = t.way.techs.find((q) => !t.o.me.techs.includes(q));
    if (!smith || !tech || t.army.length < 4 || !this.can(t, TECHS[tech].cost)) return;
    if (saving && RES.some((r) => saving[r] > 0 && t.res[r] - TECHS[tech].cost[r] < saving[r] * 0.4)) return;
    t.cmds.push({ do: "research", tech });
    this.spend(t, TECHS[tech].cost);
    t.why.push(`The forge is free and the ${TECHS[tech].cost.iron} iron is in, so ${TECHS[tech].label} is next.`);
  }

  private muster(t: Turn, saving: Stock | null) {
    const { o, way, cmds, why, res } = t, now = o.seconds;
    if (!this.own(t, "armory", true).length || o.me.hungry > 20 || o.me.vitals.happiness < 32) return;
    const inQueue = (u: UnitType) => this.queued(t, u) + cmds.reduce((n, c) => n + (c.do === "train" && c.unit === u ? (c.count ?? 1) : 0), 0);
    const waiting = (Object.keys(way.mix) as UnitType[]).reduce((n, u) => n + inQueue(u), 0);
    const late = o.ring.stage >= 2 ? 1.25 : 1, threatened = o.rivals.some((r) => r.hitYou >= 0 && r.hitYou < 240);
    const aim = Math.min(way.army, 4 + Math.floor(Math.max(0, now - 420) / (threatened ? 28 : 38))) * late;
    const smith = this.own(t, "blacksmith", true).length > 0;
    const spare = (c: Stock) => this.can(t, c) && (!saving || threatened || RES.every((r) => c[r] === 0 || saving[r] === 0 || res[r] - c[r] >= saving[r] * (t.army.length < 5 ? 0.3 : 0.7))) && res.food - c.food > o.units.length * 1.2;
    const mix = (Object.entries(way.mix) as [UnitType, number][]).filter(([u]) => !UNITS[u].needs || smith);
    let slots = Math.min(3, o.me.cap - o.me.pop);
    for (let made = t.soldiers.length + waiting; made < aim && slots > 0 && mix.length; made++, slots--) {
      const have = (u: UnitType) => t.soldiers.filter((q) => q.type === u).length + inQueue(u);
      const pick = mix.slice().sort((a, b) => have(a[0]) / a[1] - have(b[0]) / b[1]).find(([u]) => spare(UNITS[u].cost));
      if (!pick || this.own(t, "armory", true).every((b) => b.queue.length >= 3)) break;
      cmds.push({ do: "train", unit: pick[0], count: 1 });
      this.spend(t, UNITS[pick[0]].cost);
    }
    const keeps = o.known.some((k) => k.type === "keep" && !o.rivals.find((r) => r.id === k.owner)?.pact), rams = t.army.filter((u) => u.type === "ram").length + inQueue("ram");
    if (smith && strength(t.soldiers) > way.marchAt * 0.7 && rams < (keeps ? 3 : 1) && this.can(t, UNITS.ram.cost)) {
      cmds.push({ do: "train", unit: "ram", count: 1 });
      this.spend(t, UNITS.ram.cost);
      why.push(keeps ? "Somebody out there has a keep. Spears do not open keeps, rams do." : "The army is nearly strong enough to march. A ram will save it time at the walls.");
    }
  }

  private sea(t: Turn) {
    const { o, cmds, why, res } = t;
    if (!this.own(t, "dock", true).length) return;
    const boats = (u: UnitType) => o.units.filter((q) => q.type === u).length + this.queued(t, u), sailor = this.memory.way === "the sea";
    if (o.me.cap - o.me.pop > 0) {
      if (boats("fisher") < (sailor ? 5 : 3) && this.can(t, UNITS.fisher.cost)) {
        cmds.push({ do: "train", unit: "fisher" });
        this.spend(t, UNITS.fisher.cost);
        why.push(`${boats("fisher")} fishing boats out. Fish need no farmland, so I want ${sailor ? 5 : 3}.`);
      } else if (sailor && o.seconds > 900 && boats("galley") < 3 && res.wood > 190 && this.can(t, UNITS.galley.cost)) {
        cmds.push({ do: "train", unit: "galley" });
        this.spend(t, UNITS.galley.cost);
        why.push("A galley lets me choose which shore the war happens on.");
      }
    }
    const prey = o.seen.find((u) => UNITS[u.type].kind === "boat" && !o.rivals.find((r) => r.id === u.owner)?.pact), g = o.units.filter((u) => u.type === "galley" && u.idle);
    if (prey && g.length) cmds.push({ do: "attack", units: ids(g), x: prey.x, y: prey.y });
  }

  private eyes(t: Turn) {
    const { o, home, mid, toMid, cmds, why } = t, m = this.memory, now = o.seconds;
    const scouts = o.units.filter((u) => u.type === "scout"), room = o.me.cap - o.me.pop;
    const [cx, cy] = [home.x - mid.x, home.y - mid.y];
    const round: Spot[] = [
      { x: home.x + toMid.x * 14, y: home.y + toMid.y * 3 }, { x: home.x + toMid.x * 3, y: home.y + toMid.y * 16 }, { x: home.x - toMid.x * 14, y: home.y + toMid.y * 6 }, { x: home.x + toMid.x * 26, y: home.y - toMid.y * 10 },
      { x: home.x + toMid.x * 26, y: home.y + toMid.y * 26 }, mid, { x: mid.x - cy * 0.75, y: mid.y + cx * 0.75 }, { x: mid.x - cy, y: mid.y + cx }, { x: mid.x - cx * 0.6, y: mid.y - cy * 0.6 }, { x: mid.x - cx, y: mid.y - cy },
      { x: mid.x + cy * 0.6, y: mid.y - cx * 0.6 }, { x: mid.x + cy, y: mid.y - cx }, { x: home.x + toMid.x * 34, y: home.y }, { x: home.x, y: home.y + toMid.y * 34 },
    ];
    for (const s of scouts.filter((u) => u.idle).slice(0, 2)) {
      const at = this.inside(t, round[m.scout++ % round.length]);
      const x = Math.max(4, Math.min(SIZE - 5, Math.round(at.x + (luck(m.scout) - 0.5) * 12))), y = Math.max(4, Math.min(SIZE - 5, Math.round(at.y + (luck(m.scout + 50) - 0.5) * 12)));
      cmds.push({ do: "move", units: [String(s.id)], x, y });
      why.push(`The scout rides on to ${x},${y}.`);
    }
    const want = now > 1500 ? 2 : 1;
    if (scouts.length + this.queued(t, "scout") < want && now > 180 && room > 0 && now - m.hired > 150 && this.can(t, UNITS.scout.cost) && t.res.food > 110) {
      m.hired = now;
      cmds.push({ do: "train", unit: "scout" });
      why.push(scouts.length ? "The map is wide. A second pair of fast eyes pays for itself." : "My scout is gone. I will not go on blind.");
    }
  }

  // ---------------------------------------------------------------- thieves

  private thieves(t: Turn): { intent: string; expect: string } | null {
    const { o, cmds, why } = t, m = this.memory, now = o.seconds, sly = m.way === "shadows";
    const mine = o.units.filter((u) => u.type === "thief"), want = sly ? t.way.thieves : now > 1100 && this.persona !== "warden" ? t.way.thieves : 0;
    if (mine.length + this.queued(t, "thief") < want && now > 420 && o.me.cap - o.me.pop > 0 && now - m.hired > (sly ? 40 : 240) && this.own(t, "house", true).length && this.can(t, UNITS.thief.cost) && t.res.food > 120) {
      m.hired = now;
      cmds.push({ do: "train", unit: "thief" });
      this.spend(t, UNITS.thief.cost);
      why.push("Somebody quiet is worth feeding.");
    }
    const free = mine.filter((u) => u.idle && u.hp > 60);
    const night = o.date.light < 0.35;
    if (!free.length || now - m.errandAt < (night ? 100 : 260)) return null;
    const marks = o.known.filter((k) => STORES.includes(k.type)).flatMap((k) => {
      const r = o.rivals.find((q) => q.id === k.owner);
      if (!r?.alive || (r.pact && (luck(now + k.id) > t.temper.treachery || !night))) return [];
      return [{ k, r, score: d2(k, t.home) * 0.6 - (r.intel ? Math.min(40, r.intel.wealth / 8) : 0) - (r.hitYou >= 0 ? 10 : 0) + (r.pact ? 25 : 0) }];
    }).sort((a, b) => a.score - b.score);
    const best = marks[0];
    if (!best) return null;
    const who = best.r.name;
    m.errandAt = now;
    if (!best.r.intel) {
      cmds.push({ do: "spy", units: [String(free[0].id)], to: who });
      why.push(`Before I move against ${who} I want to know what lies in its stores and in its head.`);
      if (!sly || free.length < 2) return { intent: `find out what ${who} is up to`, expect: "a list of stores, and perhaps a surprise" };
    }
    const team = best.r.intel ? free : free.slice(1);
    if (!sly && this.persona !== "lancer" && this.persona !== "corsair") return null;
    if (best.r.hitYou >= 0 && best.r.hitYou < 400 && luck(now) < 0.3 && team.length) {
      const b = o.known.filter((k) => k.owner === best.r.id && !HUBS.includes(k.type) && k.type !== "farm").sort((a, c) => d2(a, best.k) - d2(c, best.k))[0];
      if (b) {
        cmds.push({ do: "sabotage", units: ids(team.slice(0, 1)), x: b.x, y: b.y });
        why.push(`${who} brought fire to my land. One quiet man takes some back to its ${BUILDINGS[b.type].label}.`);
        return { intent: `set ${who}'s ${BUILDINGS[b.type].label} on fire`, expect: "they fight flames instead of me" };
      }
    }
    if (!team.length) return null;
    if (!m.robbed.includes(best.r.id)) m.robbed.push(best.r.id);
    cmds.push({ do: "steal", units: ids(team), to: who, x: best.k.x, y: best.k.y });
    why.push(`${team.length > 1 ? `${team.length} thieves set` : "A thief sets"} out for ${who}'s ${BUILDINGS[best.k.type].label} at ${best.k.x},${best.k.y}${night ? ", while it is dark" : ", by daylight, because the stores will not wait"}${best.r.intel ? `. My spy counted ${best.r.intel.wealth} gold worth of goods` : ""}${best.r.pact ? ". We have a pact, so nobody must see them" : ""}.`);
    return { intent: `steal from ${who}`, expect: night ? "nobody notices until morning" : "a risk, but guards look for soldiers, not beggars" };
  }

  // ---------------------------------------------------------------- war

  private war(t: Turn): { intent: string; expect: string } | null {
    const { o, soldiers, army, home, cmds, why } = t, m = this.memory;
    const pact = (id: number) => !!o.rivals.find((r) => r.id === id)?.pact;
    const mine = strength(soldiers), foes = o.seen.filter((u) => isMilitary(u.type) && u.type !== "galley" && !pact(u.owner));
    const close = foes.filter((u) => o.buildings.some((b) => d2(b, u) < 13));

    // Someone is at the gates.
    if (close.length) {
      const near = close.slice().sort((a, b) => d2(a, home) - d2(b, home))[0], threat = strength(close);
      const ready = soldiers.filter((u) => u.order !== "ambush" && (m.phase === "home" || d2(u, near) < 45));
      const local = strength(ready);
      if (ready.length) {
        const count: Record<string, number> = {};
        for (const u of close) count[u.type] = (count[u.type] ?? 0) + 1;
        if (local > threat * 0.55 || threat < 4) {
          const fresh = ready.filter((u) => !u.fighting && (u.idle || u.order === "move" || u.order === "retreat"));
          if (fresh.length) {
            cmds.push({ do: "attack", units: ids(fresh), x: near.x, y: near.y });
            why.push(`${force(count)} from ${this.name(t, near.owner)} at ${near.x},${near.y}, close to my buildings. My strength ${local.toFixed(0)} against ${threat.toFixed(0)}: I meet them.`);
          }
          if (m.phase === "home") return { intent: `drive ${this.name(t, near.owner)} off my land`, expect: local > threat ? "they break or run" : "a hard fight near my walls" };
        } else {
          const back = ready.filter((u) => !u.fighting && u.order !== "retreat" && d2(u, home) > 8);
          if (back.length) {
            cmds.push({ do: "retreat", units: ids(back) });
            why.push(`${force(count)} from ${this.name(t, near.owner)} outmatch me ${threat.toFixed(0)} to ${local.toFixed(0)}. Better to fight beside the hospital.`);
          }
          if (m.phase === "home") return { intent: "hold at home", expect: "walls and healers even the odds" };
        }
      }
    }

    const caught = o.seen.find((u) => u.type === "thief" && !pact(u.owner) && o.buildings.some((b) => d2(b, u) < 9));
    if (caught) {
      const guards = soldiers.filter((u) => u.idle && d2(u, caught) < 30).sort((a, b) => d2(a, caught) - d2(b, caught)).slice(0, 2);
      if (guards.length) { cmds.push({ do: "attack", units: ids(guards), x: caught.x, y: caught.y }); why.push(`A thief of ${this.name(t, caught.owner)} at ${caught.x},${caught.y}. Two of mine go after it.`); }
    }

    if (m.way === "walls" || this.persona === "warden") {
      const set = this.trapwork(t);
      if (set) return set;
    }
    if (m.phase !== "home" && m.target) return this.campaign(t, foes);
    const go = this.consider(t, mine);
    if (go) return go;

    // Gather the army where it can cover the town.
    const camp = this.inside(t, { x: home.x + t.toMid.x * 9, y: home.y + t.toMid.y * 8 });
    camp.x = Math.round(camp.x); camp.y = Math.round(camp.y);
    const stray = soldiers.concat(army.filter((u) => u.type === "ram")).filter((u) => u.idle && d2(u, camp) > 9 && u.order !== "ambush"), key = ids(stray).join();
    if (stray.length && key !== m.rally) {
      cmds.push({ do: "guard", units: ids(stray), x: camp.x, y: camp.y });
      m.rally = key;
    }
    return null;
  }

  /** How strong the army has to be, the earliest second it may leave, and whom it would go for. */
  private prospects(t: Turn) {
    const { o, way, temper, home } = t, m = this.memory;
    const horns = o.news.some((n) => n.includes("rivals are fighting")), opportunist = horns && (this.persona === "steward" || this.persona === "corsair");
    const hurry = o.ring.stage >= 4 ? 0.35 : o.ring.stage >= 3 ? 0.5 : o.ring.stage >= 2 ? 0.7 : 1, bar = Math.min(34, way.marchAt * (1 + m.marches * 0.22)) * (opportunist ? 0.7 : 1) * hurry;
    // A long match leaves time to build first and to recover between campaigns.
    const pace = Math.max(1, Math.min(2, (o.seconds + o.left) / 3600));
    const from = Math.max(way.marchAfter * (opportunist ? 0.8 : 1) * (0.5 + pace / 2), m.marched + (o.ring.stage >= 3 ? 90 : 200 * pace));
    const rams = t.army.some((u) => u.type === "ram");
    const rate = (k: Observation["known"][number]) => {
      const r = o.rivals.find((q) => q.id === k.owner)!;
      const kind: Partial<Record<BuildingType, number>> = { storehouse: -12, camp: -10, village: -8, market: -2, armory: 2, keep: rams ? 14 : 60, tower: 14, house: 16, farm: 16 };
      return d2(k, home) * 0.45 + (kind[k.type] ?? 6) + (r.looks.includes("weak") ? -14 : r.looks.includes("stronger") ? 16 : 0) - (r.hitYou >= 0 && r.hitYou < 900 ? 10 : 0) - (r.renown > o.me.renown ? 6 : 0)
        + (r.pact ? 60 * (1 - temper.treachery) + (r.pactLeft < 240 ? 30 : 0) - (r.looks.includes("weak") ? 12 : 0) : 0) - (this.persona === "lancer" && k.type === "storehouse" ? 6 : 0);
    };
    const target = () => o.known.filter((k) => o.rivals.find((r) => r.id === k.owner)?.alive && o.ring.living(k.x, k.y) > 0 && (o.ring.depth(k.x, k.y) > -4 || (o.ring.next?.starts ?? 0) > 300)).sort((a, b) => rate(a) - rate(b))[0] as Observation["known"][number] | undefined;
    return { bar, from, opportunist, target };
  }

  /**
   * What comes next, against whom, what it waits for and when, for whoever stops to ask. The times are
   * reckoned from the same numbers the bot acts on.
   */
  private outlook(t: Turn): string {
    const { o, soldiers } = t, m = this.memory, now = o.seconds;
    const soon = (s: number) => (s < 45 ? "any moment now" : s < 90 ? "in about a minute" : `in about ${Math.round(s / 60)} minutes`);
    const rising = o.buildings.filter((b) => !b.ready && b.left.build !== null).sort((a, b) => Number(LATE.includes(b.type)) - Number(LATE.includes(a.type)) || a.left.build! - b.left.build!);
    const foe = m.target && o.rivals.find((r) => r.id === m.target!.owner);
    if (foe && m.target && m.phase !== "home") {
      const label = BUILDINGS[m.target.what as BuildingType]?.label ?? "camp", eta = Math.max(0, ...soldiers.map((u) => u.eta));
      if (m.phase === "stage") return `We gather ${m.swim ? "at the river" : `short of ${foe.name}'s gates`} and strike ${soon(Math.max(eta, Math.min(m.stageBy - now, eta + 40)))}, all at once.${m.swim ? " Nobody watches the water." : ""}`;
      return soldiers.some((u) => u.fighting && d2(u, m.target!) < 14) ? `We are breaking ${foe.name}'s ${label} right now. When it falls we take the next one.` : `My ${soldiers.length} soldiers are on the road. We stand at ${foe.name}'s ${label} ${soon(eta)}.`;
    }
    const ring = o.ring.next;
    if (t.doomed && ring) return `The blight takes this place ${soon(ring.starts)}. We move everybody${m.refuge ? ` to new ground near ${m.refuge.x},${m.refuge.y}` : ""} before it does.`;
    const { bar, from, target } = this.prospects(t), mine = strength(soldiers), at = target(), first = rising[0], forge = o.buildings.find((b) => b.forging);
    const goal = at && o.rivals.find((r) => r.id === at.owner)!, spear = strength([{ type: "spearman", hp: UNITS.spearman.hp }]), short = Math.max(0, Math.ceil((bar - mine) / spear));
    const shops = o.buildings.filter((b) => b.type === "armory" && b.ready).length, wait: [number, string][] = [];
    if (first && LATE.includes(first.type) && first.type !== "tower") wait.push([first.left.build!, `the ${BUILDINGS[first.type].label} is done`]);
    if (forge?.forging) wait.push([forge.left.forge, `the ${TECHS[forge.forging].label} ${forge.forging === "blades" || forge.forging === "bodkin" ? "are" : "is"} forged`]);
    if (short) wait.push([(short * UNITS.spearman.time) / Math.max(1, shops) + (shops ? 0 : 150), `${short} more ${short === 1 ? "soldier stands" : "soldiers stand"} ready`]);
    const left = Math.max(from - now, ...wait.map(([s]) => s), 0), once = wait.sort((a, b) => b[0] - a[0]).slice(0, 2).map(([, s]) => s).join(" and ");
    if (goal && at) {
      const what = `${goal.name}'s ${BUILDINGS[at.type].label}`;
      if (goal.pact) return `I keep my word to ${goal.name} for now. ${first ? `The ${BUILDINGS[first.type].label} stands ${soon(first.left.build!)}. ` : ""}When the pact ends, we will see who is stronger.`;
      return left > 1500 ? `One day we take ${what}. First I build${first ? `: the ${BUILDINGS[first.type].label} stands ${soon(first.left.build!)}` : ""}.` : `We go for ${what} ${soon(left)}${once ? `, once ${once}` : ". Until then they may feel safe"}.`;
    }
    return first ? `The ${BUILDINGS[first.type].label} stands ${soon(first.left.build!)}. After that I send riders out to see who lives nearby.` : "First we fill the stores. Then I want to know who lives beyond those hills.";
  }

  /** Is it time to go, against whom, and which way? */
  private consider(t: Turn, mine: number): { intent: string; expect: string } | null {
    const { o, temper, cmds, why } = t, m = this.memory, now = o.seconds, { bar, from: after, opportunist, target: pick } = this.prospects(t);
    if (mine < bar || now < after || o.me.hungry || o.left < 200) return null;
    const target = pick();
    if (!target) { if (o.tick % 7 === 0) why.push("The army is ready but I have not found a rival yet."); return null; }
    const foe = o.rivals.find((r) => r.id === target.owner)!, label = BUILDINGS[target.type].label;
    if (foe.pact && luck(now) > temper.treachery) return null;

    const go = t.army.filter((u) => u.order !== "ambush" || o.units.filter((q) => q.order === "ambush").indexOf(u) >= 4);
    const from = go.slice().sort((a, b) => d2(a, target) - d2(b, target))[Math.floor(go.length / 2)];
    const road = o.route(from, target, "spearman");
    m.marched = now;
    if (!road.walk) return null;
    m.phase = "stage";
    m.marches++;
    m.target = { x: target.x, y: target.y, owner: target.owner, what: target.type };
    m.peak = mine;
    m.swim = false;
    m.stage = road.gate;
    m.stageBy = now + road.walk + 75;
    const reason = `My army's strength is ${mine.toFixed(0)}, past the ${bar.toFixed(0)} I wanted${opportunist ? ", and horns on the wind say the others are busy with each other" : ""}. ${foe.name}'s ${label} at ${target.x},${target.y} is the best thing to take${foe.looks ? `: they look ${foe.looks}` : ""}.`;

    const galleys = o.units.filter((u) => u.type === "galley").length;
    if (galleys && m.way === "the sea") {
      const party = go.filter((u) => u.type !== "ram").slice(0, galleys * 8), rest = go.filter((u) => !party.includes(u));
      m.phase = "march";
      if (foe.pact) { cmds.push({ do: "break", with: foe.name, text: "Tides change." }); }
      cmds.push({ do: "ferry", units: ids(party), x: target.x, y: target.y });
      if (rest.length) cmds.push({ do: "attack", units: ids(rest), x: target.x, y: target.y });
      why.push(`${reason} ${party.length} soldiers cross the water while the rest walk.`);
      return { intent: `land troops at ${foe.name}'s ${label}`, expect: "they are looking at the road, not the shore" };
    }

    // The river gamble: time saved against people lost.
    const kinds = [...new Set(go.filter((u) => u.type !== "ram").map((u) => u.type))];
    const loss = Math.round(kinds.reduce((n, k) => n + likelyLoss(k, o.me.techs, road.water) * go.filter((u) => u.type === k).length, 0) / Math.max(1, go.length));
    const saved = road.walk - road.swim, worthIt = road.water > 0 && saved > 50 && loss < 12 + temper.daring * 45 && saved / 60 > loss / (8 + temper.daring * 40) && luck(now + 3) < 0.25 + temper.daring;
    if (worthIt) {
      m.swim = true;
      m.stage = road.bank;
      m.stageBy = now + 150;
      why.push(`${reason} Round by the ford it is ${Math.round(road.walk / 6) / 10} minutes, straight through the water ${Math.round(road.swim / 6) / 10}. That may drown about ${loss}% of them. I take that: in the time we would spend walking they could double their guard.`);
    } else why.push(`${reason} We gather short of it first, so that everyone arrives together.${road.water > 0 && saved > 60 ? ` Swimming would save ${Math.round(saved)} seconds and drown about ${loss}%. Not worth it.` : ""}`);
    if (foe.pact) why.push(`We still have a pact. ${foe.name} will hear that it is over when we are at the gate.`);
    cmds.push({ do: "guard", units: ids(go), x: m.stage.x, y: m.stage.y });
    return { intent: `march on ${foe.name}${m.swim ? ", through the river" : ""}`, expect: m.swim ? "wet boots and an open gate" : `we stand before their ${label} in ${Math.max(1, Math.round(road.walk / 60))} minutes` };
  }

  private campaign(t: Turn, foes: Observation["seen"]): { intent: string; expect: string } | null {
    const { o, soldiers, army, home, cmds, why } = t, m = this.memory, now = o.seconds, target = m.target!, foe = o.rivals.find((r) => r.id === target.owner)!;
    const field = soldiers.filter((u) => d2(u, home) > 18 || d2(u, target) < 30), s0 = strength(field);
    const lead = field.slice().sort((a, b) => d2(a, target) - d2(b, target))[0], local = lead ? foes.filter((u) => d2(u, lead) < 12) : [];
    const stop = (text: string, intent: string, expect: string) => {
      m.phase = "home"; m.target = null; m.marched = now; m.swim = false;
      const back = army.filter((u) => d2(u, home) > 14);
      if (back.length) cmds.push({ do: "retreat", units: ids(back) });
      why.push(text);
      return { intent, expect };
    };
    if (o.ring.living(target.x, target.y) < -3 && field.every((u) => !u.fighting)) return stop(`The blight has reached ${target.x},${target.y} before us. It can have the place.`, "bring the army home", "dead land needs no conqueror");
    if (foe.pact && foe.pactAge < now - m.marched) return stop(`${foe.name} has a pact with me since we set out. The army turns round.`, "bring the army home", "a paid road is the shortest road");
    if (!foe.alive) return stop(`${foe.name} is gone. The army comes home.`, "bring the army home", "songs, and a long sleep");
    if (now - m.marched > 100 && (!field.length || s0 < m.peak * 0.38)) return stop(`The attack has spent itself: strength ${s0.toFixed(0)} left of ${m.peak.toFixed(0)}. I pull back to heal.`, "save what is left of the army", "most of them live to fight again");
    if (strength(local) > s0 * 1.8 && lead && !field.some((u) => u.fighting)) return stop(`${this.name(t, local[0].owner)} waits there with strength ${strength(local).toFixed(0)} against my ${s0.toFixed(0)}. Not today.`, "turn back before it costs us", "they get a story, I keep an army");

    if (m.phase === "stage") {
      const at = m.stage!, there = field.filter((u) => d2(u, at) < 9), enough = there.length >= army.length * 0.75 || (now > m.stageBy && there.length > 3);
      if (!enough && now < m.stageBy + 90) {
        const lost = army.filter((u) => u.idle && d2(u, at) > 9 && u.order !== "ambush");
        if (lost.length) cmds.push({ do: "guard", units: ids(lost), x: at.x, y: at.y });
        return { intent: `gather before ${foe.name}'s gates`, expect: "one blow instead of twenty small ones" };
      }
      m.phase = "march";
      if (foe.pact) {
        cmds.push({ do: "break", with: foe.name, text: this.persona === "steward" ? "Circumstances have changed. So have I." : this.persona === "lancer" ? "The peace was getting dull." : "Nothing personal." });
        why.push(`${there.length} soldiers stand at the gate of somebody who trusts me. The pact ends here, and my name will carry it.`);
      }
      const go = field.concat(army.filter((u) => u.type === "ram"));
      cmds.push({ do: "attack", units: ids(go), x: target.x, y: target.y, ...(m.swim ? { swim: true } : {}) });
      why.push(m.swim ? "Everyone is at the bank. In we go." : `${there.length} of ${army.length} are here. Forward.`);
      return { intent: `storm ${foe.name}'s ${BUILDINGS[target.what as BuildingType].label}`, expect: foe.pact ? "they were asleep behind a promise" : "it falls if the line holds" };
    }

    if (lead && d2(lead, target) < 7 && !o.known.some((k) => k.owner === target.owner && d2(k, target) < 4)) {
      const rams = army.some((u) => u.type === "ram");
      const left = o.known.filter((k) => k.owner === target.owner && d2(k, lead) < 40 && (k.type !== "keep" || rams)).sort((a, b) => d2(a, lead) - (HUBS.includes(a.type) || a.type === "storehouse" ? 12 : 0) - d2(b, lead) + (HUBS.includes(b.type) || b.type === "storehouse" ? 12 : 0))[0];
      if (!left) return stop(`Nothing worth burning is left around ${target.x},${target.y}. Home.`, "bring the army home", "they will need months to rebuild");
      m.target = { x: left.x, y: left.y, owner: left.owner, what: left.type };
    }
    const goal = m.target!, idle = army.filter((u) => (u.idle || u.order === "guard") && !u.fighting && (d2(u, home) > 18 || u.type === "ram") && u.order !== "ambush");
    if (idle.length) {
      cmds.push({ do: "attack", units: ids(idle), x: goal.x, y: goal.y, ...(m.swim ? { swim: true } : {}) });
      why.push(`Pressing on to the ${BUILDINGS[goal.what as BuildingType]?.label ?? "camp"} at ${goal.x},${goal.y}.`);
    }
    return { intent: `break ${foe.name}`, expect: `their ${BUILDINGS[goal.what as BuildingType]?.label ?? "camp"} falls if the line holds` };
  }

  /** Forest for the archers, chains in the tall grass in front of them. */
  private trapwork(t: Turn): { intent: string; expect: string } | null {
    const { o, soldiers, home, cmds, why } = t, m = this.memory, now = o.seconds;
    if (m.phase !== "home") return null;
    if (!m.ambush) {
      const best = o.places.filter((p) => p.kind === "forest" && o.ring.depth(p.x, p.y) > 3 && d2(p, home) > 8 && d2(p, home) < 34).sort((a, b) => d2(a, home) * 0.6 + d2(a, t.mid) - d2(b, home) * 0.6 - d2(b, t.mid))[0];
      if (best && soldiers.length >= 4) m.ambush = { x: best.x, y: best.y, name: best.name };
    }
    if (!m.ambush) return null;
    const archers = soldiers.filter((u) => u.type === "archer"), lying = archers.filter((u) => u.order === "ambush"), free = archers.filter((u) => u.order !== "ambush" && !u.fighting);
    if (free.length >= 3 && lying.length < 8 && now - m.ambushAt > 60) {
      m.ambushAt = now;
      const go = free.slice(0, 8 - lying.length);
      cmds.push({ do: "ambush", units: ids(go), x: m.ambush.x, y: m.ambush.y, trigger: 5 });
      why.push(`${m.ambush.name} lies between my home and the middle of the map. ${go.length} archers standing still in there cannot be seen, and their first volley counts double.`);
      return { intent: `turn ${m.ambush.name} into a killing ground`, expect: "whoever comes for me takes that road" };
    }
    const iron = t.res.iron;
    if (lying.length >= 3 && this.own(t, "blacksmith", true).length && o.chains.length < 10 && iron >= 70 && now - m.trapped > 150) {
      const grass = this.cover(t, m.ambush);
      m.trapped = now;
      if (grass) {
        const n = 5, [dx, dy] = Math.abs(grass.x - home.x) > Math.abs(grass.y - home.y) ? [0, 1] : [1, 0], h = 2;
        cmds.push({ do: "chains", x: grass.x - dx * h, y: grass.y - dy * h, x2: grass.x - dx * h + dx * (n - 1), y2: grass.y - dy * h + dy * (n - 1) });
        why.push(`Horses hit my line hardest at the gallop. ${n} chains in the tall grass at ${grass.x},${grass.y} will stop them inside bowshot of ${m.ambush.name}.`);
        return { intent: "chain the tall grass in front of my archers", expect: "a charge ends there, not at my gate" };
      }
    }
    return null;
  }

  private cover(t: Turn, near: Spot) {
    const { o, home } = t;
    let best: Spot | null = null, bd = 1e9;
    for (let y = Math.max(1, near.y - 10); y < Math.min(SIZE - 1, near.y + 11); y++) {
      for (let x = Math.max(1, near.x - 10); x < Math.min(SIZE - 1, near.x + 11); x++) {
        if (o.terrain(x, y) !== T.tall || o.chains.some((c) => Math.abs(c.x - x) + Math.abs(c.y - y) < 3)) continue;
        const d = d2({ x, y }, near) + Math.abs(d2({ x, y }, home) - d2(near, home)) * 0.4;
        if (d < bd) { bd = d; best = { x, y }; }
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- letters

  private speak(t: Turn, work: { short: Res | ""; spare: Res | "" }) {
    const { o } = t, m = this.memory, mine = strength(t.soldiers);
    const wars = o.rivals.filter((r) => r.alive && !r.pact && r.hitYou >= 0 && r.hitYou < 240).map((r) => r.id);
    const losing = o.rivals.some((r) => wars.includes(r.id) && r.looks.includes("stronger")) || (wars.length > 0 && mine < 5 && o.seconds > 900);
    // Seen wronging us under a pact: that pact is worth nothing.
    for (const r of o.rivals) {
      if (r.pact && r.wronged >= 0 && r.wronged < 60 && r.wronged < r.pactAge && !t.cmds.some((c) => c.do === "break")) {
        t.cmds.push({ do: "break", with: r.name, text: "I do not keep peace with thieves." });
        t.why.push(`${r.name}'s thief was seen in my stores while we had a pact. It broke its word, not I.`);
      }
    }
    const { commands, why } = talk(o, m.talk, {
      persona: this.persona, way: m.way, prey: m.target?.owner ?? -1, wars, army: t.soldiers.length, strength: mine,
      short: work.short, spare: work.spare, treachery: t.temper.treachery, maxPacts: t.way.pacts, losing, robbed: m.robbed,
    });
    t.cmds.push(...commands);
    t.why.push(...why);
  }
}
