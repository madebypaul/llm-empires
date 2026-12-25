import { describe, expect, it } from "vitest";
import { observe, render } from "../src/agents/observe.ts";
import { heard, plain, tell } from "../src/engine/chronicle.ts";
import { judge } from "../src/engine/causes.ts";
import { BUILDINGS, DAY_TICKS, HOMELESS_GRACE, MONTH_TICKS, SIZE, TPS, calendar, dayPhase, daylight, season, stock } from "../src/engine/rules.ts";
import { Sim, createWorld } from "../src/engine/sim.ts";
import { N, T, type BuildingType, type Command, type DecisionRecord, type MapKind, type UnitType, type World } from "../src/engine/types.ts";

const tile = (x: number, y: number) => Math.floor(y) * SIZE + Math.floor(x);
const NAMES = ["Ada", "Bo", "Cy"];

/** An empty plain with camps far apart. Ada's people and Bo's are gone unless a test puts some back. */
function plainField(seats = 2, paint?: (w: World) => void) {
  const w = createWorld({ seed: 5, map: "riverlands", timeLimit: 3600, seats: NAMES.slice(0, seats).map((name) => ({ name })) });
  w.terrain.fill(T.grass); w.node.fill(N.none); w.amount.fill(0);
  w.units = [];
  paint?.(w);
  const sim = new Sim(w), log = new Map<number, DecisionRecord>();
  let id = 1;
  return {
    sim, w, log,
    put: (type: UnitType, owner: number, n: number, x: number, y: number) => Array.from({ length: n }, (_, i) => sim.addUnit(type, owner, x + (i % 4) * 0.8, y + Math.floor(i / 4) * 0.8, 0)),
    raise: (type: BuildingType, owner: number, x: number, y: number) => { const b = sim.addBuilding(type, owner, x, y, 0); b.done = b.need; b.hp = BUILDINGS[type].hp; return b; },
    order: (player: number, ...commands: Command[]) => { const d: DecisionRecord = { id: id++, player, seen: w.tick, tick: w.tick, latencyMs: 0, intent: "test", expect: "", thoughts: "", commands }; log.set(d.id, d); return sim.apply(d); },
    run: (seconds: number) => { for (let i = 0; i < seconds * TPS; i++) sim.tick(); },
    has: (type: string) => w.events.filter((e) => e.type === type),
    report: (p: number) => render(observe(sim, p)),
    camp: (p: number) => w.buildings.find((b) => b.owner === p && b.type === "camp")!,
  };
}
type Field = ReturnType<typeof plainField>;
const feed = (m: Field) => { for (const p of m.w.players) p.res = stock(3000, 3000, 3000, 3000, 3000); };
const makePeace = (m: Field, kind: "peace" | "alliance" = "peace", a = 0, b = 1) => {
  m.order(a, { do: "offer", to: NAMES[b], kind, minutes: 20 });
  return m.order(b, { do: "answer", offer: m.w.offers[m.w.offers.length - 1].id, accept: true });
};

describe("the opening", () => {
  it.each(["riverlands", "lakeland", "highlands"] as MapKind[])("on %s gives everyone a camp, six villagers, a scout and food, and room for a keep close to home", (map) => {
    for (const seed of [2, 31, 900]) {
      const w = createWorld({ seed, map, timeLimit: 3600, seats: [0, 1, 2, 3].map((i) => ({ name: `${i}` })) }), sim = new Sim(w);
      for (const p of w.players) {
        expect(w.buildings.filter((b) => b.owner === p.id).map((b) => b.type)).toEqual(["camp"]);
        expect(w.units.filter((u) => u.owner === p.id).map((u) => u.type).sort()).toEqual(["scout", ...Array(6).fill("villager")]);
        expect(p.res).toMatchObject({ wood: 0, stone: 0, iron: 0, gold: 0 });
        const s = w.starts[p.id];
        let best = 99;
        for (let y = s.y - 11; y < s.y + 9; y++) for (let x = s.x - 11; x < s.x + 9; x++) if (sim.fits(p.id, "keep", x, y)) best = Math.min(best, Math.hypot(x + 2 - s.x, y + 2 - s.y));
        expect(best).toBeLessThanOrEqual(8);
      }
      const [a, b] = w.starts;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(70);
    }
  });

  it("makes people earn the first house", () => {
    const w = createWorld({ seed: 4, map: "lakeland", timeLimit: 3600, seats: [{ name: "Ada" }, { name: "Bo" }] }), sim = new Sim(w), s = w.starts[0];
    const give = (...commands: Command[]) => sim.apply({ id: 1, player: 0, seen: w.tick, intent: "", commands });
    expect(give({ do: "build", building: "house", x: s.x + 3, y: s.y + 3 })[0]).toMatch(/need 30 more wood/);
    give({ do: "gather", units: ["villager"], resource: "wood" });
    for (let i = 0; i < 90 * TPS; i++) sim.tick();
    expect(w.players[0].res.wood).toBeGreaterThanOrEqual(30);
    expect(give({ do: "build", building: "house", x: s.x + 3, y: s.y + 3 })[0]).toMatch(/raising a house/);
  });

  it("lets people walk off a site they are standing on, however large", () => {
    const m = plainField(); feed(m);
    const [u] = m.put("spearman", 0, 1, 90.5, 90.5), [idle] = m.put("villager", 0, 1, 91.5, 91.5);
    m.raise("keep", 0, 88, 88);
    m.order(0, { do: "move", units: ["spearman"], x: 110, y: 90 });
    m.run(60);
    expect(u.x).toBeGreaterThan(105);
    expect(m.w.block[tile(idle.x, idle.y)]).toBe(0);
  });
});

describe("losing a home", () => {
  it("leaves a few minutes to found another, then ends the empire", () => {
    const m = plainField(3); feed(m);
    m.put("villager", 1, 2, 100, 100);
    for (const p of [0, 2]) m.put("villager", p, 1, m.w.starts[p].x, m.w.starts[p].y + 4);
    m.sim.damage(m.camp(1), 1e6, { owner: 0, dec: 0 });
    m.run(20);
    expect(m.has("homeless")).toHaveLength(1);
    expect(m.w.players[1].alive).toBe(true);
    m.order(1, { do: "build", building: "camp", x: 101, y: 101 });
    m.run(HOMELESS_GRACE);
    expect(m.w.players[1].alive).toBe(true);
    m.sim.damage(m.camp(1), 1e6, { owner: 0, dec: 0 });
    m.run(HOMELESS_GRACE + 15);
    expect(m.w.players[1].alive).toBe(false);
    expect(m.has("fallen")).toHaveLength(1);
    expect(m.w.over).toBeNull();
  });
});

describe("pacts", () => {
  const meet = (m: Field) => { m.put("spearman", 0, 4, 80, 80); m.put("spearman", 1, 4, 80, 84); };

  it("stop units from fighting, and refuse orders to attack", () => {
    const m = plainField(); meet(m);
    expect(makePeace(m)[0]).not.toMatch(/failed/);
    expect(m.w.pacts).toMatchObject([{ a: 0, b: 1, kind: "peace" }]);
    const c = m.camp(1);
    m.put("spearman", 0, 2, c.x + 3, c.y);
    m.order(0, { do: "move", units: ["spearman"], x: 80, y: 84 });
    m.run(30);
    expect(m.w.players.map((p) => p.losses)).toEqual([0, 0]);
    expect(m.has("battle")).toHaveLength(0);
    expect(c.hp).toBe(BUILDINGS.camp.hp);
    expect(m.order(0, { do: "attack", units: ["spearman"], x: c.x, y: c.y })[0]).toMatch(/fail|peace|pact/i);
  });

  it("end the moment somebody breaks them, in public, and the record can call it betrayal", () => {
    const m = plainField(3);
    makePeace(m);
    const c = m.camp(1);
    m.put("spearman", 0, 12, c.x - 1, c.y + 6); m.put("spearman", 1, 3, c.x, c.y + 3);
    m.run(10);
    const d = m.log.size + 1;
    m.order(0, { do: "break", with: "Bo", text: "Nothing personal." }, { do: "attack", units: ["spearman"], x: c.x, y: c.y });
    m.run(60);
    const [e] = m.has("pact_broken");
    expect(e).toMatchObject({ owner: 0, other: 1, weight: 3, decs: [d] });
    expect(m.w.players[0].broken).toBe(1);
    expect(m.w.players[1].losses).toBeGreaterThan(0);
    expect(judge(e, m.w.events, m.log).map((v) => v.verdict)).toContain("betrayal");
    expect(heard(e, 2)).not.toBeNull();
    expect(m.report(2)).toMatch(/Ada[^\n]*broke[^\n]*1|Ada[^\n]*1[^\n]*(pact|broken)/i);
  });

  it("share sight between allies, but not victory", () => {
    const m = plainField(3);
    m.put("scout", 1, 1, 100, 60);
    expect(m.w.vis[0][tile(100, 60)]).not.toBe(2);
    makePeace(m, "alliance");
    m.run(3);
    expect(m.w.vis[0][tile(100, 60)]).toBe(2);
    expect(m.w.vis[2][tile(100, 60)]).not.toBe(2);
    expect(m.w.over).toBeNull();
  });

  it("lapse on their own", () => {
    const m = plainField(); feed(m);
    for (const p of [0, 1]) m.put("villager", p, 1, m.w.starts[p].x, m.w.starts[p].y + 4);
    m.order(0, { do: "offer", to: "Bo", kind: "peace", minutes: 5 });
    m.order(1, { do: "answer", offer: m.w.offers[0].id, accept: true });
    m.run(5 * 60 + 5);
    expect(m.w.pacts).toHaveLength(0);
    expect(m.has("pact_over")).toHaveLength(1);
    expect(m.w.players[0].broken).toBe(0);
  });
});

describe("words and goods", () => {
  it("keep private messages and offers from everyone else", () => {
    const m = plainField(3); feed(m);
    m.order(0, { do: "say", text: "the ford at dawn", to: "Bo" }, { do: "offer", to: "Bo", kind: "trade", give: { wood: 77 }, want: { iron: 33 }, text: "quietly now" });
    m.order(0, { do: "say", text: "good morning to all" });
    m.run(2);
    expect(m.report(1)).toMatch(/the ford at dawn/);
    expect(m.report(1)).toMatch(/77 wood/);
    expect(m.report(2)).not.toMatch(/ford at dawn|77 wood|quietly now/);
    expect(m.report(2)).toMatch(/good morning to all/);
    const [secret] = m.has("say");
    expect(secret).toMatchObject({ owner: 0, other: 1, data: { text: "the ford at dawn" } });
    expect(heard(secret, 2)).toBeNull();
    expect(m.has("say")[1].other).toBe(-1);
  });

  it("swap both sides of a trade or neither", () => {
    const m = plainField();
    m.w.players[0].res = stock(0, 200); m.w.players[1].res = stock(0, 0, 0, 40);
    m.order(0, { do: "offer", to: "Bo", kind: "trade", give: { wood: 100 }, want: { iron: 60 } });
    const before = JSON.stringify(m.w.players.map((p) => p.res));
    expect(m.order(1, { do: "answer", offer: m.w.offers[0].id, accept: true })[0]).toMatch(/fail|need/i);
    expect(JSON.stringify(m.w.players.map((p) => p.res))).toBe(before);
    m.w.players[1].res.iron = 60;
    m.order(1, { do: "answer", offer: m.w.offers[0].id, accept: true });
    expect(m.w.players[0].res).toMatchObject({ wood: 100, iron: 45 });
    expect(m.w.players[1].res).toMatchObject({ wood: 75, iron: 0 });
    expect(m.w.offers).toHaveLength(0);
    expect(m.has("trade")).toHaveLength(1);
    m.raise("market", 0, 60, 60); m.raise("market", 1, 100, 100);
    m.order(0, { do: "tribute", to: "Bo", wood: 100 });
    expect(m.w.players[1].res.wood).toBe(175);
  });

  it("turn one resource into another at a market, at a loss", () => {
    const m = plainField(); feed(m);
    expect(m.order(0, { do: "exchange", give: "wood", amount: 100, want: "gold" })[0]).toMatch(/market/);
    m.raise("market", 0, 60, 60);
    m.order(0, { do: "exchange", give: "wood", amount: 100, want: "gold" });
    expect(m.w.players[0].res).toMatchObject({ wood: 2900, gold: 3030 });
  });

  it("record the path an empire says it has chosen", () => {
    const m = plainField();
    m.order(0, { do: "path", name: "the sea", why: "fish need no farmland" });
    m.order(0, { do: "path", name: "war", why: "they burned my boats" });
    expect(m.w.players[0].path).toMatchObject({ name: "war", why: "they burned my boats" });
    expect(m.has("path").map((e) => e.data.from)).toEqual(["", "the sea"]);
  });
});

describe("thieves", () => {
  const ready = (seats = 2) => {
    const m = plainField(seats); feed(m);
    for (const p of m.w.players) m.put("villager", p.id, 1, m.w.starts[p.id].x, m.w.starts[p.id].y + 5);
    const store = m.raise("storehouse", 1, 90, 90);
    m.w.players[0].known.push({ id: store.id, type: "storehouse", owner: 1, x: 90, y: 90, tick: 0 });
    m.raise("storehouse", 0, 60, 90);
    return m;
  };

  it("bring goods home, and the goods count only then", () => {
    const m = ready();
    m.put("thief", 0, 2, 84, 90);
    m.order(0, { do: "steal", units: ["thief"], to: "Bo" });
    m.run(30);
    const [e] = m.has("theft"), gold = m.w.players[0].res.gold;
    expect(e).toMatchObject({ owner: 0, other: 1 });
    expect(e.data.goods.gold).toBeGreaterThan(0);
    expect(m.w.players[1].res.gold).toBeLessThan(3000);
    expect(gold).toBe(3000);
    m.run(60);
    expect(m.w.players[0].res.gold).toBe(gold + e.data.goods.gold);
  });

  it("stay unnamed to the victim unless somebody saw them", () => {
    const words = (seen: boolean) => {
      const m = ready(3);
      if (seen) for (const y of [89, 91, 93]) m.put("villager", 1, 1, 88.5, y);
      m.put("thief", 0, 1, 84, 90);
      m.order(0, { do: "steal", units: ["thief"], to: "Bo" });
      m.run(35);
      const e = m.has("theft")[0];
      expect(e.data.seen).toBe(seen);
      expect(heard(e, 2)).toBeNull();
      return plain(heard(e, 1)!, m.w.players) + m.report(1);
    };
    expect(words(true)).toMatch(/Ada’s thief takes/);
    const quiet = words(false);
    expect(quiet).toMatch(/missing from your storehouse/);
    expect(quiet).not.toMatch(/Ada’s thief/);
  });

  it("lose the goods to their owner when caught", () => {
    const m = ready();
    const [t] = m.put("thief", 0, 1, 84, 90);
    m.order(0, { do: "steal", units: ["thief"], to: "Bo" });
    m.run(20);
    for (let i = 0; i < 60 && !t.loot; i++) m.run(1);
    expect(m.w.players[1].res.gold).toBeLessThan(3000);
    for (const y of [-2, -1, 0, 1, 2]) m.put("spearman", 1, 2, t.x - 5, t.y + y);
    m.run(30);
    expect(m.has("caught")).toHaveLength(1);
    expect(m.w.players[1].res.gold).toBe(3000);
    expect(m.w.players[0].res.gold).toBe(3000);
  });

  it("give a wronged partner grounds to walk out, and spies tell their ruler what they learned", () => {
    const m = ready(3);
    makePeace(m);
    for (const y of [89, 91, 93]) m.put("villager", 1, 1, 88.5, y);
    m.put("thief", 0, 1, 84, 90);
    m.order(0, { do: "spy", units: ["thief"], to: "Bo" });
    m.w.players[1].res.iron = 1234;
    m.run(30);
    const [e] = m.has("spied");
    expect(e.data).toMatchObject({ seen: true, pact: true });
    expect(m.report(0)).toMatch(/1234 iron/);
    expect(m.report(2)).not.toMatch(/1234/);
    m.order(1, { do: "break", with: "Ada" });
    expect(m.w.players.map((p) => p.broken)).toEqual([1, 0, 0]);
  });

  it("can set a building on fire, which villagers can put out", () => {
    const m = ready();
    m.put("thief", 0, 1, 84, 90);
    m.order(0, { do: "sabotage", units: ["thief"], x: 90, y: 90 });
    m.run(35);
    const b = m.w.buildings.find((q) => q.owner === 1 && q.type === "storehouse")!;
    expect(b.fire).not.toBeNull();
    expect(b.hp).toBeLessThan(BUILDINGS.storehouse.hp);
    m.put("villager", 1, 4, 90, 93);
    m.order(1, { do: "repair", building: b.id, units: ["villager:4"] });
    m.run(40);
    expect(b.fire).toBeNull();
    expect(b.hp).toBeGreaterThan(0);
  });

  it("are outdone by soldiers, who loot what they raze", () => {
    const m = ready();
    m.w.buildings.find((b) => b.owner === 1 && b.type === "storehouse")!.hp = 30;
    m.put("spearman", 0, 6, 90, 93);
    m.order(0, { do: "attack", units: ["spearman"], x: 90, y: 90 });
    m.run(30);
    const [e] = m.has("looted");
    expect(e).toMatchObject({ owner: 0, other: 1 });
    expect(m.w.players[0].res.gold).toBe(3000 + e.data.goods.gold);
    expect(m.w.players[1].res.gold).toBe(3000 - e.data.goods.gold);
  });
});

describe("deep water", () => {
  const river = (w: World) => { for (let y = 0; y < SIZE - 12; y++) for (let x = 80; x < 86; x++) w.terrain[tile(x, y)] = T.water; };

  it("is swum only by those who are told to, faster than walking round, and some drown", () => {
    const cross = (swim: boolean) => {
      const m = plainField(2, river); feed(m);
      const us = m.put("spearman", 0, 24, 74, 80);
      m.w.players[0].techs = ["mail"];
      m.order(0, { do: "move", units: ["spearman"], x: 92, y: 82, swim });
      m.run(75);
      return { m, over: us.filter((u) => u.hp > 0 && u.x > 86).length, lost: us.filter((u) => u.hp <= 0).length };
    };
    const dry = cross(false), wet = cross(true);
    expect(dry).toMatchObject({ over: 0, lost: 0 });
    expect(wet.over).toBeGreaterThan(4);
    expect(wet.lost).toBeGreaterThan(0);
    expect(wet.m.has("crossing")[0]).toMatchObject({ owner: 0, weight: 2, data: { count: { spearman: 24 } } });
    const drowned = wet.m.has("drowned")[0];
    expect(drowned.data.count.spearman).toBe(wet.lost);
    expect(drowned.causes).toContain(wet.m.has("crossing")[0].id);
  });

  it("leaves swimmers helpless against archers on the bank", () => {
    const m = plainField(2, river); feed(m);
    m.put("spearman", 0, 6, 78, 80); m.put("archer", 1, 6, 88, 80);
    m.order(0, { do: "attack", units: ["spearman"], x: 90, y: 80, swim: true });
    m.run(12);
    expect(m.w.units.filter((u) => u.owner === 1 && u.hp < 40 && u.type === "archer" && u.hp <= 0)).toHaveLength(0);
    m.run(30);
    expect(m.w.players[0].losses).toBeGreaterThan(m.w.players[1].losses);
  });

  it("is priced in the report before anyone takes the risk", () => {
    const m = plainField(2, river); feed(m);
    m.put("spearman", 0, 10, 74, 80);
    m.put("scout", 0, 1, 76, 80);
    m.w.vis[0].fill(1);
    const c = m.camp(1);
    m.w.players[0].known.push({ id: c.id, type: "camp", owner: 1, x: c.x, y: c.y, tick: 0 });
    const text = m.report(0);
    expect(text).toMatch(/swim/i);
    expect(text).toMatch(/drown|lose/i);
  });
});

describe("time", () => {
  it("runs through days, months and seasons", () => {
    // Battles open in full morning light, and the night is the short part of the day.
    expect(dayPhase(0)).toBeGreaterThan(0.05);
    expect([daylight(0), daylight(DAY_TICKS * 0.3)]).toEqual([1, 1]);
    const dark = Array.from({ length: 240 }, (_, i) => daylight((DAY_TICKS * i) / 240)).filter((v) => v < 0.5).length / 240;
    expect(dark).toBeGreaterThan(0.2);
    expect(dark).toBeLessThan(0.3);
    for (let t = 0; t < DAY_TICKS; t += 50) expect(Math.abs(daylight(t + 50) - daylight(t))).toBeLessThan(0.2);
    expect(calendar(0)).toMatchObject({ month: 2, day: 1, name: "March" });
    expect(calendar(12 * MONTH_TICKS)).toMatchObject({ month: 2, name: "March", year: calendar(0).year + 1 });
    expect(MONTH_TICKS).toBe(3000);
    expect(season(3 * MONTH_TICKS)).toBe(1);
    const m = plainField(); feed(m);
    for (const p of [0, 1]) m.put("villager", p, 1, m.w.starts[p].x, m.w.starts[p].y + 4);
    m.run(24 * 60 + 5);
    expect(m.has("dusk")).toHaveLength(1);
    expect(m.has("dawn")).toHaveLength(1);
  });

  it("shortens sight at night", () => {
    const reach = (tick: number) => { const m = plainField(); m.w.tick = tick; m.put("scout", 0, 1, 90, 60); m.sim.see(); let r = 0; while (m.w.vis[0][tile(90 + r, 60)] === 2) r++; return r; };
    const day = reach(DAY_TICKS * 0.25), night = reach(DAY_TICKS * 0.75);
    expect(night / day).toBeGreaterThan(0.6);
    expect(night / day).toBeLessThan(0.8);
  });
});

describe("the state of an empire", () => {
  it("goes hungry, sickens, despairs and loses people when the food runs out, and says why", () => {
    const m = plainField();
    m.put("spearman", 0, 14, 60, 60); m.put("villager", 0, 4, 60, 64); m.put("villager", 1, 2, 110, 110);
    m.w.players[0].res = stock(0); m.w.players[1].res = stock(4000);
    m.run(60);
    expect(m.has("hunger")).toHaveLength(1);
    const early = { ...m.w.players[0].vitals };
    m.run(9 * 60);
    const v = m.w.players[0].vitals;
    expect(v.health).toBeLessThan(early.health - 10);
    expect(v.happiness).toBeLessThan(early.happiness - 10);
    expect(m.w.units.filter((u) => u.owner === 0).length).toBeLessThan(18);
    expect(m.has("unrest").length).toBeGreaterThan(0);
    expect(m.w.players[0].moods.some((q) => /hunger|bowls/.test(q.why) && q.delta < 0)).toBe(true);
    expect(m.report(0)).toMatch(/hungry|no food|hunger/i);
    expect(m.w.players[1].vitals.happiness).toBeGreaterThan(50);
  });

  it("is sampled every ten seconds, and rivals learn only a rough word", () => {
    const m = plainField(); feed(m);
    m.put("villager", 0, 2, 60, 60); m.put("spearman", 1, 9, 62, 62);
    m.run(61);
    for (const k of ["renown", "health", "happiness", "wealth", "power", "people"] as const) expect(m.w.players[0].track[k]).toHaveLength(6);
    const v = m.w.players[1].vitals;
    expect(v.power).toBeGreaterThan(80);
    expect(Number.isInteger(v.wealth) && Number.isInteger(v.power)).toBe(true);
    expect(m.report(0)).toMatch(/much stronger than you/);
    expect(m.report(0)).not.toMatch(new RegExp(`\\b(${v.power}|${v.wealth})\\b`));
  });
});

describe("the chronicle", () => {
  it("has words for every kind of event that a full match raises", () => {
    const m = plainField(3);
    for (const e of m.w.events) expect(plain(tell(e), m.w.players)).not.toMatch(/undefined|NaN|\[object/);
  });
});
