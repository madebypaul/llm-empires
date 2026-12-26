import { describe, expect, it } from "vitest";
import { ahead, arrives, buildLeft, mind, nextUp } from "../src/agents/ahead.ts";
import { Bot, HOUSES } from "../src/agents/bots.ts";
import { observe } from "../src/agents/observe.ts";
import { parseReply } from "../src/agents/parse.ts";
import { clumps } from "../src/client/map/grain.ts";
import { FIELD, YARD } from "../src/client/map/kit.ts";
import { LADDER, LIGHT, Pace, bare, cardName, guess, sharpness } from "../src/client/map/pace.ts";
import { POSE, personOf, poseOf, type Act } from "../src/client/map/people.ts";
import { doing, nameOf, seen } from "../src/client/match/doing.ts";
import { CEILING, Stroll, type Terrain } from "../src/client/match/stroll.ts";
import { RULES, SIZE, TPS, stock } from "../src/engine/rules.ts";
import { Sim, createWorld } from "../src/engine/sim.ts";
import { N, T, type Command, type DecisionRecord } from "../src/engine/types.ts";

/** Two empires on an empty plain, with all the goods they could want. */
function plain() {
  const w = createWorld({ rules: RULES, seed: 5, map: "riverlands", timeLimit: 3600, seats: [{ name: "Ada" }, { name: "Bo" }] });
  w.terrain.fill(T.grass); w.node.fill(N.none); w.amount.fill(0); w.units = [];
  for (const p of w.players) p.res = stock(3000, 3000, 3000, 3000, 3000);
  const sim = new Sim(w); let id = 1;
  const order = (player: number, ...commands: Command[]) => sim.apply({ id: id++, player, seen: w.tick, tick: w.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands } as DecisionRecord);
  const camp = (p: number) => w.buildings.find((b) => b.owner === p && b.type === "camp")!;
  return { w, sim, order, camp, run: (s: number) => { for (let i = 0; i < s * TPS; i++) sim.tick(); } };
}
const flat: Terrain = { floor: () => 0, high: () => 0 };
const none = new Set<string>(), keys = (...k: string[]) => new Set(k);

describe("walking among the people", () => {
  it("comes down beside somebody and keeps with them as they walk", () => {
    const { w, sim, camp } = plain(), c = camp(0), u = sim.addUnit("villager", 0, c.x + 6, c.y + 6, 0), s = new Stroll();
    expect(s.visit(w, u.id, flat, 0)).toBe(true);
    let v = s.step(0.05, w, 1, none, flat);
    for (let i = 0; i < 60; i++) v = s.step(0.05, w, 1, none, flat);
    expect(v!.k).toBe(1);
    expect(Math.hypot(v!.x - u.x, v!.y - u.y)).toBeLessThan(1.5);
    u.px = u.x; u.x += 5;
    for (let i = 0; i < 80; i++) v = s.step(0.05, w, 1, none, flat);
    expect(Math.hypot(v!.x - u.x, v!.y - u.y)).toBeLessThan(1.5);
    expect(s.who).toBe(u.id);
  });

  it("goes its own way at the press of a key, and rises back to the map when left", () => {
    const { w, sim, camp } = plain(), c = camp(0), u = sim.addUnit("villager", 0, c.x + 6, c.y + 6, 0), s = new Stroll();
    s.visit(w, u.id, flat, 0);
    for (let i = 0; i < 60; i++) s.step(0.05, w, 1, none, flat);
    const x = s.eye.x, y = s.eye.y;
    for (let i = 0; i < 40; i++) s.step(0.05, w, 1, keys("w"), flat);
    expect(s.who).toBe(0);
    expect(Math.hypot(s.eye.x - x, s.eye.y - y)).toBeGreaterThan(0.8);
    s.leave();
    let v = s.step(0.05, w, 1, none, flat);
    for (let i = 0; i < 60; i++) v = s.step(0.05, w, 1, none, flat);
    expect(v).toBeNull();
  });

  it("turns the head with A and D, and walks where it then looks", () => {
    const { w, camp } = plain(), c = camp(0), s = new Stroll(), hold = (n: number, ...k: string[]) => { for (let i = 0; i < n; i++) s.step(0.05, w, 1, keys(...k), flat); };
    s.land(c.x + 6, c.y + 6, 0, flat); hold(30);
    const x = s.eye.x, y = s.eye.y;
    hold(20, "d"); hold(20); const right = s.eye.yaw;
    expect(right).toBeLessThan(-0.8);
    expect(Math.hypot(s.eye.x - x, s.eye.y - y)).toBeLessThan(0.01);
    hold(40, "arrowleft"); hold(20); expect(s.eye.yaw).toBeGreaterThan(0.8);
    // A quarter turn to the left faces west, so W leads west.
    hold(200); s.land(x, y, Math.PI / 2, flat); hold(30, "w"); expect(s.eye.x).toBeLessThan(x - 0.5); expect(Math.abs(s.eye.y - y)).toBeLessThan(0.05);
    // Q and E step sideways without turning.
    s.land(x, y, 0, flat); hold(30, "e"); expect(s.eye.x).toBeGreaterThan(x + 0.5); expect(s.eye.yaw).toBeCloseTo(0);
  });

  it("goes round somebody with A and D instead of leaving them", () => {
    const { w, sim, camp } = plain(), c = camp(0), u = sim.addUnit("villager", 0, c.x + 6, c.y + 6, 0), s = new Stroll();
    s.visit(w, u.id, flat, 0); for (let i = 0; i < 60; i++) s.step(0.05, w, 1, none, flat);
    const yaw = s.eye.yaw; for (let i = 0; i < 20; i++) s.step(0.05, w, 1, keys("a"), flat);
    expect(s.who).toBe(u.id); expect(Math.abs(s.eye.yaw - yaw)).toBeGreaterThan(0.8);
  });

  it("lets go of somebody who dies, and stays where it was", () => {
    const { w, sim, camp } = plain(), c = camp(0), u = sim.addUnit("villager", 0, c.x + 6, c.y + 6, 0), s = new Stroll();
    s.visit(w, u.id, flat, 0);
    for (let i = 0; i < 60; i++) s.step(0.05, w, 1, none, flat);
    const x = s.eye.x; w.units = [];
    for (let i = 0; i < 20; i++) expect(s.step(0.05, w, 1, none, flat)).not.toBeNull();
    expect(s.who).toBe(0);
    expect(Math.abs(s.eye.x - x)).toBeLessThan(0.1);
  });

  it("does not go through a wall, but along it", () => {
    const { w } = plain(), wall: Terrain = { floor: () => 0, high: (x) => (x > 101 ? 3 : 0) }, s = new Stroll();
    s.land(100, 100, -Math.PI / 4, wall);
    for (let i = 0; i < 100; i++) s.step(0.05, w, 1, keys("w"), wall);
    expect(s.eye.x).toBeLessThanOrEqual(101);
    expect(Math.abs(s.eye.y - 100)).toBeGreaterThan(1.5);
  });

  it("stays above the ground and on the map, whatever is held down", () => {
    const { w } = plain(), hills: Terrain = { floor: (x, y) => Math.sin(x) * 2 + Math.cos(y), high: () => 0 }, s = new Stroll();
    s.land(2, 2, 0.6, hills);
    for (let i = 0; i < 400; i++) { s.step(0.05, w, 1, keys("w", "shift", i % 90 < 45 ? "c" : " "), hills); expect(s.eye.up).toBeGreaterThan(hills.floor(s.eye.x, s.eye.y)); }
    for (const v of [s.eye.x, s.eye.y]) { expect(v).toBeGreaterThanOrEqual(-8); expect(v).toBeLessThanOrEqual(SIZE + 8); }
    expect(s.eye.h).toBeLessThanOrEqual(CEILING + 1);
  });

  it("asks for the map back once it is drawn out far enough", () => {
    const { w, sim, camp } = plain(), c = camp(0), u = sim.addUnit("villager", 0, c.x + 6, c.y + 6, 0), s = new Stroll();
    s.visit(w, u.id, flat, 0);
    expect(s.closer(1.2)).toBe(true);
    let n = 0; while (s.closer(0.8) && n < 50) n++;
    expect(n).toBeGreaterThan(2); expect(n).toBeLessThan(50);
  });
});

describe("what somebody is doing", () => {
  const names = ["Ada", "Bo"];
  it("is told in plain words, with the time a building still takes", () => {
    const m = plain(), c = m.camp(0), u = m.sim.addUnit("villager", 0, c.x + 5, c.y + 5, 0);
    expect(doing(m.w, u, names)).toBe("Nothing to do, waiting for work");
    m.order(0, { do: "build", building: "house", x: c.x + 7, y: c.y + 5 } as Command);
    m.run(8);
    expect(doing(m.w, u, names)).toMatch(/^Building a house, done in /);
    const b = m.w.buildings.find((q) => q.type === "house")!, left = buildLeft(m.w, b)!;
    m.run(left - 2); expect(b.done).toBeLessThan(b.need);
    m.run(4); expect(b.done).toBeGreaterThanOrEqual(b.need);
  });

  it("gives an onlooker nothing but what the eye can see", () => {
    const m = plain(), c = m.camp(1), u = m.sim.addUnit("spearman", 0, c.x - 14, c.y, 0);
    m.order(0, { do: "attack", units: [u.id], x: c.x, y: c.y } as unknown as Command); m.run(1);
    expect(seen(u)).not.toMatch(/Bo|Ada|march/i);
  });

  it("keeps everybody's name for the whole match", () => {
    for (let id = 0; id < 400; id++) { expect(nameOf(id, true)).toBeTruthy(); expect(nameOf(id, false)).toBeTruthy(); }
    expect(nameOf(77, true)).toBe(nameOf(77, true));
  });
});

describe("what an empire is thinking", () => {
  const rec = (o: Partial<DecisionRecord>): DecisionRecord => ({ id: 1, player: 0, seen: 0, tick: 0, latencyMs: 0, intent: "", expect: "", thoughts: "", commands: [], ...o });

  it("counts down to what is really under way", () => {
    const m = plain(), c = m.camp(0);
    m.sim.addUnit("villager", 0, c.x + 5, c.y + 5, 0);
    m.order(0, { do: "train", unit: "villager", count: 1 } as Command); m.run(1);
    const t = ahead(m.w, 0).find((x) => x.kind === "train")!, before = m.w.units.length;
    expect(t.left).toBeGreaterThan(1);
    expect(nextUp(m.w, 0)).toMatch(/villager ready in /);
    m.run(t.left! + 1);
    expect(m.w.units.length).toBe(before + 1);
  });

  it("knows about when a walker gets there", () => {
    const m = plain(), c = m.camp(0), u = m.sim.addUnit("spearman", 0, c.x + 5, c.y + 5, 0);
    m.order(0, { do: "move", units: [u.id], x: c.x + 22, y: c.y + 5 } as unknown as Command); m.run(1);
    if (!u.path.length) return expect(u.order.k).not.toBe("idle");
    const s = arrives(u); m.run(s + 3);
    expect(Math.hypot(u.x - (c.x + 22), u.y - (c.y + 5))).toBeLessThan(3);
  });

  it("gives the plan told last, unless it has gone stale or somebody else gave the order", () => {
    const { w } = plain(); w.tick = 1000;
    const plan = rec({ tick: 900, plan: "We flank Bo in 3 minutes.", intent: "gather" });
    expect(mind(w, 0, [plan, rec({ tick: 950, intent: "chop wood" })])).toMatchObject({ says: "We flank Bo in 3 minutes.", tick: 900 });
    w.tick = 900 + 400 * TPS;
    expect(mind(w, 0, [plan, rec({ tick: w.tick - 5, intent: "chop wood", thoughts: "we are cold" })]).says).toBe("Chop wood. We are cold.");
    expect(mind(w, 0, [rec({ by: "commander", tick: 10, plan: "not mine" }), rec({ player: 1, tick: 10, plan: "Bo's" })]).says).toBe("");
  });

  it("takes a plan out of a reply, and does without one", () => {
    expect(parseReply('{"plan":"  Smithy in 2 minutes, then Bo.  ","commands":[]}').plan).toBe("Smithy in 2 minutes, then Bo.");
    expect(parseReply('{"commands":[]}').plan).toBeFalsy();
    expect(parseReply(JSON.stringify({ plan: "x".repeat(900), commands: [] })).plan!.length).toBeLessThanOrEqual(280);
  });

  it("is put in words by every house bot, without giving away more than one breath of it", () => {
    const w = createWorld({ rules: RULES, seed: 11, map: "riverlands", timeLimit: 3600, seats: HOUSES.slice(0, 6).map((h) => ({ name: h.name })) }), sim = new Sim(w);
    const bots = HOUSES.slice(0, 6).map((h) => new Bot(h.persona)), last = bots.map(() => 0); let id = 1;
    for (let i = 0; i < 240 * TPS; i++) {
      for (let p = 0; p < 6; p++) if (w.tick % 30 === p) { const d = bots[p].decide(observe(sim, p, last[p])); last[p] = w.tick; expect(d.plan!.length).toBeGreaterThan(8); expect(d.plan!.length).toBeLessThanOrEqual(280); expect(d.plan).not.toMatch(/undefined|NaN|null|Infinity/); sim.apply({ id: id++, player: p, seen: w.tick, commands: d.commands } as never); }
      sim.tick();
    }
  });
});

describe("the picture down there", () => {
  /** A machine that needs `ms` for a frame at the top rung, and less further down. */
  const machine = (ms: number, p: Pace, seconds: number, gain = 0.72) => { for (let t = 0; t < seconds;) { const dt = Math.max(1 / 120, (ms * gain ** p.at) / 1000); p.step(dt); t += dt; } };

  it("steps down on a slow machine until it runs smoothly, and back up when there is room", () => {
    const p = new Pace(), top = p.at;
    machine(60, p, 30);
    const low = p.at; expect(low).toBeGreaterThan(top); expect(60 * 0.72 ** low).toBeLessThan(26);
    machine(6, p, 60);
    expect(p.at).toBeLessThan(low);
  });

  it("does not spoil the picture where that wins no time", () => {
    const p = new Pace(), top = p.at;
    machine(40, p, 30, 1);
    expect(p.at).toBe(top);
  });

  it("does not take one long pause for a slow machine", () => {
    const p = new Pace(), at = p.at;
    for (let i = 0; i < 300; i++) p.step(i % 100 === 50 ? 2 : 0.0165);
    expect(p.at).toBeLessThanOrEqual(at);
  });

  it("takes bigger steps the slower it is, and starts where it was told to", () => {
    const p = new Pace(); machine(200, p, 4, 0.6); expect(p.at).toBeGreaterThanOrEqual(3);
    const q = new Pace(3); machine(20, q, 20, 1); expect(q.at).toBe(3); expect(q.settled).toBe(true);
  });

  it("neither climbs nor falls while the page itself holds pictures back", () => {
    const p = new Pace(2); for (let t = 0; t < 90; t += 0.02) p.step(0.02); expect(p.at).toBe(2);
  });

  it("never climbs above the least lag for a viewer who asked for it", () => {
    const p = new Pace(); p.least = LIGHT; p.step(0.01); expect(p.at).toBe(LIGHT);
    machine(5, p, 60); expect(p.at).toBe(LIGHT);
    machine(400, p, 30, 0.9); expect(p.at).toBeGreaterThan(LIGHT);
  });

  it("guesses a start from the graphics card, and knows when there is none", () => {
    const angle = (s: string) => `ANGLE (${s} Direct3D11 vs_5_0 ps_5_0, D3D11)`;
    const strong = angle("NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786)"), office = angle("Intel, Intel(R) UHD Graphics 620 (0x00005917)"), none = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)";
    expect(guess(strong)).toBe(0); expect(guess(office)).toBeGreaterThan(1); expect(guess(none)).toBe(LADDER.length - 1); expect(guess("")).toBe(0);
    expect(bare(none)).toBe(true); expect(bare(office)).toBe(false);
    expect(cardName(strong)).toBe("NVIDIA GeForce RTX 4070"); expect(cardName(office)).toBe("Intel UHD Graphics 620"); expect(cardName("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)")).toBe("Apple M2");
  });

  it("gives up something at every step down", () => {
    for (let i = 1; i < LADDER.length; i++) { const a = LADDER[i - 1], b = LADDER[i]; expect(b.scale).toBeLessThanOrEqual(a.scale); expect(b.rich).toBeLessThan(a.rich); expect(b.lush).toBeLessThan(a.lush); expect(b.people).toBeLessThan(a.people); expect(b.shadows).toBeGreaterThanOrEqual(a.shadows); }
  });

  it("never draws finer than the screen", () => {
    for (const r of LADDER) for (const dpr of [1, 1.5, 2, 3]) { const s = sharpness(r, dpr); expect(s).toBeGreaterThan(0.2); expect(s).toBeLessThanOrEqual(1); }
  });

  it("has a sound pose for every act, and moves from one frame to the next", () => {
    const acts: Act[] = ["stand", "guard", "walk", "chop", "mine", "hammer", "kneel", "hoe", "pick", "spear", "bow", "stab", "skulk", "fallen", "ride", "lance"];
    for (const act of acts) {
      let before: Float32Array | null = null;
      for (let t = 0; t < 4; t += 1 / 60) {
        const p = Float32Array.from(poseOf({ act, t, seed: 3, walk: t * 1.2, stride: act === "walk" ? 1 : 0, load: "", tool: "", blow: 0, run: 0 } as never));
        expect(p.length).toBe(POSE); for (const v of p) expect(Number.isFinite(v)).toBe(true);
        if (before) for (let i = 0; i < POSE; i++) expect(Math.abs(p[i] - before[i])).toBeLessThan(0.75);
        before = p;
      }
    }
  });

  it("gives everybody a look of their own that does not change", () => {
    for (const type of ["villager", "spearman", "archer", "thief", "scout", "knight"]) { expect(personOf(type, 9)).toEqual(personOf(type, 9)); expect(personOf(type, 9).wear.length).toBeGreaterThan(0); }
  });

  it("grows wheat inside the fence and out of the barns", () => {
    const c = clumps(); expect(c.length / 4).toBeGreaterThan(800);
    for (let i = 0; i < c.length; i += 4) {
      expect(Math.abs(c[i])).toBeLessThan(FIELD); expect(Math.abs(c[i + 1])).toBeLessThan(FIELD);
      expect(YARD.some(([x, z, w, d]) => Math.abs(c[i] - x) < w && Math.abs(c[i + 1] - z) < d)).toBe(false);
    }
  });
});
