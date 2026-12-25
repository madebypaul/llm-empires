import { describe, expect, it } from "vitest";
import { generateMap, rot } from "../src/engine/map.ts";
import { ringAt } from "../src/engine/blight.ts";
import { findPath } from "../src/engine/path.ts";
import { RULES, SIZE, TPS, stock } from "../src/engine/rules.ts";
import { Sim, cloneWorld, createWorld, hashWorld } from "../src/engine/sim.ts";
import { N, T, type Command, type MapKind, type UnitType, type World } from "../src/engine/types.ts";
import { chainOf, judge } from "../src/engine/causes.ts";
import type { DecisionRecord } from "../src/engine/types.ts";
import { MatchHost } from "../src/host/match.ts";

const KINDS: MapKind[] = ["riverlands", "lakeland", "highlands"];
const tile = (x: number, y: number) => Math.floor(y) * SIZE + Math.floor(x);

/** An open meadow with two camps far apart, so a rule can be tested without the map getting in the way. */
function meadow(paint?: (w: World) => void, rules = RULES) {
  const w = createWorld({ rules, seed: 5, map: "riverlands", timeLimit: 3600, seats: [{ name: "Ada" }, { name: "Bo" }] });
  w.terrain.fill(T.grass); w.node.fill(N.none); w.amount.fill(0);
  w.units = [];
  paint?.(w);
  const sim = new Sim(w);
  let id = 1;
  const log = new Map<number, DecisionRecord>();
  return {
    sim, w, log,
    put: (type: UnitType, owner: number, n: number, x: number, y: number) => Array.from({ length: n }, (_, i) => sim.addUnit(type, owner, x + (i % 4) * 0.8, y + Math.floor(i / 4) * 0.8, 0)),
    order: (player: number, ...commands: Command[]) => {
      const d: DecisionRecord = { id: id++, player, seen: w.tick, tick: w.tick, latencyMs: 0, intent: "test", expect: "", thoughts: "", commands };
      log.set(d.id, d);
      return sim.apply(d);
    },
    run: (seconds: number) => { for (let i = 0; i < seconds * TPS; i++) sim.tick(); },
    has: (type: string) => w.events.filter((e) => e.type === type),
  };
}
const rich = (w: World) => { for (const p of w.players) p.res = stock(5000, 5000, 5000, 5000, 5000); };

describe("maps", () => {
  it.each(KINDS)("%s gives every seat the same ground and a way to every rival", (kind) => {
    for (const seed of [1, 77]) {
      const m = generateMap(seed, kind);
      for (let y = 0; y < SIZE; y += 3) for (let x = 0; x < SIZE; x += 3) {
        const [rx, ry] = rot(x, y, 1);
        expect(m.terrain[ry * SIZE + rx]).toBe(m.terrain[y * SIZE + x]);
        expect(m.node[ry * SIZE + rx]).toBe(m.node[y * SIZE + x]);
      }
      const w = createWorld({ seed, map: kind, timeLimit: 600, seats: ["a", "b", "c", "d"].map((name) => ({ name })) });
      for (let p = 1; p < 4; p++) expect(findPath(w, tile(w.starts[0].x, w.starts[0].y + 3), tile(w.starts[p].x, w.starts[p].y + 3), "foot").length).toBeGreaterThan(60);
    }
  });
});

describe("replay", () => {
  it("rebuilds a match exactly from its decisions, and from any keyframe", () => {
    const h = new MatchHost({ id: "t", createdAt: 0, seats: [{ kind: "bot", persona: "warden" }, { kind: "bot", persona: "lancer" }], setup: { seed: 9, map: "highlands", timeLimit: 300, seats: [{ name: "a" }, { name: "b" }] } }, { send() {} });
    h.advanceTo(1400, 2000);
    const w = createWorld(h.config.setup), sim = new Sim(w);
    let i = 0, key: World | null = null, at = 0;
    const run = (s: Sim, from: number, to: number) => { let k = from; while (s.w.tick < to) { while (k < h.log.length && h.log[k].tick <= s.w.tick) s.apply(h.log[k++]); s.tick(); } return k; };
    i = run(sim, i, 700); key = cloneWorld(w); at = i;
    run(sim, i, 1400);
    expect(hashWorld(w)).toBe(hashWorld(h.sim.w));
    const later = new Sim(key);
    run(later, at, 1400);
    expect(hashWorld(later.w)).toBe(hashWorld(h.sim.w));
    expect(later.w.events.length).toBe(h.sim.w.events.length);
  });
});

describe("tactics", () => {
  it("springs an ambush from forest that the enemy never saw", () => {
    const m = meadow((w) => { for (let y = 78; y < 83; y++) for (let x = 78; x < 84; x++) w.terrain[tile(x, y)] = T.forest; });
    m.put("archer", 0, 6, 79, 79);
    m.put("spearman", 1, 4, 81, 96);
    expect(m.order(0, { do: "ambush", units: ["archer"], x: 80, y: 80 })[0]).toMatch(/going to ground/);
    m.run(12);
    const hidden = m.w.units.filter((u) => u.owner === 0 && u.type === "archer");
    expect(hidden.every((u) => u.hidden)).toBe(true);
    expect(hidden.some((u) => m.sim.canSee(1, u))).toBe(false);
    m.order(1, { do: "move", units: ["spearman"], x: 81, y: 85 });
    m.run(30);
    const [e] = m.has("ambush_sprung");
    expect(e).toMatchObject({ owner: 0, other: 1 });
    expect(judge(e, m.w.events, m.log).map((c) => c.verdict)).toEqual(["foresight", "blind"]);
  });

  it("holds knights fast in hidden chains, and calls it a flawed call only if they were warned", () => {
    const m = meadow((w) => { rich(w); for (let y = 80; y < 83; y++) for (let x = 70; x < 94; x++) w.terrain[tile(x, y)] = T.tall; });
    m.sim.addBuilding("blacksmith", 0, 60, 70, 0).done = 1e6;
    m.put("villager", 0, 1, 80, 79);
    m.order(0, { do: "chains", x: 79, y: 81, x2: 84, y2: 81 });
    m.run(70);
    expect(m.w.traps.length).toBeGreaterThan(3);
    m.w.units = m.w.units.filter((u) => u.type !== "villager");
    const riders = m.put("knight", 1, 4, 80, 90);
    m.order(1, { do: "move", units: ["knight"], x: 81, y: 72 });
    m.run(16);
    const [e] = m.has("chains_sprung");
    expect(e).toMatchObject({ owner: 0, other: 1 });
    expect(riders.some((u) => u.hp < 115)).toBe(true);
    expect(chainOf(m.w.events, e.id).some((x) => x.type === "chains_laid")).toBe(true);
    expect(judge(e, m.w.events, m.log).find((c) => c.player === 1)?.verdict).toBe("blind");
  });

  it("lets arrows glance off forged armor, and bodkins bite through it", () => {
    const shoot = (techs: [string[], string[]]) => {
      const m = meadow();
      m.w.players[0].techs = techs[0] as never; m.w.players[1].techs = techs[1] as never;
      m.put("archer", 0, 8, 80, 80); m.put("knight", 1, 4, 80, 84);
      let hits = 0, glances = 0;
      for (let i = 0; i < 10 * TPS; i++) { m.sim.tick(); for (const f of m.w.fx) if (f.tick === m.w.tick) { if (f.k === "arrow") hits++; if (f.k === "clang") glances++; } }
      return glances / Math.max(1, hits);
    };
    const plain = shoot([[], ["mail", "plate"]]), bodkin = shoot([["bodkin"], ["mail", "plate"]]);
    expect(plain).toBeGreaterThan(0.6);
    expect(bodkin).toBeLessThan(plain - 0.2);
  });

  it("rewards a gallop with a charge, and stops it dead on braced spears", () => {
    const m = meadow();
    m.put("knight", 0, 3, 80, 70); m.put("archer", 1, 4, 80, 82);
    m.order(0, { do: "attack", units: ["knight"], x: 80, y: 82 });
    m.run(10);
    expect(m.has("charge").length).toBeGreaterThan(0);
    const s = meadow();
    s.put("knight", 0, 3, 80, 70); s.put("spearman", 1, 8, 80, 82);
    s.order(1, { do: "guard", units: ["spearman"], x: 81, y: 82 });
    s.run(3);
    s.order(0, { do: "attack", units: ["knight"], x: 80, y: 82 });
    s.run(25);
    expect(s.w.units.filter((u) => u.type === "knight").length).toBeLessThan(s.w.units.filter((u) => u.type === "spearman").length);
  });

  it("runs a standing order the moment its condition is met, with no decision in between", () => {
    const m = meadow();
    m.put("spearman", 0, 4, 70, 70); m.put("knight", 1, 2, 90, 90);
    m.order(0, { do: "plan", name: "meet them", when: { if: "enemy_near", x: 70, y: 70, r: 9 }, then: [{ do: "attack", units: ["spearman"], x: 74, y: 74 }] });
    m.run(5);
    expect(m.has("plan_fired")).toHaveLength(0);
    m.order(1, { do: "move", units: ["knight"], x: 74, y: 74 });
    m.run(30);
    const [e] = m.has("plan_fired");
    expect(e.decs).toContain(1);
    expect(m.w.players[0].plans).toHaveLength(0);
  });

  it("carries soldiers over water by galley", () => {
    const m = meadow((w) => { for (let y = 0; y < SIZE; y++) for (let x = 78; x < 88; x++) w.terrain[tile(x, y)] = T.water; });
    m.put("spearman", 0, 6, 74, 80); m.sim.addUnit("galley", 0, 81.5, 80.5, 0);
    expect(m.order(0, { do: "ferry", units: ["spearman"], x: 92, y: 80 })[0]).toMatch(/ferrying 6/);
    m.run(50);
    expect(m.w.units.filter((u) => u.type === "spearman" && !u.aboard && u.x > 88).length).toBe(6);
    expect(m.has("landed")).toHaveLength(1);
  });

  it("ends in conquest when the last rival home falls and nobody is left to found another", () => {
    const m = meadow(rich);
    const k = m.w.buildings.find((b) => b.owner === 1 && b.type === "camp")!;
    k.hp = 60;
    m.put("ram", 0, 3, k.x, k.y + 5);
    m.order(0, { do: "attack", units: ["ram"], x: k.x + 1, y: k.y + 1 });
    m.run(60);
    expect(m.w.over).toMatchObject({ winner: 0, reason: "conquest" });
    expect(m.has("victory")).toHaveLength(1);
  });

  it("survives orders that make no sense", () => {
    const m = meadow();
    const junk = [{ do: "nonsense" }, { do: "build", building: "castle", x: 51, y: 51 }, { do: "move", units: ["army"], x: NaN, y: 1e9 }, { do: "train", unit: "dragon" }, { do: "attack" }, { do: "plan", name: "x", when: {}, then: [] }, null] as unknown as Command[];
    expect(m.order(0, ...junk)).toHaveLength(7);
    m.run(2);
  });
});

describe("orders carried out the way they were meant", () => {
  const camp = (m: ReturnType<typeof meadow>, x: number, y: number) => { const b = m.sim.addBuilding("camp", 0, x, y, 0); b.done = 1e6; return b; };
  const grow = (w: World, code: number, amount: number, ...at: [number, number][]) => { for (const [x, y] of at) { w.node[tile(x, y)] = code; w.amount[tile(x, y)] = amount; } };
  const see = (w: World) => { for (const v of w.vis) v.fill(1); };

  it("trains people at the home nearest to where they are wanted, or at the one that was named", () => {
    const m = meadow(rich), here = camp(m, 60, 80), there = camp(m, 100, 80);
    m.order(0, { do: "train", unit: "villager", x: 104, y: 84 });
    expect([here.queue.length, there.queue.length]).toEqual([0, 1]);
    m.order(0, { do: "train", unit: "villager", x: 58, y: 84 });
    expect([here.queue.length, there.queue.length]).toEqual([1, 1]);
    m.order(0, { do: "train", unit: "villager", building: there.id });
    expect([here.queue.length, there.queue.length]).toEqual([1, 2]);
    expect(m.order(0, { do: "train", unit: "villager", building: 99999 })[0]).toMatch(/failed: #99999 is not/);
  });

  it("does not train people on ground the blight has taken while another home stands on living land", () => {
    const m = meadow(rich);
    m.w.buildings = m.w.buildings.filter((b) => b.owner !== 0);
    m.w.tick = m.w.blight[0].to;
    const ring = ringAt(m.w.blight, m.w.tick), dead = camp(m, 2, 2), alive = camp(m, Math.round(ring.x), Math.round(ring.y));
    m.order(0, { do: "train", unit: "villager", count: 4 });
    expect([dead.queue.length, alive.queue.length]).toEqual([0, 4]);
  });

  const crossing = (rules: number) => {
    const m = meadow((w) => { for (let y = 0; y < SIZE; y++) for (let x = 78; x < 88; x++) w.terrain[tile(x, y)] = T.water; }, rules);
    const men = m.put("spearman", 0, 6, 74, 80), boat = m.sim.addUnit("galley", 0, 81.5, 80.5, 0);
    m.order(0, { do: "ferry", units: ["spearman"], x: 92, y: 80 });
    for (let i = 0; i < 60 * TPS; i++) {
      m.sim.tick();
      // Another boat pushes this one off its berth now and then for as long as it is loading.
      const o = boat.order;
      if (i % 12 === 0 && o.k === "ferry" && o.phase === "load" && tile(boat.x, boat.y) === o.load) boat.y += 0.7;
    }
    return men.filter((u) => !u.aboard && u.x > 88).length;
  };
  it("puts people ashore on the far side, even when another boat jostles theirs at the berth", () => {
    expect(crossing(2)).toBe(0); // how it used to go: straight back onto the shore they came from
    expect(crossing(RULES)).toBe(6);
  });

  it("goes on fishing after a boat was moved, and takes a boat along when food is wanted", () => {
    const m = meadow((w) => { for (let y = 60; y < 100; y++) for (let x = 60; x < 100; x++) w.terrain[tile(x, y)] = T.water; grow(w, N.fish, 500, [64, 64], [94, 94]); });
    see(m.w);
    m.sim.addBuilding("dock", 0, 88, 100, 0).done = 1e6;
    const boat = m.sim.addUnit("fisher", 0, 66.5, 66.5, 0);
    m.order(0, { do: "move", units: ["fisher"], x: 92, y: 92 });
    m.run(60);
    expect(boat.order).toMatchObject({ k: "fish", tile: tile(94, 94) });
    expect(m.w.amount[tile(94, 94)]).toBeLessThan(500);
    expect(m.order(0, { do: "gather", units: ["fisher"], resource: "food", x: 66, y: 66 })[0]).toBe("1 fishing");
    m.run(60);
    expect(boat.order).toMatchObject({ k: "fish", tile: tile(64, 64) });
  });

  it("tells who found no place at a full mine instead of sending them across the map", () => {
    const m = meadow((w) => grow(w, N.gold, 5000, [80, 80], [140, 80]));
    see(m.w);
    camp(m, 74, 78);
    m.put("villager", 0, 5, 78, 82);
    expect(m.order(0, { do: "gather", units: ["villager"], resource: "gold", x: 80, y: 80 })[0]).toBe("3 gathering gold; 2 left idle, every place at the gold near 80,80 is taken");
    m.run(60);
    expect(m.w.units.filter((u) => u.type === "villager").every((u) => u.x < 90)).toBe(true);
    expect(m.w.units.filter((u) => u.type === "villager" && m.sim.isIdle(u))).toHaveLength(2);
    // Sent to the far one by name, they go.
    expect(m.order(0, { do: "gather", units: ["idle:villager"], resource: "gold", x: 140, y: 80 })[0]).toBe("2 gathering gold");
  });

  it("plays a battle that began under the old rules by the old rules", () => {
    // The fingerprint was taken from the code as it was before the rules had numbers.
    const w = createWorld({ seed: 7, map: "lakeland", timeLimit: 3600, seats: [{ name: "Ada" }, { name: "Bo" }, { name: "Cy" }] }), sim = new Sim(w);
    const script: Command[][] = [
      [{ do: "gather", units: ["villager:3"], resource: "food" }, { do: "train", unit: "villager", count: 3, x: w.starts[0].x + 8, y: w.starts[0].y }],
      [{ do: "gather", units: ["idle:villager"], resource: "wood" }, { do: "build", building: "storehouse", x: w.starts[0].x + 6, y: w.starts[0].y + 6 }],
      [{ do: "gather", units: ["villager"], resource: "gold" }], [{ do: "gather", units: ["villager"], resource: "stone" }], [{ do: "gather", units: ["villager:4"], resource: "food" }],
    ];
    let id = 1;
    for (let k = 0; k < 10; k++) {
      for (let p = 0; p < 3; p++) sim.apply({ id: id++, player: p, seen: w.tick, commands: script[(k + p) % script.length] });
      for (let i = 0; i < 60 * TPS; i++) sim.tick();
    }
    expect(hashWorld(w)).toBe(2530209692);
  });
});
