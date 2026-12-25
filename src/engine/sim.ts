import { generateMap, placeName } from "./map.ts";
import { findPath, isLand, spread, tileCost, type Domain } from "./path.ts";
import {
  BUILDINGS, CARRY, CHAIN_COST, CHARGE_MULT, CHARGE_RUN, GALLEY_CAPACITY, GATHER, MAX_CHAINS_PER_ORDER, MAX_PLANS,
  MAX_POP, RES, SIZE, START_RES, TECHS, TPS, UNITS, glanceChance, isBoat, isMilitary, isSoldier, stock, ticks, worth,
} from "./rules.ts";
import {
  N, T, type BasicCommand, type Battle, type Building, type BuildingType, type Command, type Condition,
  type DecisionRecord, type EventType, type Fx, type GameEvent, type MatchSetup, type Order, type Player, type Res,
  type Stock, type Tech, type Trap, type Unit, type UnitType, type World,
} from "./types.ts";

const RES_NODE: Record<Res, number> = { food: N.berries, wood: N.wood, stone: N.stone, iron: N.iron };
const VISION_EVERY = 3;
const HIDE_AFTER = 4;
const LOUD_FOR = ticks(3);
const AGGRO = 6.5;

const dist = (ax: number, ay: number, bx: number, by: number) =>
  Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
const tileOf = (x: number, y: number) => Math.floor(y) * SIZE + Math.floor(x);
const tx = (i: number) => (i % SIZE) + 0.5;
const ty = (i: number) => Math.floor(i / SIZE) + 0.5;
const clampTile = (v: number) => Math.max(0, Math.min(SIZE - 1, Math.floor(Number.isFinite(v) ? v : 0)));

/** Distance from a point to the edge of a building's footprint. */
export const rectDist = (b: { x: number; y: number; w: number; h: number }, x: number, y: number) => {
  const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
  const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
  return Math.sqrt(dx * dx + dy * dy);
};

const CIRCLES: number[][][] = [];
function circle(r: number) {
  if (!CIRCLES[r]) {
    const out: number[][] = [];
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r * 0.6) out.push([x, y]);
    CIRCLES[r] = out;
  }
  return CIRCLES[r];
}

export const domainOf = (t: UnitType): Domain =>
  UNITS[t].kind === "boat" ? "boat" : UNITS[t].kind === "cavalry" ? "horse" : "foot";

export function createWorld(setup: MatchSetup): World {
  const map = generateMap(setup.seed, setup.map);
  const w: World = {
    tick: 0, rng: (setup.seed ^ 0x9e3779b9) >>> 0, nextId: 1, setup,
    starts: map.starts.slice(0, setup.seats.length),
    terrain: map.terrain, node: map.node, amount: map.amount,
    road: new Uint8Array(SIZE * SIZE), block: new Uint8Array(SIZE * SIZE),
    places: map.places, battleNames: {}, players: [], units: [], buildings: [], traps: [], battles: [], groups: {},
    vis: [], fx: [], events: [], over: null,
  };
  const sim = new Sim(w);
  setup.seats.forEach((seat, id) => {
    const n = setup.seats.length;
    w.players.push({
      id, name: seat.name, alive: true, res: { ...START_RES }, techs: [], plans: [], known: [],
      spotted: new Array(n).fill(-9999), spotEvent: new Array(n).fill(0), techEvent: {}, raidedAt: -9999, savedAt: -9999,
      gathered: stock(), kills: 0, losses: 0, razed: 0, plunder: 0, mustered: 0, hurt: -9999, history: [],
    });
    w.vis.push(new Uint8Array(SIZE * SIZE));
    const { x, y } = w.starts[id];
    const keep = sim.addBuilding("keep", id, x - 1, y - 1, 0);
    keep.done = keep.need;
    keep.hp = BUILDINGS.keep.hp;
    const spots = spread(w, x, y, 6, "foot");
    for (let i = 0; i < 5; i++) sim.addUnit("villager", id, tx(spots[i]), ty(spots[i]), 0);
    sim.addUnit("scout", id, tx(spots[5]), ty(spots[5]), 0);
  });
  sim.see();
  sim.emit("begin", -1, SIZE / 2, SIZE / 2, 2, {});
  return w;
}

/** Copy of a world for keyframes. Events are immutable, so the array is copied but not its items. */
export function cloneWorld(w: World): World {
  const { events, ...rest } = w;
  return { ...structuredClone(rest), events: events.slice() };
}

/** Order-sensitive fingerprint used to confirm that a replay matches the live match. */
export function hashWorld(w: World): number {
  let h = 2166136261;
  const add = (v: number) => { h = Math.imul(h ^ (v | 0), 16777619); };
  add(w.tick); add(w.rng); add(w.events.length); add(w.nextId);
  for (const u of w.units) { add(u.id); add(u.x * 1000); add(u.y * 1000); add(u.hp * 100); }
  for (const b of w.buildings) { add(b.id); add(b.hp * 100); add(b.done); }
  for (const p of w.players) for (const r of RES) add(p.res[r]);
  return h >>> 0;
}

/** Drives a World forward. Holds only caches that can be rebuilt from it. */
export class Sim {
  w: World;
  private units = new Map<number, Unit>();
  private cells: Unit[][] = [];

  constructor(w: World) {
    this.w = w;
    this.index();
  }

  // ---------------------------------------------------------------- helpers

  private index() {
    this.units.clear();
    this.cells = Array.from({ length: 256 }, () => []);
    for (const u of this.w.units) {
      this.units.set(u.id, u);
      if (!u.aboard) this.cells[this.cell(u.x, u.y)].push(u);
    }
  }

  private cell(x: number, y: number) {
    return Math.min(15, Math.max(0, Math.floor(y / 4))) * 16 + Math.min(15, Math.max(0, Math.floor(x / 4)));
  }

  unit(id: number) { return this.units.get(id); }
  building(id: number) { return this.w.buildings.find((b) => b.id === id); }

  private rand() {
    this.w.rng = (this.w.rng + 0x6d2b79f5) >>> 0;
    let t = this.w.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private near(x: number, y: number, r: number, fn: (u: Unit, d: number) => void) {
    const x0 = Math.max(0, Math.floor((x - r) / 4)), x1 = Math.min(15, Math.floor((x + r) / 4));
    const y0 = Math.max(0, Math.floor((y - r) / 4)), y1 = Math.min(15, Math.floor((y + r) / 4));
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (const u of this.cells[cy * 16 + cx]) {
          if (u.hp <= 0 || u.aboard) continue;
          const d = dist(x, y, u.x, u.y);
          if (d <= r) fn(u, d);
        }
      }
    }
  }

  canSee(p: number, u: Unit) {
    return u.owner === p || (this.w.vis[p][tileOf(u.x, u.y)] === 2 && !u.hidden && !u.aboard);
  }

  sees(p: number, b: Building) {
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (this.w.vis[p][y * SIZE + x] === 2) return true;
    return false;
  }

  emit(type: EventType, owner: number, x: number, y: number, weight: 1 | 2 | 3, data: GameEvent["data"],
    link: { other?: number; causes?: number[]; decs?: number[] } = {}) {
    const w = this.w;
    const uniq = (a: number[] = []) => [...new Set(a.filter((v) => v > 0))];
    const e: GameEvent = {
      id: w.events.length + 1, tick: w.tick, type, owner, other: link.other ?? -1, x, y, weight,
      causes: uniq(link.causes), decs: uniq(link.decs), data,
    };
    w.events.push(e);
    return e.id;
  }

  place(x: number, y: number) { return placeName(this.w.places, x, y).name; }

  armor(u: Unit) {
    const p = this.w.players[u.owner];
    let a = UNITS[u.type].armor;
    if (isSoldier(u.type)) a += (p.techs.includes("mail") ? 2 : 0) + (p.techs.includes("plate") ? 2 : 0);
    return a;
  }

  pop(p: number) {
    let n = 0;
    for (const u of this.w.units) if (u.owner === p) n++;
    for (const b of this.w.buildings) if (b.owner === p) n += b.queue.length;
    return n;
  }

  cap(p: number) {
    let n = 0;
    for (const b of this.w.buildings) if (b.owner === p && b.done >= b.need) n += BUILDINGS[b.type].pop ?? 0;
    return Math.min(MAX_POP, n);
  }

  has(p: number, type: BuildingType) {
    return this.w.buildings.some((b) => b.owner === p && b.type === type && b.done >= b.need);
  }

  renown(p: number) {
    const w = this.w, pl = w.players[p];
    if (!pl.alive) return 0;
    let v = pl.plunder * 0.6;
    for (const b of w.buildings) if (b.owner === p) v += worth(BUILDINGS[b.type].cost) * (b.done / b.need) * (0.5 + (0.5 * b.hp) / BUILDINGS[b.type].hp);
    for (const u of w.units) if (u.owner === p) v += worth(UNITS[u.type].cost);
    for (const t of pl.techs) v += worth(TECHS[t].cost);
    return Math.round(v);
  }

  private can(p: Player, c: Stock) { return RES.every((r) => p.res[r] >= c[r]); }
  private pay(p: Player, c: Stock) { for (const r of RES) p.res[r] -= c[r]; }
  private lacks(p: Player, c: Stock) {
    return RES.filter((r) => p.res[r] < c[r]).map((r) => `${Math.ceil(c[r] - p.res[r])} more ${r}`).join(", ");
  }

  addUnit(type: UnitType, owner: number, x: number, y: number, dec: number): Unit {
    const u: Unit = {
      id: this.w.nextId++, type, owner, x, y, px: x, py: y, face: x < SIZE / 2 ? 1 : -1, hp: UNITS[type].hp, cd: 0, stun: 0,
      order: type === "fisher" ? { k: "fish", tile: -1, back: false } : isMilitary(type) ? { k: "guard", x, y } : { k: "idle" },
      dec, path: [], target: 0, carry: 0, carryRes: "", hidden: false, loud: 0, still: 0, run: 0, flee: 0, aboard: 0,
      squad: "", goal: -1, repath: 0, job: "",
    };
    this.w.units.push(u);
    this.units.set(u.id, u);
    this.cells[this.cell(x, y)]?.push(u);
    return u;
  }

  addBuilding(type: BuildingType, owner: number, x: number, y: number, dec: number): Building {
    const d = BUILDINGS[type];
    const b: Building = {
      id: this.w.nextId++, type, owner, x, y, w: d.w, h: d.h, hp: Math.ceil(d.hp * 0.1), done: 0, need: ticks(d.time) * 2,
      queue: [], research: null, rx: -1, ry: -1, cd: 0, dec, hit: -9999, hitBy: -1,
    };
    this.w.buildings.push(b);
    if (type !== "farm") this.footprint(b, 1);
    return b;
  }

  private footprint(b: Building, v: number) {
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) this.w.block[y * SIZE + x] = v;
  }

  // ---------------------------------------------------------------- commands

  /** Apply a decision at the current tick. Returns one line per command saying what came of it. */
  apply(rec: Pick<DecisionRecord, "id" | "player" | "commands">): string[] {
    const p = this.w.players[rec.player];
    if (!p?.alive || this.w.over) return [];
    return rec.commands.slice(0, 24).map((c) => {
      try {
        return this.command(p, c, rec.id);
      } catch {
        return `${c?.do ?? "command"} failed: it was malformed`;
      }
    });
  }

  private command(p: Player, c: Command, dec: number): string {
    if (c.do === "plan") {
      const name = String(c.name || "plan").slice(0, 40);
      if (!Array.isArray(c.then) || c.then.length === 0) return `plan "${name}" failed: it has no commands`;
      p.plans = p.plans.filter((q) => q.name !== name);
      if (p.plans.length >= MAX_PLANS) return `plan "${name}" failed: ${MAX_PLANS} plans already standing`;
      const event = this.emit("plan_set", p.id, "x" in c.when ? c.when.x : this.w.starts[p.id].x, "y" in c.when ? c.when.y : this.w.starts[p.id].y,
        1, { name, when: c.when }, { decs: [dec] });
      p.plans.push({ name, when: c.when, then: c.then.slice(0, 8), dec, event, tick: this.w.tick });
      return `plan "${name}" is standing`;
    }
    if (c.do === "cancel_plan") {
      p.plans = p.plans.filter((q) => q.name !== c.name);
      return `plan "${c.name}" cancelled`;
    }
    return this.basic(p, c, dec);
  }

  /** Turn selectors such as "archer:4", "idle:villager", "army", "@reeds" or "37" into units. */
  select(p: number, sel: string[] | undefined, x: number, y: number, want?: (u: Unit) => boolean): Unit[] {
    const out: Unit[] = [];
    const taken = new Set<number>();
    for (const raw of sel ?? []) {
      const s = String(raw).trim().toLowerCase();
      if (/^\d+$/.test(s)) {
        const u = this.units.get(Number(s));
        if (u && u.owner === p && u.hp > 0 && !taken.has(u.id) && (!want || want(u))) { taken.add(u.id); out.push(u); }
        continue;
      }
      let count = Infinity, idle = false, squad = "";
      let match: (u: Unit) => boolean = () => false;
      for (const part of s.split(":")) {
        if (/^\d+$/.test(part)) count = Number(part);
        else if (part === "idle") idle = true;
        else if (part.startsWith("@")) { squad = part.slice(1); match = (u) => u.squad.toLowerCase() === squad; }
        else if (part === "army" || part === "all") match = (u) => isMilitary(u.type) && u.type !== "galley";
        else {
          const type = (Object.keys(UNITS) as UnitType[]).find((t) => t === part || UNITS[t].plural === part || UNITS[t].label === part || `${t}s` === part);
          if (type) match = (u) => u.type === type;
        }
      }
      const pool = this.w.units.filter((u) => u.owner === p && u.hp > 0 && !u.aboard && !taken.has(u.id) && match(u) && (!want || want(u)) && (!idle || this.isIdle(u)));
      const busy = (u: Unit) => (this.isIdle(u) ? 0 : u.order.k === "gather" ? 6 : u.order.k === "guard" ? 2 : 14);
      pool.sort((a, b) => dist(a.x, a.y, x, y) + busy(a) - dist(b.x, b.y, x, y) - busy(b) || a.id - b.id);
      for (const u of pool.slice(0, count)) { taken.add(u.id); out.push(u); }
    }
    return out;
  }

  isIdle(u: Unit) { return u.order.k === "idle" || (u.order.k === "guard" && !u.target && u.path.length === 0); }

  private order(u: Unit, o: Order, dec: number) {
    if (u.order.k === "gather") u.job = u.order.res;
    u.order = o;
    u.dec = dec;
    u.path = [];
    u.goal = -1;
    u.repath = 0;
    u.target = 0;
    u.flee = 0;
  }

  private basic(p: Player, c: BasicCommand, dec: number): string {
    const w = this.w;
    switch (c.do) {
      case "say": {
        const text = String(c.text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
        if (!text) return "say failed: empty";
        const s = w.starts[p.id];
        this.emit("say", p.id, s.x, s.y, 1, { text }, { decs: [dec] });
        return "said";
      }
      case "squad": {
        const name = String(c.name ?? "").replace(/^@/, "").trim().slice(0, 24);
        const us = this.select(p.id, c.units, 0, 0);
        for (const u of us) u.squad = name;
        return us.length ? `squad @${name}: ${us.length} units` : `squad @${name} failed: no such units`;
      }
      case "train": {
        const d = UNITS[c.unit];
        if (!d) return `train failed: no unit called ${c.unit}`;
        if (d.needs && !this.has(p.id, d.needs)) return `train ${c.unit} failed: needs a finished ${d.needs}`;
        const shops = w.buildings.filter((b) => b.owner === p.id && d.from.includes(b.type) && b.done >= b.need);
        if (!shops.length) return `train ${c.unit} failed: needs a finished ${d.from.join(" or ")}`;
        const count = Math.max(1, Math.min(10, Math.floor(c.count ?? 1)));
        const cap = this.cap(p.id);
        let pop = this.pop(p.id), made = 0, why = "";
        for (; made < count; made++) {
          if (pop >= cap) { why = `population limit ${cap} reached, build a village`; break; }
          if (!this.can(p, d.cost)) { why = `need ${this.lacks(p, d.cost)}`; break; }
          const shop = shops.reduce((a, b) => (b.queue.length < a.queue.length ? b : a));
          if (shop.queue.length >= 8) { why = "queues are full"; break; }
          this.pay(p, d.cost);
          shop.queue.push({ unit: c.unit, left: ticks(d.time), dec });
          if (c.x !== undefined && c.y !== undefined) { shop.rx = clampTile(c.x); shop.ry = clampTile(c.y); }
          pop++;
        }
        return made === count ? `training ${made} ${made > 1 ? d.plural : d.label}` : `trained ${made} of ${count} ${d.plural}: ${why}`;
      }
      case "research": {
        const d = TECHS[c.tech];
        if (!d) return `research failed: no such work as ${c.tech}`;
        if (p.techs.includes(c.tech)) return `research ${c.tech} failed: already known`;
        if (d.needs && !p.techs.includes(d.needs)) return `research ${c.tech} failed: needs ${d.needs} first`;
        if (w.buildings.some((b) => b.owner === p.id && b.research?.tech === c.tech)) return `research ${c.tech} is already on the anvil`;
        const smith = w.buildings.find((b) => b.owner === p.id && b.type === "blacksmith" && b.done >= b.need && !b.research);
        if (!smith) return `research ${c.tech} failed: needs a free blacksmith`;
        if (!this.can(p, d.cost)) return `research ${c.tech} failed: need ${this.lacks(p, d.cost)}`;
        this.pay(p, d.cost);
        smith.research = { tech: c.tech, left: ticks(d.time), dec };
        return `forging ${d.label}`;
      }
      case "gather": {
        if (!RES.includes(c.resource)) return `gather failed: unknown resource ${c.resource}`;
        const us = this.select(p.id, c.units, c.x ?? w.starts[p.id].x, c.y ?? w.starts[p.id].y, (u) => u.type === "villager");
        if (!us.length) return "gather failed: no such villagers";
        for (const u of us) {
          this.order(u, {
            k: "gather", res: c.resource, tile: -1, farm: 0, back: false,
            nx: c.x === undefined ? -1 : clampTile(c.x), ny: c.y === undefined ? -1 : clampTile(c.y),
          }, dec);
          u.job = c.resource;
          if (u.carryRes !== c.resource) u.carry = 0;
        }
        return `${us.length} gathering ${c.resource}`;
      }
      case "build": {
        const d = BUILDINGS[c.building];
        if (!d) return `build failed: no building called ${c.building}`;
        if (c.building === "keep") return "build failed: a keep cannot be rebuilt";
        if (!this.can(p, d.cost)) return `build ${c.building} failed: need ${this.lacks(p, d.cost)}`;
        const spot = this.site(p.id, c.building, clampTile(c.x), clampTile(c.y));
        if (!spot) return `build ${c.building} failed: no room near ${clampTile(c.x)},${clampTile(c.y)}${c.building === "dock" ? " that touches water" : ""} on explored ground`;
        const crew = c.units?.length
          ? this.select(p.id, c.units, spot[0], spot[1], (u) => u.type === "villager")
          : this.select(p.id, ["villager:2"], spot[0], spot[1], (u) => u.order.k !== "build" && u.order.k !== "pave" && u.order.k !== "lay");
        if (!crew.length) return `build ${c.building} failed: no free villagers`;
        this.pay(p, d.cost);
        const b = this.addBuilding(c.building, p.id, spot[0], spot[1], dec);
        for (const u of crew) this.order(u, { k: "build", id: b.id }, dec);
        return `raising a ${d.label} at ${b.x},${b.y} with ${crew.length}`;
      }
      case "repair": {
        const b = this.building(Number(c.building));
        if (!b || b.owner !== p.id) return "repair failed: not your building";
        const crew = this.select(p.id, c.units?.length ? c.units : ["villager:2"], b.x, b.y, (u) => u.type === "villager");
        if (!crew.length) return "repair failed: no free villagers";
        for (const u of crew) this.order(u, { k: "build", id: b.id }, dec);
        return `${crew.length} repairing the ${BUILDINGS[b.type].label}`;
      }
      case "road": {
        const a = clampTile(c.y) * SIZE + clampTile(c.x), z = clampTile(c.y2) * SIZE + clampTile(c.x2);
        const s0 = spread(w, tx(a), ty(a), 1, "foot")[0], s1 = spread(w, tx(z), ty(z), 1, "foot")[0];
        if (s0 === undefined || s1 === undefined) return "road failed: no ground there";
        const tiles = [s0, ...findPath(w, s0, s1, "foot")].filter((i) => !w.road[i]).slice(0, 40);
        if (!tiles.length) return "road failed: already paved";
        const cost = stock(0, tiles.length * 2);
        if (!this.can(p, cost)) return `road failed: need ${this.lacks(p, cost)}`;
        const crew = this.select(p.id, c.units?.length ? c.units : ["villager:1"], tx(s0), ty(s0), (u) => u.type === "villager");
        if (!crew.length) return "road failed: no free villagers";
        this.pay(p, cost);
        crew.slice(0, 4).forEach((u, k, all) => {
          const mine = tiles.filter((_, i) => i % all.length === k);
          this.order(u, { k: "pave", tiles: mine, left: 0 }, dec);
        });
        return `paving ${tiles.length} tiles of road`;
      }
      case "chains": {
        if (!this.has(p.id, "blacksmith")) return "chains failed: needs a finished blacksmith";
        const x = clampTile(c.x), y = clampTile(c.y), x2 = clampTile(c.x2 ?? c.x), y2 = clampTile(c.y2 ?? c.y);
        const n = Math.max(1, Math.min(MAX_CHAINS_PER_ORDER, Math.max(Math.abs(x2 - x), Math.abs(y2 - y)) + 1));
        const tiles: number[] = [];
        const free = (i: number) => isLand(w.terrain[i]) && !tiles.includes(i) && !w.traps.some((t) => t.tile === i);
        for (let k = 0; k < n; k++) {
          const lx = n === 1 ? x : x + ((x2 - x) * k) / (n - 1), ly = n === 1 ? y : y + ((y2 - y) * k) / (n - 1);
          // Chains only stay secret under cover, so slide each one into nearby tall grass if there is any.
          const i = spread(w, lx, ly, 1, "foot", (j) => free(j) && w.terrain[j] === T.tall, 3)[0] ?? spread(w, lx, ly, 1, "foot", free, 2)[0];
          if (i !== undefined) tiles.push(i);
        }
        const cost = stock(0, 0, 0, CHAIN_COST.iron * tiles.length);
        if (!tiles.length) return "chains failed: no ground there";
        if (!this.can(p, cost)) return `chains failed: need ${this.lacks(p, cost)}`;
        const crew = this.select(p.id, c.units?.length ? c.units : ["villager:1"], x, y, (u) => u.type === "villager");
        if (!crew.length) return "chains failed: no free villagers";
        this.pay(p, cost);
        this.order(crew[0], { k: "lay", tiles, left: 0 }, dec);
        const covered = tiles.filter((i) => w.terrain[i] === T.tall || w.terrain[i] === T.forest).length;
        return `laying ${tiles.length} chains near ${x},${y}, ${covered} of them under cover`;
      }
      case "move": case "attack": case "guard": case "retreat": case "ambush": {
        let x = 0, y = 0;
        const haven = c.do === "retreat" ? this.haven(p.id) : null;
        if (c.do === "retreat") { x = haven!.x; y = haven!.y; } else { x = clampTile(c.x); y = clampTile(c.y); }
        const us = this.select(p.id, c.units, x, y, (u) => u.type !== "fisher" || c.do === "move");
        if (!us.length) return `${c.do} failed: no such units`;
        if (c.do === "ambush") return this.setAmbush(p, us, x, y, c.trigger ?? 4.5, dec);
        for (const d of ["foot", "horse", "boat"] as Domain[]) {
          const mine = us.filter((u) => domainOf(u.type) === d);
          if (!mine.length) continue;
          const slots = spread(w, x, y, mine.length, d);
          mine.forEach((u, i) => {
            const s = slots[i % Math.max(1, slots.length)] ?? tileOf(u.x, u.y);
            const o: Order = c.do === "attack" ? { k: "attack", x: tx(s), y: ty(s), target: 0, arrived: false }
              : c.do === "guard" ? { k: "guard", x: tx(s), y: ty(s) }
              : c.do === "retreat" ? { k: "retreat", x: tx(s), y: ty(s) }
              : { k: "move", x: tx(s), y: ty(s) };
            this.order(u, o, dec);
          });
        }
        return `${us.length} units: ${c.do}${c.do === "retreat" ? "ing" : ` to ${x},${y}`}`;
      }
      case "ferry": return this.setFerry(p, c.units, clampTile(c.x), clampTile(c.y), dec);
      default:
        return `unknown command ${(c as { do?: string }).do}`;
    }
  }

  private haven(p: number) {
    const own = this.w.buildings.filter((b) => b.owner === p && b.done >= b.need);
    const b = own.find((q) => q.type === "hospital") ?? own.find((q) => q.type === "keep") ?? own[0];
    return b ? { x: b.x + 1, y: b.y + b.h + 1 } : { x: this.w.starts[p].x, y: this.w.starts[p].y };
  }

  private setAmbush(p: Player, us: Unit[], x: number, y: number, trigger: number, dec: number): string {
    const w = this.w;
    const foot = us.filter((u) => UNITS[u.type].kind === "foot");
    if (!foot.length) return "ambush failed: only spearmen and archers can hide";
    const slots = spread(w, x, y, foot.length, "foot", (i) => w.terrain[i] === T.forest, 7);
    if (slots.length < Math.min(2, foot.length)) return `ambush failed: no forest near ${x},${y} to hide in`;
    const group = w.nextId++;
    w.groups[group] = { set: 0, sprung: 0 };
    const r = Math.max(2, Math.min(7, Number(trigger) || 4.5));
    foot.forEach((u, i) => {
      const s = slots[i % slots.length];
      this.order(u, { k: "ambush", x: tx(s), y: ty(s), r, group, sprung: 0 }, dec);
    });
    return `${foot.length} going to ground near ${x},${y}, will strike at ${r} tiles`;
  }

  private setFerry(p: Player, sel: string[], x: number, y: number, dec: number): string {
    const w = this.w;
    const crew = this.select(p.id, sel, x, y, (u) => !isBoat(u.type)).slice(0, 24);
    if (!crew.length) return "ferry failed: no such units";
    const boats = w.units.filter((u) => u.owner === p.id && u.type === "galley" && u.order.k !== "ferry");
    if (!boats.length) return "ferry failed: no free galley";
    boats.sort((a, b) => dist(a.x, a.y, crew[0].x, crew[0].y) - dist(b.x, b.y, crew[0].x, crew[0].y) || a.id - b.id);
    let loaded = 0;
    for (const boat of boats) {
      const group = crew.slice(loaded, loaded + GALLEY_CAPACITY);
      if (!group.length) break;
      const here = tileOf(group[0].x, group[0].y);
      const load = this.shore(boat, here), land = this.shore(boat, y * SIZE + x);
      if (load < 0 || land < 0) return "ferry failed: no shore this galley can reach";
      this.order(boat, { k: "ferry", phase: "load", load, land, since: w.tick, expect: group.map((u) => u.id), x, y }, dec);
      for (const u of group) this.order(u, { k: "board", boat: boat.id, x: tx(load), y: ty(load) }, dec);
      loaded += group.length;
    }
    return loaded === crew.length ? `ferrying ${loaded} units to ${x},${y}` : `ferrying ${loaded} of ${crew.length} units: not enough galleys`;
  }

  /** Water tile next to land, reachable by this boat, closest to a goal. */
  private shore(boat: Unit, goal: number): number {
    const w = this.w;
    const start = tileOf(boat.x, boat.y);
    const seen = new Uint8Array(SIZE * SIZE);
    const queue = [start];
    seen[start] = 1;
    let best = -1, bd = 1e9;
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q], x = i % SIZE, y = (i - x) / SIZE;
      let coast = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
        const j = ny * SIZE + nx;
        if (tileCost(w, j, "foot") > 0) coast = true;
        if (!seen[j] && tileCost(w, j, "boat") > 0) { seen[j] = 1; queue.push(j); }
      }
      if (coast) {
        const d = dist(tx(i), ty(i), tx(goal), ty(goal));
        if (d < bd) { bd = d; best = i; }
      }
    }
    return best;
  }

  /** Nearest legal building site to a tile, or null. */
  site(p: number, type: BuildingType, x: number, y: number): [number, number] | null {
    const reach = type === "dock" ? 9 : 6;
    for (let r = 0; r <= reach; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) === r && this.fits(p, type, x + dx, y + dy)) return [x + dx, y + dy];
        }
      }
    }
    return null;
  }

  fits(p: number, type: BuildingType, x: number, y: number): boolean {
    const w = this.w, d = BUILDINGS[type];
    if (x < 1 || y < 1 || x + d.w >= SIZE || y + d.h >= SIZE) return false;
    for (let j = y; j < y + d.h; j++) {
      for (let i = x; i < x + d.w; i++) {
        const k = j * SIZE + i, t = w.terrain[k];
        if ((t !== T.grass && t !== T.tall && t !== T.hill) || w.node[k] !== N.none || w.block[k] || w.vis[p][k] === 0) return false;
      }
    }
    // Leave a lane around everything so units are never walled in.
    for (const b of w.buildings) {
      const gap = b.type === "farm" && type === "farm" ? 0 : 1;
      if (x < b.x + b.w + gap && b.x < x + d.w + gap && y < b.y + b.h + gap && b.y < y + d.h + gap) return false;
    }
    if (type === "dock") {
      let wet = 0;
      for (let j = y - 1; j <= y + d.h; j++) {
        for (let i = x - 1; i <= x + d.w; i++) if (w.terrain[j * SIZE + i] === T.water) wet++;
      }
      return wet >= 2;
    }
    return true;
  }

  // ---------------------------------------------------------------- movement

  /** Walk toward a point. 0 = on the way, 1 = there, 2 = as close as it can get. */
  private go(u: Unit, x: number, y: number, tol: number): 0 | 1 | 2 {
    const w = this.w;
    if (dist(u.x, u.y, x, y) <= tol) { u.path = []; u.goal = -1; return 1; }
    const goal = tileOf(x, y), here = tileOf(u.x, u.y);
    if (u.goal !== goal && w.tick >= u.repath) {
      u.path = findPath(w, here, goal, domainOf(u.type), this.avoid(u.owner));
      u.goal = goal;
      u.repath = w.tick + (u.path.length > 12 ? 10 : 5);
    }
    if (u.path.length) { this.step(u, tx(u.path[0]), ty(u.path[0]), true); return 0; }
    if (here === goal) { this.step(u, x, y, false); return 0; }
    if (w.tick >= u.repath) {
      u.goal = -1;
      u.repath = w.tick + 30;
      const path = findPath(w, here, goal, domainOf(u.type), this.avoid(u.owner));
      if (path.length) { u.path = path; u.goal = goal; return 0; }
    }
    return 2;
  }

  private avoid(p: number) {
    const known = this.w.traps.filter((t) => t.owner !== p && t.known & (1 << p));
    return known.length ? known.map((t) => t.tile) : undefined;
  }

  private step(u: Unit, x: number, y: number, along: boolean) {
    const w = this.w;
    const here = tileOf(u.x, u.y);
    if (along && tileCost(w, tileOf(x, y), domainOf(u.type)) === 0) { u.path = []; u.goal = -1; return; }
    const cost = tileCost(w, here, domainOf(u.type)) || 1;
    const pace = UNITS[u.type].speed / TPS / cost;
    const d = dist(u.x, u.y, x, y);
    if (Math.abs(x - u.x) > 0.08) u.face = x > u.x ? 1 : -1;
    if (d <= pace) {
      u.x = x; u.y = y;
      if (along) u.path.shift();
    } else {
      u.x += ((x - u.x) / d) * pace;
      u.y += ((y - u.y) / d) * pace;
    }
    u.still = 0;
    if (UNITS[u.type].kind === "cavalry") u.run = w.terrain[here] === T.forest ? 0 : u.run + Math.min(d, pace);
  }

  // ---------------------------------------------------------------- combat

  private acquire(u: Unit, x: number, y: number, r: number): Unit | undefined {
    let best: Unit | undefined, bd = 1e9;
    const naval = isBoat(u.type), ranged = UNITS[u.type].range > 2;
    this.near(x, y, r, (t) => {
      if (t.owner === u.owner || !this.canSee(u.owner, t)) return;
      if (!ranged && isBoat(t.type) !== naval) return;
      let d = dist(u.x, u.y, t.x, t.y);
      if (t.type === "villager" || t.type === "scout" || t.type === "fisher") d += 2.5;
      if (u.type === "spearman" && t.type === "knight") d -= 1.5;
      if (u.type === "knight" && t.type === "archer") d -= 2;
      if (d < bd || (d === bd && best && t.id < best.id)) { bd = d; best = t; }
    });
    return best;
  }

  /** Fight anything hostile within reach of a post. Returns false when there is nothing to fight. */
  private fight(u: Unit, cx: number, cy: number, leash: number): boolean {
    if (UNITS[u.type].atk === 0) return false;
    let t = u.target ? this.units.get(u.target) : undefined;
    if (t && (t.hp <= 0 || t.aboard || !this.canSee(u.owner, t) || dist(t.x, t.y, cx, cy) > leash + 1.5)) t = undefined;
    if (!t || (this.w.tick + u.id) % 5 === 0) t = this.acquire(u, u.x, u.y, Math.min(leash, UNITS[u.type].sight)) ?? t;
    if (t && dist(t.x, t.y, cx, cy) > leash + 1.5) t = undefined;
    u.target = t?.id ?? 0;
    if (!t) return false;
    const reach = UNITS[u.type].range + 0.15;
    if (dist(u.x, u.y, t.x, t.y) <= reach) {
      u.path = [];
      u.goal = -1;
      if (Math.abs(t.x - u.x) > 0.1) u.face = t.x > u.x ? 1 : -1;
      if (u.cd <= 0) this.strike(u, t);
      return true;
    }
    const got = this.go(u, t.x, t.y, UNITS[u.type].range * 0.92);
    if (got === 2) { u.target = 0; return false; }
    return true;
  }

  private assault(u: Unit, r: number): boolean {
    if (UNITS[u.type].atk === 0) return false;
    let best: Building | undefined, bd = r;
    for (const b of this.w.buildings) {
      if (b.owner === u.owner || !this.sees(u.owner, b)) continue;
      const d = rectDist(b, u.x, u.y) + (b.type === "farm" ? 2 : 0) - (b.type === "keep" ? 1 : 0);
      if (d < bd) { bd = d; best = b; }
    }
    if (!best) return false;
    const reach = Math.max(1.2, UNITS[u.type].range);
    if (rectDist(best, u.x, u.y) <= reach) {
      u.path = [];
      u.goal = -1;
      if (u.cd <= 0) this.batter(u, best);
      return true;
    }
    return this.go(u, best.x + best.w / 2, best.y + best.h / 2, 0.5) === 0;
  }

  private strike(u: Unit, t: Unit) {
    const w = this.w, d = UNITS[u.type], me = w.players[u.owner];
    u.cd = ticks(d.cooldown);
    u.loud = w.tick + LOUD_FOR;
    const ambush = u.order.k === "ambush" && u.order.sprung > 0 && w.tick - u.order.sprung <= 8;
    const battle = this.clash(u, t);
    if (d.range > 2) {
      const pen = (me.techs.includes("bodkin") && u.type === "archer" ? 4 : 1) + (ambush ? 1 : 0);
      this.shoot(u.x, u.y, u.owner, t, d.atk * (ambush ? 2 : 1) * (w.terrain[tileOf(u.x, u.y)] === T.hill ? 1.2 : 1), pen, u, battle);
      return;
    }
    let dmg = d.atk + (me.techs.includes("blades") && isSoldier(u.type) ? 3 : 0);
    if (u.type === "spearman" && UNITS[t.type].kind === "cavalry") dmg += 14;
    if (ambush) dmg *= 1.6;
    if (u.type === "knight" && u.run >= CHARGE_RUN) {
      if (t.type === "spearman" && t.still >= 3 && t.stun <= 0) {
        // A braced spear wall stops a charge and wounds the horse.
        this.hurt(u, 20, t, battle);
      } else {
        dmg *= CHARGE_MULT;
        battle.charges++;
        this.fxAt("dust", u.x, u.y, t.x, t.y, u.owner);
        if (battle.charges === 3) {
          const id = this.emit("charge", u.owner, t.x, t.y, 2, { place: this.place(t.x, t.y) },
            { other: t.owner, causes: [battle.started, me.spotEvent[t.owner]], decs: [u.dec] });
          battle.causes.push(id);
        }
      }
    }
    u.run = 0;
    this.fxAt("hit", t.x, t.y, u.x, u.y, u.owner);
    this.hurt(t, Math.max(1, dmg - this.armor(t)), u, battle);
  }

  private shoot(x: number, y: number, owner: number, t: Unit, atk: number, pen: number, by: Unit | null, battle: Battle) {
    const armor = this.armor(t);
    const glance = this.rand() < glanceChance(armor, pen);
    this.fxAt("arrow", x, y, t.x, t.y, owner);
    if (glance) {
      this.fxAt("clang", t.x, t.y, x, y, t.owner);
      const n = (battle.glances[t.owner] = (battle.glances[t.owner] ?? 0) + 1);
      if (n === 4) {
        const p = this.w.players[t.owner];
        const tech = p.techs.includes("plate") ? "plate" : p.techs.includes("mail") ? "mail" : "";
        const id = this.emit("glance", t.owner, t.x, t.y, 2, { unit: t.type, tech, place: this.place(t.x, t.y) },
          { other: owner, causes: [tech ? p.techEvent[tech as Tech] ?? 0 : 0, battle.started], decs: [t.dec] });
        battle.causes.push(id);
      }
      if (by) this.wake(t, by);
      return;
    }
    this.hurt(t, Math.max(1, atk - Math.max(0, armor - pen) * 0.8), by, battle, owner);
  }

  /** React to being attacked: villagers bolt, idle soldiers turn on the attacker. */
  private wake(t: Unit, by: Unit) {
    const w = this.w;
    w.players[t.owner].hurt = w.tick;
    t.loud = w.tick + LOUD_FOR;
    if (t.type === "villager" || t.type === "scout") {
      if (t.order.k !== "move" && t.order.k !== "retreat") t.flee = w.tick + ticks(6);
    } else if (!t.target && t.order.k === "guard" && this.canSee(t.owner, by)) t.target = by.id;
  }

  private hurt(t: Unit, dmg: number, by: Unit | null, battle: Battle, owner = by?.owner ?? -1) {
    if (t.hp <= 0) return;
    t.hp -= dmg;
    if (by) this.wake(t, by);
    else this.w.players[t.owner].hurt = this.w.tick;
    if (t.hp > 0) return;
    if (this.rescue(t)) return;
    t.hp = 0;
    this.fxAt("fall", t.x, t.y, t.x, t.y, t.owner);
    this.lose(t, owner, battle, by);
  }

  private lose(t: Unit, owner: number, battle: Battle | null, by: Unit | null) {
    const w = this.w, p = w.players[t.owner];
    p.losses++;
    if (owner >= 0) {
      w.players[owner].kills++;
      w.players[owner].plunder += worth(UNITS[t.type].cost);
    }
    if (battle) {
      const lost = (battle.lost[t.owner] ??= {});
      lost[t.type] = (lost[t.type] ?? 0) + 1;
      battle.lostValue[t.owner] = (battle.lostValue[t.owner] ?? 0) + worth(UNITS[t.type].cost);
    }
    if (t.type === "villager" && owner >= 0 && w.tick - p.raidedAt > ticks(30)) {
      p.raidedAt = w.tick;
      this.emit("raid", owner, t.x, t.y, 2, { place: this.place(t.x, t.y) }, { other: t.owner, decs: [by?.dec ?? 0] });
    }
    if (t.type === "galley") {
      for (const u of w.units) {
        if (u.aboard === t.id && u.hp > 0) { u.hp = 0; this.lose(u, owner, battle, by); }
      }
    }
  }

  private rescue(t: Unit): boolean {
    if (!isSoldier(t.type)) return false;
    const w = this.w;
    for (const b of w.buildings) {
      if (b.owner !== t.owner || b.type !== "hospital" || b.done < b.need || b.cd > 0) continue;
      if (rectDist(b, t.x, t.y) > 14 || this.rand() > 0.55) continue;
      const spot = spread(w, b.x + b.w / 2, b.y + b.h / 2, 1, "foot")[0];
      if (spot === undefined) continue;
      b.cd = ticks(3);
      t.hp = UNITS[t.type].hp * 0.25;
      t.x = t.px = tx(spot); t.y = t.py = ty(spot);
      this.order(t, { k: "guard", x: t.x, y: t.y }, t.dec);
      t.stun = ticks(8);
      const p = w.players[t.owner];
      if (w.tick - p.savedAt > ticks(25)) {
        this.emit("saved", t.owner, t.x, t.y, 1, { unit: t.type }, { decs: [b.dec] });
        p.savedAt = w.tick;
      }
      return true;
    }
    return false;
  }

  private batter(u: Unit, b: Building) {
    const w = this.w, d = UNITS[u.type];
    u.cd = ticks(d.cooldown);
    u.loud = w.tick + LOUD_FOR;
    u.run = 0;
    if (d.range > 2) this.fxAt("arrow", u.x, u.y, b.x + b.w / 2, b.y + b.h / 2, u.owner);
    else this.fxAt("hit", u.x + u.face * 0.7, u.y, u.x, u.y, u.owner);
    const mult = u.type === "ram" ? 1 : u.type === "galley" ? 0.7 : u.type === "archer" ? 0.18 : u.type === "knight" ? 0.55 : 0.6;
    this.damage(b, Math.max(1, d.atk * mult), u);
  }

  private damage(b: Building, dmg: number, by: Unit) {
    const w = this.w, p = w.players[b.owner];
    b.hp -= dmg;
    b.hit = w.tick;
    b.hitBy = by.owner;
    p.hurt = w.tick;
    if (b.hp > 0) return;
    b.hp = 0;
    if (b.type !== "farm") this.footprint(b, 0);
    const foe = w.players[by.owner];
    foe.razed++;
    foe.plunder += worth(BUILDINGS[b.type].cost);
    const near = this.battleAt(b.x, b.y, 10);
    const event = this.emit("razed", by.owner, b.x + b.w / 2, b.y + b.h / 2, b.type === "keep" ? 3 : b.type === "farm" ? 1 : 2,
      { building: b.type, place: this.place(b.x, b.y) }, { other: b.owner, causes: [near?.started ?? 0], decs: [by.dec] });
    if (b.type === "keep") this.eliminate(b.owner, by.owner, event);
  }

  private eliminate(p: number, by: number, cause: number) {
    const w = this.w;
    w.players[p].alive = false;
    w.players[p].plans = [];
    for (const u of w.units) if (u.owner === p) u.hp = 0;
    for (const b of w.buildings) if (b.owner === p) { b.hp = 0; if (b.type !== "farm") this.footprint(b, 0); }
    w.traps = w.traps.filter((t) => t.owner !== p);
    const { x, y } = w.starts[p];
    const event = this.emit("fallen", by, x, y, 3, {}, { other: p, causes: [cause] });
    const left = w.players.filter((q) => q.alive);
    if (left.length === 1) this.finish(left[0].id, "conquest", event);
  }

  private finish(winner: number, reason: "conquest" | "renown", cause: number) {
    const w = this.w;
    if (w.over) return;
    const { x, y } = w.starts[winner];
    this.emit("victory", winner, x, y, 3, { reason, renown: w.players.map((p) => this.renown(p.id)) }, { causes: [cause] });
    w.over = { winner, reason, tick: w.tick };
  }

  private fxAt(k: Fx["k"], x: number, y: number, x2: number, y2: number, owner: number) {
    this.w.fx.push({ k, tick: this.w.tick, x, y, x2, y2, owner });
  }

  // ---------------------------------------------------------------- battles

  private battleAt(x: number, y: number, r: number) {
    return this.w.battles.find((b) => dist(b.x, b.y, x, y) <= r);
  }

  private clash(a: { owner: number; id: number; type?: UnitType; dec: number; x: number; y: number }, t: Unit): Battle {
    const w = this.w;
    let b = w.battles.find((q) => dist(q.x, q.y, t.x, t.y) <= 9);
    if (!b) {
      b = {
        id: w.nextId++, start: w.tick, last: w.tick, x: t.x, y: t.y, sides: [], fighters: [], force: {}, lost: {}, lostValue: {}, glances: {},
        charges: 0, started: 0, place: "", nth: 0, causes: [], decs: [],
      };
      w.battles.push(b);
    }
    b.last = w.tick;
    b.x += (t.x - b.x) * 0.04;
    b.y += (t.y - b.y) * 0.04;
    for (const o of [a.owner, t.owner]) if (!b.sides.includes(o)) b.sides.push(o);
    const enlist = (id: number, owner: number) => {
      if (b.fighters.includes(id)) return;
      b.fighters.push(id);
      b.force[owner] = (b.force[owner] ?? 0) + 1;
    };
    if (a.type && isMilitary(a.type)) enlist(a.id, a.owner);
    if (isMilitary(t.type)) enlist(t.id, t.owner);
    for (const d of [a.dec, t.dec]) if (d && !b.decs.includes(d)) b.decs.push(d);
    if (!b.started && b.fighters.length >= 5) {
      b.place = this.place(b.x, b.y);
      b.nth = w.battleNames[b.place] = (w.battleNames[b.place] ?? 0) + 1;
      const [p, q] = b.sides;
      b.started = this.emit("battle", p, b.x, b.y, 2, { place: b.place, nth: b.nth, sides: b.sides.slice() },
        { other: q, causes: [...b.causes, w.players[p].spotEvent[q], w.players[q].spotEvent[p]], decs: b.decs });
    }
    return b;
  }

  private settle() {
    const w = this.w;
    for (const b of w.battles) {
      if (w.tick - b.last < ticks(5) || !b.started) continue;
      const value = (o: number) => b.lostValue[o] ?? 0;
      const total = b.sides.reduce((s, o) => s + value(o), 0);
      // A passer-by who lost nothing did not win: only sides that committed soldiers count.
      const ranked = b.sides.filter((o) => (b.force[o] ?? 0) >= 2 || value(o) > 0).sort((p, q) => value(p) - value(q));
      const winner = ranked.length > 1 && (b.force[ranked[0]] ?? 0) >= 2 && total > 0 && value(ranked[ranked.length - 1]) > value(ranked[0]) * 1.25 + 30 ? ranked[0] : -1;
      const end = this.emit("battle_end", winner, b.x, b.y, 3, {
        place: b.place, nth: b.nth, sides: b.sides.slice(), lost: structuredClone(b.lost), glances: { ...b.glances },
        charges: b.charges, fighters: b.fighters.length, seconds: Math.round((b.last - b.start) / TPS), start: b.start,
      }, { other: ranked[ranked.length - 1], causes: [b.started, ...b.causes], decs: b.decs });
      // The players who stayed out of it: what did they do with the time?
      for (const p of w.players) {
        if (!p.alive || b.sides.includes(p.id)) continue;
        const did = w.events.filter((e) => e.owner === p.id && e.tick >= b.start &&
          (e.type === "built" || e.type === "founded" || e.type === "research" || e.type === "launched" || e.type === "landed" || e.type === "muster"));
        if (did.length >= 2) {
          const last = did[did.length - 1];
          this.emit("meanwhile", p.id, last.x, last.y, 2, {
            place: b.place, did: did.slice(-4).map((e) => ({ type: e.type, ...e.data })),
          }, { causes: [end, ...did.slice(-4).map((e) => e.id)], decs: did.slice(-4).flatMap((e) => e.decs) });
        }
      }
    }
    w.battles = w.battles.filter((b) => w.tick - b.last < ticks(5));
  }

  // ---------------------------------------------------------------- one tick

  tick() {
    const w = this.w;
    if (w.over) return;
    w.tick++;
    w.fx = w.fx.filter((f) => w.tick - f.tick < 8);
    this.index();
    if (w.tick % 2 === 0) this.checkPlans();
    for (const b of w.buildings) if (b.hp > 0) this.runBuilding(b);
    for (const u of w.units) {
      u.px = u.x; u.py = u.y;
      if (u.hp > 0) this.runUnit(u);
    }
    this.separate();
    this.springTraps();
    if (w.units.some((u) => u.hp <= 0)) w.units = w.units.filter((u) => u.hp > 0);
    if (w.buildings.some((b) => b.hp <= 0)) w.buildings = w.buildings.filter((b) => b.hp > 0);
    if (w.tick % VISION_EVERY === 0) { this.index(); this.see(); }
    this.settle();
    if (w.tick % ticks(5) === 0) for (const p of w.players) p.history.push(this.renown(p.id));
    if (!w.over && w.tick >= ticks(w.setup.timeLimit)) {
      const best = w.players.filter((p) => p.alive).sort((a, b) => this.renown(b.id) - this.renown(a.id) || a.id - b.id)[0];
      this.finish(best.id, "renown", 0);
    }
  }

  private checkPlans() {
    const w = this.w;
    for (const p of w.players) {
      if (!p.alive || !p.plans.length) continue;
      for (const plan of p.plans.slice()) {
        const hit = this.met(p, plan.when, plan.tick);
        if (!hit) continue;
        p.plans = p.plans.filter((q) => q !== plan);
        this.emit("plan_fired", p.id, hit.x, hit.y, 2, { name: plan.name, when: plan.when, lead: Math.round((w.tick - plan.tick) / TPS) },
          { other: hit.foe, causes: [plan.event, hit.foe >= 0 ? p.spotEvent[hit.foe] : 0], decs: [plan.dec] });
        for (const c of plan.then) {
          try { this.basic(p, c, plan.dec); } catch { /* a malformed order inside a plan is simply lost */ }
        }
      }
    }
  }

  private met(p: Player, c: Condition, since: number): { x: number; y: number; foe: number } | null {
    const home = { ...this.w.starts[p.id], foe: -1 };
    switch (c.if) {
      case "enemy_near": {
        let n = 0, foe = -1;
        this.near(Number(c.x), Number(c.y), Math.max(1, Math.min(14, Number(c.r ?? 7))), (u) => {
          if (u.owner !== p.id && this.canSee(p.id, u) && (c.unit && c.unit !== "any" ? u.type === c.unit : isMilitary(u.type))) { n++; foe = u.owner; }
        });
        return n >= (c.count ?? 1) ? { x: Number(c.x), y: Number(c.y), foe } : null;
      }
      case "attacked": return p.hurt > since && this.w.tick - p.hurt <= 3 ? home : null;
      case "have": return RES.every((r) => p.res[r] >= (c[r] ?? 0)) ? home : null;
      case "built": return this.has(p.id, c.building) ? home : null;
      case "researched": return p.techs.includes(c.tech) ? home : null;
      case "time": return this.w.tick >= ticks(Number(c.at)) ? home : null;
      default: return null;
    }
  }

  private runBuilding(b: Building) {
    const w = this.w, d = BUILDINGS[b.type], p = w.players[b.owner];
    if (b.done < b.need) return;
    if (b.cd > 0) b.cd--;
    if (b.queue.length) {
      const job = b.queue[0];
      if (--job.left <= 0) {
        b.queue.shift();
        this.deploy(b, job.unit, job.dec, p);
      }
    }
    if (b.research && --b.research.left <= 0) {
      const { tech, dec } = b.research;
      b.research = null;
      p.techs.push(tech);
      p.techEvent[tech] = this.emit("research", b.owner, b.x + 1, b.y + 1, 2, { tech }, { decs: [dec] });
    }
    if (d.atk && b.cd <= 0) {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      let t: Unit | undefined, bd = 1e9;
      this.near(cx, cy, d.range!, (u, dd) => {
        if (u.owner !== b.owner && this.canSee(b.owner, u) && dd < bd) { bd = dd; t = u; }
      });
      if (t) {
        b.cd = ticks(1.7);
        this.shoot(cx, cy - 0.6, b.owner, t, d.atk, 1, null, this.clash({ owner: b.owner, id: b.id, dec: b.dec, x: cx, y: cy }, t));
      }
    }
    if (b.type === "hospital") {
      this.near(b.x + 1, b.y + 1, 6.5, (u) => {
        const max = UNITS[u.type].hp;
        if (u.owner === b.owner && u.hp < max && !isBoat(u.type) && u.type !== "ram") {
          u.hp = Math.min(max, u.hp + 2.2 / TPS);
          if ((w.tick + u.id) % 8 === 0) this.fxAt("heal", u.x, u.y, u.x, u.y, u.owner);
        }
      });
    }
  }

  private deploy(b: Building, type: UnitType, dec: number, p: Player) {
    const w = this.w;
    const rally = b.rx >= 0 ? { x: b.rx, y: b.ry } : null;
    const spot = spread(w, b.x + b.w / 2, b.y + b.h, 1, domainOf(type), isBoat(type) ? undefined : (i) => ty(i) > b.y)[0]
      ?? spread(w, b.x + b.w / 2, b.y + b.h / 2, 1, domainOf(type))[0];
    if (spot === undefined) return;
    const u = this.addUnit(type, b.owner, tx(spot), ty(spot), dec);
    if (rally && !isBoat(type)) {
      if (type === "villager") this.order(u, { k: "move", x: rally.x + 0.5, y: rally.y + 0.5 }, dec);
      else {
        const s = spread(w, rally.x, rally.y, 12, domainOf(type))[u.id % 12] ?? spot;
        this.order(u, { k: "guard", x: tx(s), y: ty(s) }, dec);
      }
    } else if (isMilitary(type) && !isBoat(type)) {
      const s = spread(w, b.x + b.w / 2, b.y + b.h + 2, 14, domainOf(type))[u.id % 14] ?? spot;
      this.order(u, { k: "guard", x: tx(s), y: ty(s) }, dec);
    }
    if (isBoat(type)) {
      const nth = w.units.filter((q) => q.owner === b.owner && q.type === type).length;
      this.emit("launched", b.owner, u.x, u.y, type === "galley" ? 2 : 1, { unit: type, nth }, { decs: [dec] });
    } else if (isSoldier(type)) {
      p.mustered++;
      if (p.mustered === 1 || p.mustered % 6 === 0) {
        const count: Record<string, number> = {};
        for (const q of w.units) if (q.owner === b.owner && isSoldier(q.type)) count[q.type] = (count[q.type] ?? 0) + 1;
        this.emit("muster", b.owner, u.x, u.y, 1, { count }, { decs: [dec] });
      }
    }
  }

  // ---------------------------------------------------------------- units

  private runUnit(u: Unit) {
    const w = this.w;
    if (u.aboard) {
      const boat = this.units.get(u.aboard);
      if (boat && boat.hp > 0) { u.x = u.px = boat.x; u.y = u.py = boat.y; }
      return;
    }
    if (u.cd > 0) u.cd--;
    u.still++;
    const x0 = u.x, y0 = u.y;
    if (u.stun > 0) { u.stun--; u.run = 0; return; }
    if (u.flee > w.tick) {
      const h = this.shelter(u);
      this.go(u, h.x, h.y, 1.6);
      return;
    }
    if (u.flee) { u.flee = 0; u.path = []; u.goal = -1; }
    this.act(u);
    if (u.x === x0 && u.y === y0) u.run = 0;
  }

  private shelter(u: Unit) {
    let best = { x: this.w.starts[u.owner].x + 0.5, y: this.w.starts[u.owner].y + 2.5 }, bd = 1e9;
    for (const b of this.w.buildings) {
      if (b.owner !== u.owner || b.done < b.need || (b.type !== "keep" && b.type !== "tower")) continue;
      const d = rectDist(b, u.x, u.y);
      if (d < bd) { bd = d; best = { x: b.x + b.w / 2, y: b.y + b.h + 0.6 }; }
    }
    return best;
  }

  private act(u: Unit) {
    const w = this.w, o = u.order;
    switch (o.k) {
      case "idle":
        return;
      case "move": case "retreat": {
        const got = this.go(u, o.x, o.y, 0.3);
        if (got) u.order = isMilitary(u.type) ? { k: "guard", x: u.x, y: u.y } : { k: "idle" };
        return;
      }
      case "guard": {
        if (u.type === "ram") { if (!this.assault(u, 5)) this.go(u, o.x, o.y, 0.4); return; }
        if (!this.fight(u, o.x, o.y, AGGRO)) this.go(u, o.x, o.y, 0.35);
        return;
      }
      case "attack": {
        if (u.type !== "ram" && this.fight(u, u.x, u.y, AGGRO)) return;
        const siege = u.type === "ram" || o.arrived || dist(u.x, u.y, o.x, o.y) < 5;
        if (siege && this.assault(u, 9)) return;
        if (!o.arrived && this.go(u, o.x, o.y, 0.8)) o.arrived = true;
        if (o.arrived && !u.target && (w.tick + u.id) % 25 === 0) {
          u.order = { k: "guard", x: u.x, y: u.y };
        }
        return;
      }
      case "ambush": return this.lurk(u, o);
      case "gather": return this.gather(u, o);
      case "fish": return this.fish(u, o);
      case "build": {
        const b = this.building(o.id);
        if (!b || b.hp <= 0) return this.resume(u);
        const max = BUILDINGS[b.type].hp;
        if (b.done >= b.need && b.hp >= max) return this.finishJob(u, b);
        const got = this.go(u, b.x + b.w / 2, b.y + b.h / 2, 0.4);
        if (rectDist(b, u.x, u.y) > 1.3) { if (got === 2) this.resume(u); return; }
        u.path = [];
        u.goal = -1;
        if (b.done < b.need) {
          b.done = Math.min(b.need, b.done + 1);
          b.hp = Math.min(max, b.hp + (max * 0.9) / b.need);
          if (b.done >= b.need) this.complete(b);
        } else b.hp = Math.min(max, b.hp + 6 / TPS);
        return;
      }
      case "pave": case "lay": return this.work(u, o);
      case "board": {
        const boat = this.units.get(o.boat);
        if (!boat || boat.order.k !== "ferry" || boat.order.phase !== "load") { u.order = isMilitary(u.type) ? { k: "guard", x: u.x, y: u.y } : { k: "idle" }; return; }
        if (dist(u.x, u.y, boat.x, boat.y) < 2.1 && tileOf(boat.x, boat.y) === boat.order.load) {
          if (w.units.filter((q) => q.aboard === boat.id).length < GALLEY_CAPACITY) { u.aboard = boat.id; u.hidden = false; }
          return;
        }
        this.go(u, o.x, o.y, 0.9);
        return;
      }
      case "ferry": return this.sail(u, o);
    }
  }

  private lurk(u: Unit, o: Extract<Order, { k: "ambush" }>) {
    const w = this.w;
    if (o.sprung) {
      if (this.fight(u, o.x, o.y, 8)) return;
      if (this.go(u, o.x, o.y, 0.3) && w.tick - Math.max(o.sprung, u.loud - LOUD_FOR) > ticks(6)) o.sprung = 0;
      return;
    }
    const there = this.go(u, o.x, o.y, 0.3) === 1;
    if (u.hidden && there && !w.groups[o.group].set) {
      const party = w.units.filter((q) => q.owner === u.owner && q.order.k === "ambush" && q.order.group === o.group);
      if (party.filter((q) => q.hidden).length * 2 >= party.length) {
        const spot = w.players[u.owner].spotEvent;
        const recent = spot.filter((id) => id && w.tick - w.events[id - 1].tick < ticks(90));
        w.groups[o.group].set = this.emit("ambush_set", u.owner, u.x, u.y, 2,
          { count: party.length, unit: u.type, place: this.place(u.x, u.y) }, { causes: recent, decs: [u.dec] });
      }
    }
    let prey: Unit | undefined;
    this.near(u.x, u.y, o.r, (t, d) => {
      if (t.owner === u.owner || isBoat(t.type) || !this.canSee(u.owner, t)) return;
      // A lone scout is not worth giving the position away for, unless it is about to trip over them.
      if (t.type === "scout" && d > 1.8) return;
      if (!prey || t.id < prey.id) prey = t;
    });
    const struck = u.loud > w.tick && there;
    if (!prey && !struck) return;
    if (!there && !u.hidden && !struck) { this.fight(u, u.x, u.y, o.r); return; }
    let party = 0;
    for (const q of w.units) {
      if (q.owner === u.owner && q.order.k === "ambush" && q.order.group === o.group) { q.order.sprung = w.tick; q.cd = 0; party++; }
    }
    if (prey) {
      const g = w.groups[o.group];
      const foe = prey.owner;
      let n = 0;
      const types: Record<string, number> = {};
      this.near(u.x, u.y, o.r + 4, (t) => { if (t.owner === foe) { n++; types[t.type] = (types[t.type] ?? 0) + 1; } });
      const again = w.events.findLast((e) => e.type === "ambush_sprung" && e.owner === u.owner);
      if ((n >= 2 || isMilitary(prey.type)) && !(again && w.tick - again.tick < ticks(12))) {
        const spot = w.players[u.owner].spotEvent[foe];
        g.sprung = this.emit("ambush_sprung", u.owner, prey.x, prey.y, 3, { count: party, unit: u.type, prey: types, place: this.place(u.x, u.y) },
          { other: foe, causes: [g.set, spot], decs: [u.dec, prey.dec] });
        this.clash(u, prey).causes.push(g.sprung);
      }
    }
  }

  private complete(b: Building) {
    const d = BUILDINGS[b.type];
    const nth = this.w.buildings.filter((q) => q.owner === b.owner && q.type === b.type && q.done >= q.need).length;
    if (b.type === "farm") { if (nth > 1 && nth % 4 !== 0) return; }
    this.emit(b.type === "village" ? "founded" : "built", b.owner, b.x + d.w / 2, b.y + d.h / 2, nth === 1 && b.type !== "farm" ? 2 : 1,
      { building: b.type, nth, place: this.place(b.x, b.y) }, { decs: [b.dec] });
  }

  private finishJob(u: Unit, b: Building) {
    const w = this.w;
    if (b.type === "farm" && !w.units.some((q) => q.order.k === "gather" && q.order.farm === b.id && q.id !== u.id)) {
      u.order = { k: "gather", res: "food", tile: -1, farm: b.id, back: false, nx: b.x, ny: b.y };
      u.job = "food";
      return;
    }
    const next = w.buildings.find((q) => q.owner === u.owner && q.done < q.need && rectDist(q, u.x, u.y) < 12);
    if (next) { u.order = { k: "build", id: next.id }; u.path = []; u.goal = -1; return; }
    this.resume(u);
  }

  private resume(u: Unit) {
    u.path = [];
    u.goal = -1;
    u.order = u.job ? { k: "gather", res: u.job, tile: -1, farm: 0, back: false, nx: -1, ny: -1 } : { k: "idle" };
  }

  /** Pave roads or lay chains, one tile at a time. */
  private work(u: Unit, o: Extract<Order, { k: "pave" | "lay" }>) {
    const w = this.w;
    const i = o.tiles[o.left];
    if (i === undefined) {
      if (o.k === "pave") {
        if (o.tiles.length >= 5) this.emit("road", u.owner, u.x, u.y, 1, { tiles: o.tiles.length, place: this.place(u.x, u.y) }, { decs: [u.dec] });
      } else {
        const mine = w.traps.filter((t) => t.owner === u.owner && t.event === 0 && o.tiles.includes(t.tile));
        if (mine.length) {
          const under = mine.filter((t) => w.terrain[t.tile] === T.tall || w.terrain[t.tile] === T.forest).length;
          const spot = w.players[u.owner].spotEvent.filter((id) => id && w.tick - w.events[id - 1].tick < ticks(120));
          const id = this.emit("chains_laid", u.owner, u.x, u.y, 2, { count: mine.length, hidden: under, place: this.place(u.x, u.y) },
            { causes: spot, decs: [u.dec] });
          for (const t of mine) t.event = id;
        }
      }
      return this.resume(u);
    }
    const got = this.go(u, tx(i), ty(i), 0.8);
    if (got === 2) { o.left++; return; }
    if (got === 1 && u.cd <= 0) {
      u.cd = ticks(o.k === "pave" ? 0.8 : 1.8);
      if (o.k === "pave") w.road[i] = 1;
      else w.traps.push({ id: w.nextId++, owner: u.owner, tile: i, tick: w.tick, dec: u.dec, event: 0, known: 0 });
      o.left++;
    }
  }

  private gather(u: Unit, o: Extract<Order, { k: "gather" }>) {
    const w = this.w, p = w.players[u.owner];
    if (u.carryRes !== o.res) { u.carryRes = o.res; u.carry = 0; }
    if (o.back || u.carry >= CARRY) {
      o.back = true;
      const b = this.dropoff(u, ["keep", "village"]);
      if (!b) { o.back = false; return; }
      this.go(u, b.x + b.w / 2, b.y + b.h / 2, 0.4);
      if (rectDist(b, u.x, u.y) <= 1.15) {
        const n = Math.floor(u.carry);
        p.res[o.res] += n;
        p.gathered[o.res] += n;
        u.carry = 0;
        o.back = false;
        u.path = [];
        u.goal = -1;
      }
      return;
    }
    if (o.farm) {
      const f = this.building(o.farm);
      if (!f || f.hp <= 0) { o.farm = 0; return; }
      if (f.done < f.need) { u.order = { k: "build", id: f.id }; return; }
      const cx = f.x + 0.6 + (u.id % 5) * 0.2, cy = f.y + 0.6 + (u.id % 3) * 0.35;
      if (this.go(u, cx, cy, 0.4)) u.carry += GATHER.farm / TPS;
      return;
    }
    const code = RES_NODE[o.res];
    if (o.tile < 0 || w.node[o.tile] !== code || w.amount[o.tile] === 0) {
      if ((w.tick + u.id) % 5 !== 0) return;
      this.findNode(u, o, code);
      return;
    }
    const got = this.go(u, tx(o.tile), ty(o.tile), 0.95);
    if (got === 2) { o.tile = -1; return; }
    if (got === 1) this.harvest(u, o.tile, (o.res === "food" ? GATHER.berries : GATHER[o.res]) / TPS);
  }

  private harvest(u: Unit, i: number, rate: number) {
    const w = this.w;
    const before = Math.floor(u.carry);
    u.carry += rate;
    if (Math.floor(u.carry) > before && --w.amount[i] === 0) {
      w.node[i] = N.none;
      if (w.terrain[i] === T.forest) w.terrain[i] = T.grass;
    }
  }

  private dropoff(u: Unit, types: BuildingType[]) {
    let best: Building | undefined, bd = 1e9;
    for (const b of this.w.buildings) {
      if (b.owner !== u.owner || b.done < b.need || !types.includes(b.type)) continue;
      const d = rectDist(b, u.x, u.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  private findNode(u: Unit, o: Extract<Order, { k: "gather" }>, code: number) {
    const w = this.w;
    const hx = o.nx >= 0 ? o.nx : u.x, hy = o.ny >= 0 ? o.ny : u.y;
    const home = this.dropoff(u, ["keep", "village"]);
    const busy = new Map<number, number>();
    const farmed = new Set<number>();
    for (const q of w.units) {
      if (q.order.k === "gather" && q.id !== u.id) {
        if (q.order.tile >= 0) busy.set(q.order.tile, (busy.get(q.order.tile) ?? 0) + 1);
        if (q.order.farm) farmed.add(q.order.farm);
      }
    }
    let best = -1, bd = 1e9;
    const limit = code === N.wood ? 1 : 3;
    for (let i = 0; i < w.node.length; i++) {
      if (w.node[i] !== code || w.vis[u.owner][i] === 0 || (busy.get(i) ?? 0) >= limit) continue;
      const d = dist(tx(i), ty(i), hx, hy) + (home ? rectDist(home, tx(i), ty(i)) * 0.7 : 0);
      if (d < bd && this.edge(i)) { bd = d; best = i; }
    }
    if (o.res === "food" && (best < 0 || bd > 24)) {
      let farm: Building | undefined, fd = 1e9;
      for (const b of w.buildings) {
        if (b.owner !== u.owner || b.type !== "farm" || farmed.has(b.id)) continue;
        const d = rectDist(b, u.x, u.y);
        if (d < fd) { fd = d; farm = b; }
      }
      if (farm) { o.farm = farm.id; return; }
    }
    o.tile = best;
    if (best < 0) { u.order = { k: "idle" }; u.job = ""; }
  }

  /** A node can be worked only if some neighbour can be stood on. */
  private edge(i: number) {
    const x = i % SIZE, y = (i - x) / SIZE;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < SIZE && ny < SIZE && this.w.terrain[ny * SIZE + nx] !== T.forest && tileCost(this.w, ny * SIZE + nx, "foot") > 0) return true;
    }
    return false;
  }

  private fish(u: Unit, o: Extract<Order, { k: "fish" }>) {
    const w = this.w, p = w.players[u.owner];
    if (o.back || u.carry >= CARRY * 2) {
      o.back = true;
      const b = this.dropoff(u, ["dock"]);
      if (!b) return;
      this.go(u, b.x + b.w / 2, b.y + b.h / 2, 0.4);
      if (rectDist(b, u.x, u.y) <= 1.6) {
        p.res.food += Math.floor(u.carry);
        p.gathered.food += Math.floor(u.carry);
        u.carry = 0;
        o.back = false;
        u.path = [];
        u.goal = -1;
      }
      return;
    }
    if (o.tile < 0 || w.node[o.tile] !== N.fish) {
      if ((w.tick + u.id) % 10 !== 0) return;
      let best = -1, bd = 1e9;
      for (let i = 0; i < w.node.length; i++) {
        if (w.node[i] !== N.fish || w.units.some((q) => q.order.k === "fish" && q.order.tile === i && q.id !== u.id)) continue;
        const d = dist(tx(i), ty(i), u.x, u.y);
        if (d < bd) { bd = d; best = i; }
      }
      o.tile = best;
      return;
    }
    if (this.go(u, tx(o.tile), ty(o.tile), 0.6)) this.harvest(u, o.tile, GATHER.fish / TPS);
  }

  private sail(u: Unit, o: Extract<Order, { k: "ferry" }>) {
    const w = this.w;
    const aboard = w.units.filter((q) => q.aboard === u.id && q.hp > 0);
    if (o.phase === "load") {
      this.go(u, tx(o.load), ty(o.load), 0.3);
      const waiting = o.expect.some((id) => { const q = this.units.get(id); return q && q.hp > 0 && !q.aboard && q.order.k === "board" && q.order.boat === u.id; });
      if ((!waiting || w.tick - o.since > ticks(35)) && aboard.length) { o.phase = "sail"; u.path = []; u.goal = -1; }
      else if (!waiting && !aboard.length) u.order = { k: "guard", x: u.x, y: u.y };
      return;
    }
    const got = this.go(u, tx(o.land), ty(o.land), 0.4);
    if (!got) return;
    const spots = spread(w, u.x, u.y, aboard.length, "foot", undefined, 5);
    const camp = spread(w, o.x, o.y, aboard.length, "foot");
    aboard.forEach((q, i) => {
      const s = spots[i % Math.max(1, spots.length)];
      if (s === undefined) return;
      q.aboard = 0;
      q.x = q.px = tx(s); q.y = q.py = ty(s);
      const c = camp[i % Math.max(1, camp.length)] ?? s;
      this.order(q, isMilitary(q.type) ? { k: "attack", x: tx(c), y: ty(c), target: 0, arrived: false } : { k: "move", x: tx(c), y: ty(c) }, u.dec);
    });
    const count: Record<string, number> = {};
    for (const q of aboard) count[q.type] = (count[q.type] ?? 0) + 1;
    this.emit("landed", u.owner, u.x, u.y, 3, { count, place: this.place(u.x, u.y) }, { decs: [u.dec] });
    u.order = { k: "guard", x: u.x, y: u.y };
  }

  private separate() {
    const w = this.w;
    for (const u of w.units) {
      if (u.aboard || u.hp <= 0 || u.order.k === "gather" || u.order.k === "build") continue;
      const boat = isBoat(u.type), gap = boat ? 1.1 : 0.55;
      let ax = 0, ay = 0;
      this.near(u.x, u.y, gap, (t, d) => {
        if (t.id === u.id || isBoat(t.type) !== boat || t.order.k === "gather") return;
        if (d < 0.01) { ax += (u.id % 3) - 1; ay += (u.id % 2) - 0.5; return; }
        ax += ((u.x - t.x) / d) * (gap - d);
        ay += ((u.y - t.y) / d) * (gap - d);
      });
      if (!ax && !ay) continue;
      const nx = u.x + Math.max(-0.09, Math.min(0.09, ax * 0.4)), ny = u.y + Math.max(-0.09, Math.min(0.09, ay * 0.4));
      if (nx > 0.2 && ny > 0.2 && nx < SIZE - 0.2 && ny < SIZE - 0.2 && tileCost(w, tileOf(nx, ny), domainOf(u.type)) > 0) { u.x = nx; u.y = ny; }
    }
  }

  private springTraps() {
    const w = this.w;
    if (!w.traps.length) return;
    const gone = new Set<Trap>();
    for (const t of w.traps) {
      const x = tx(t.tile), y = ty(t.tile);
      let foot: Unit | undefined;
      this.near(x, y, 0.75, (u) => { if (!foot && u.owner !== t.owner && !isBoat(u.type) && u.type !== "scout") foot = u; });
      if (!foot) continue;
      const first: Unit = foot;
      gone.add(t);
      const caught: Unit[] = [];
      this.near(x, y, 1.5, (u) => { if (u.owner !== t.owner && !isBoat(u.type) && caught.length < 4) caught.push(u); });
      const types: Record<string, number> = {};
      const battle = this.clash({ owner: t.owner, id: t.id, dec: t.dec, x, y }, first);
      for (const u of caught) {
        const horse = UNITS[u.type].kind === "cavalry";
        types[u.type] = (types[u.type] ?? 0) + 1;
        u.stun = Math.max(u.stun, ticks(horse ? 5 : 2));
        u.run = 0;
        u.path = [];
        u.goal = -1;
        this.fxAt("chain", u.x, u.y, x, y, t.owner);
        this.hurt(u, horse ? 48 : 12, null, battle, t.owner);
      }
      const last = w.events.findLast((e) => e.type === "chains_sprung" && e.owner === t.owner);
      if (!last || w.tick - last.tick > ticks(6)) {
        const p = w.players[t.owner];
        const id = this.emit("chains_sprung", t.owner, x, y, 3, {
          caught: types, place: this.place(x, y), lead: Math.round((w.tick - t.tick) / TPS), warned: (t.known & (1 << first.owner)) !== 0,
        }, { other: first.owner, causes: [t.event, p.spotEvent[first.owner]], decs: [t.dec, first.dec] });
        battle.causes.push(id);
      }
    }
    if (gone.size) w.traps = w.traps.filter((t) => !gone.has(t));
  }

  // ---------------------------------------------------------------- sight

  see() {
    const w = this.w;
    for (const v of w.vis) for (let i = 0; i < v.length; i++) if (v[i] === 2) v[i] = 1;
    const light = (p: number, cx: number, cy: number, r: number) => {
      const v = w.vis[p];
      for (const [dx, dy] of circle(r)) {
        const x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) v[y * SIZE + x] = 2;
      }
    };
    for (const u of w.units) {
      if (u.aboard) continue;
      const x = Math.floor(u.x), y = Math.floor(u.y);
      light(u.owner, x, y, UNITS[u.type].sight + (w.terrain[y * SIZE + x] === T.hill ? 2 : 0));
    }
    for (const b of w.buildings) light(b.owner, b.x + Math.floor(b.w / 2), b.y + Math.floor(b.h / 2), b.done >= b.need ? BUILDINGS[b.type].sight : 2);

    for (const u of w.units) {
      const cover = UNITS[u.type].kind === "foot" && !u.aboard && w.terrain[tileOf(u.x, u.y)] === T.forest && u.still >= HIDE_AFTER && u.loud <= w.tick;
      u.hidden = cover && !this.noticed(u.owner, u.x, u.y);
    }
    for (const t of w.traps) {
      const covered = w.terrain[t.tile] === T.tall || w.terrain[t.tile] === T.forest;
      this.near(tx(t.tile), ty(t.tile), covered ? 4 : 6, (u, d) => {
        if (u.owner !== t.owner && (!covered || (u.type === "scout" && d <= 4))) t.known |= 1 << u.owner;
      });
    }
    for (const p of w.players) if (p.alive) { this.remember(p); this.lookout(p); }
  }

  private noticed(owner: number, x: number, y: number) {
    let seen = false;
    this.near(x, y, 4, (u, d) => { if (u.owner !== owner && (u.type === "scout" || d <= 2)) seen = true; });
    if (seen) return true;
    return this.w.buildings.some((b) => b.owner !== owner && b.done >= b.need && rectDist(b, x, y) <= (b.type === "tower" ? 4 : 2));
  }

  private remember(p: Player) {
    const w = this.w;
    p.known = p.known.filter((k) => {
      const i = k.y * SIZE + k.x;
      return w.vis[p.id][i] !== 2 || w.buildings.some((b) => b.id === k.id);
    });
    for (const b of w.buildings) {
      if (b.owner === p.id || !this.sees(p.id, b)) continue;
      const k = p.known.find((q) => q.id === b.id);
      if (k) k.tick = w.tick;
      else p.known.push({ id: b.id, type: b.type, owner: b.owner, x: b.x, y: b.y, tick: w.tick });
    }
  }

  /** Raise a report when a rival's soldiers come into view for the first time in a while. */
  private lookout(p: Player) {
    const w = this.w;
    for (const foe of w.players) {
      if (foe.id === p.id || !foe.alive || w.tick - p.spotted[foe.id] < ticks(40)) continue;
      const seen = w.units.filter((u) => u.owner === foe.id && isMilitary(u.type) && this.canSee(p.id, u));
      if (seen.length < 3) continue;
      const lead = seen[0];
      const pack = seen.filter((u) => dist(u.x, u.y, lead.x, lead.y) < 8);
      if (pack.length < 3) continue;
      const count: Record<string, number> = {};
      let x = 0, y = 0;
      for (const u of pack) { count[u.type] = (count[u.type] ?? 0) + 1; x += u.x / pack.length; y += u.y / pack.length; }
      let by = "keep", bd = 1e9, dec = 0;
      for (const u of w.units) {
        const d = u.owner === p.id ? dist(u.x, u.y, x, y) : 1e9;
        if (d < bd) { bd = d; by = u.type; dec = u.dec; }
      }
      for (const b of w.buildings) {
        const d = b.owner === p.id ? rectDist(b, x, y) : 1e9;
        if (d < bd) { bd = d; by = b.type; dec = b.dec; }
      }
      p.spotted[foe.id] = w.tick;
      p.spotEvent[foe.id] = this.emit("spotted", p.id, x, y, 2, { count, by, place: this.place(x, y) }, { other: foe.id, decs: [dec, lead.dec] });
    }
  }
}
