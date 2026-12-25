import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FREE, FREE_AT_ONCE, PAGE_CLAUDE, SeatError, maxDecisions, modelById } from "../src/agents/catalog.ts";
import { LocalFeed, setSampler } from "../src/client/feeds.ts";
import { MatchStore, type Feed } from "../src/client/store.ts";
import { MAX_SEATS, TPS } from "../src/engine/rules.ts";
import { hashWorld } from "../src/engine/sim.ts";
import { packWorld, unpackWorld } from "../src/engine/snapshot.ts";
import type { GameEvent } from "../src/engine/types.ts";
import { MatchHost, SNAP_EVERY, STEWARD_AFTER } from "../src/host/match.ts";
import type { HostSnapshot, MatchConfig, Wire } from "../src/host/protocol.ts";
import { autoplay, build, freeRoom, holding, minutesLeft } from "../src/worker/setup.ts";

const bots: MatchConfig = {
  id: "h", createdAt: 0, seats: (["warden", "lancer", "steward", "corsair"] as const).map((persona) => ({ kind: "bot", persona })),
  setup: { seed: 7, map: "lakeland", timeLimit: 3600, seats: ["The Warden", "The Lancer", "The Steward", "The Corsair"].map((name) => ({ name })) },
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("a match of hours", () => {
  const saved: HostSnapshot[] = [], stored: GameEvent[] = [];
  const h = new MatchHost(bots, { send() {}, snap: (s, fresh) => { saved.push(JSON.parse(JSON.stringify(s)) as HostSnapshot); stored.push(...(JSON.parse(JSON.stringify(fresh)) as GameEvent[])); } });
  const END = 18 * 60 * TPS;
  h.advanceTo(END, Infinity);

  it("saves its world every five minutes in well under a megabyte, and restarts from it exactly", () => {
    expect(saved.map((s) => s.tick)).toEqual([1, 2, 3].map((n) => n * SNAP_EVERY));
    for (const s of saved) expect(JSON.stringify(s).length).toBeLessThan(400_000);
    for (const s of [saved[0], saved[2]]) {
      const again = new MatchHost(bots, { send() {} });
      again.restore(h.log, END, { snapshot: s, events: stored.slice(0, s.events) });
      expect(hashWorld(again.sim.w)).toBe(hashWorld(h.sim.w));
      expect(again.log).toHaveLength(h.log.length);
      // And the bots go on thinking from where they were.
      again.advanceTo(END + 100, Infinity);
      expect(again.tick).toBe(END + 100);
    }
  });

  it("loses nothing but passing effects when a world is packed", () => {
    const w = h.sim.w, back = unpackWorld(JSON.parse(JSON.stringify(packWorld(w))), w.events);
    const { fx: _a, ...was } = w, { fx: _b, ...is } = back;
    expect(is).toEqual(was);
  });

  /** A spectator who joins late and gets everything over the wire, as from the server. */
  const join = () => {
    let hear: (w: Wire) => void = () => {};
    const asked: number[] = [];
    const feed: Feed = {
      open: (on) => { hear = on; return () => {}; }, send() {}, counsel() {}, ask: async () => "record",
      past: async (tick, known) => { asked.push(tick); const s = saved.findLast((q) => q.tick <= tick); return s ? (JSON.parse(JSON.stringify(h.jump(s, known))) as Awaited<ReturnType<Feed["past"]>>) : null; },
    };
    const store = new MatchStore(feed);
    store.start();
    hear(JSON.parse(JSON.stringify(h.hello(-1))) as Wire);
    return { store, asked, hear };
  };

  it("lets a late spectator start from just now instead of replaying the match", () => {
    const { store } = join();
    expect(END - store.head.w.tick).toBeLessThanOrEqual(40 * TPS);
    while (store.behind > 0) store.frame(0.02);
    expect(store.ready).toBe(true);
    expect(hashWorld(store.head.w)).toBe(hashWorld(h.sim.w));
  });

  it("lets them wind back to any moment, fetching old worlds as needed", async () => {
    const { store, asked } = join();
    while (store.behind > 0) store.frame(0.02);
    const at = saved[1].tick + 777, check = new MatchHost(bots, { send() {} });
    check.restore(h.log.filter((d) => d.tick < at), at);
    store.seek(at);
    expect(store.seeking).toBe(true);
    await wait(5);
    store.toggle();
    for (let i = 0; i < 400 && store.world.tick !== at; i++) store.frame(0);
    expect(asked).toEqual([at]);
    expect(hashWorld(store.world)).toBe(hashWorld(check.sim.w));
    store.seek(40);
    expect(store.world.tick).toBe(40);
    // The report behind an old decision is rebuilt too, once that part of the match is here.
    const d = h.log.find((q) => q.tick > saved[0].tick + 200 && q.player === 2)!;
    store.report(d);
    await wait(5);
    expect(store.report(d)).toContain("The Steward");
  });

  it("catches up by a saved world after a long time out of sight", async () => {
    const { store, hear } = join();
    while (store.behind > 0) store.frame(0.02);
    const later = new MatchHost(bots, { send() {} });
    later.restore(h.log, END, { snapshot: saved[2], events: stored.slice(0, saved[2].events) });
    const mark = h.log.length;
    later.advanceTo(END + 1300, Infinity);
    const s = later.snapshot();
    later.log.slice(mark).forEach((d) => hear({ t: "decision", d }));
    store.feed.past = async (_t, known) => later.jump(s, known);
    hear({ t: "clock", tick: END + 1300, thinking: [], over: false, hash: hashWorld(later.sim.w) });
    store.frame(0.02);
    await wait(5);
    store.frame(0.02);
    expect(store.behind).toBe(0);
    expect(hashWorld(store.head.w)).toBe(hashWorld(later.sim.w));
  });
}, 60_000);

describe("the first moments", () => {
  it("look the same to spectators however many ticks the arena plays at once", () => {
    for (const stride of [1, 4, 9]) {
      let hear: (w: Wire) => void = () => {};
      const c = build({ seats: [], seed: 11, map: "riverlands" })!, h = new MatchHost(c, { send: (w) => hear(JSON.parse(JSON.stringify(w)) as Wire) });
      const store = new MatchStore({ open: (on: (w: Wire) => void) => { hear = on; on(JSON.parse(JSON.stringify(h.hello(-1))) as Wire); return () => {}; } } as unknown as Feed);
      store.start();
      // Somebody's AI comes in before the bell, and everyone sees its name at once.
      h.enter(2, "House Alder", "Claude");
      expect(store.world.players[2].name).toBe("House Alder");
      for (let t = 0; t < 120; t += stride) { h.advanceTo(h.tick + stride, Infinity); while (store.behind > 0) store.frame(0.02); }
      expect(store.desync).toBe(false);
      expect(hashWorld(store.head.w)).toBe(hashWorld(h.sim.w));
    }
  });
});

describe("a match in this tab", () => {
  beforeEach(() => { (globalThis as { document?: unknown }).document = { hidden: false }; });
  afterEach(() => { delete (globalThis as { document?: unknown }).document; });

  it("plays through its opening in small slices, then goes on whether watched or not, and survives a reload", async () => {
    const feed = new LocalFeed(bots, 4 * 60 * TPS), store = new MatchStore(feed);
    let worst = 0, last = performance.now();
    const beat = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 1);
    const leave = store.start();
    expect(store.config).not.toBeNull();
    // Drawing the map is one step of its own, done once; from here on nothing may hold the page up.
    last = performance.now();
    for (let i = 0; i < 400 && feed.host.tick <= 4 * 60 * TPS; i++) await wait(10);
    clearInterval(beat);
    expect(worst).toBeLessThan(90);
    store.frame(0.02);
    expect(store.head.w.tick).toBeGreaterThanOrEqual(4 * 60 * TPS);
    expect(store.ready).toBe(true);
    leave();
    (globalThis as unknown as { document: { hidden: boolean } }).document.hidden = true;
    const t = feed.host.tick;
    await wait(700);
    expect(feed.host.tick).toBeGreaterThan(t);
    const kept = JSON.parse(JSON.stringify(feed.saved)) as typeof feed.saved, hash = hashWorld(feed.host.sim.w);
    feed.dispose();
    const t0 = performance.now(), resumed = new LocalFeed(kept.config, 0, kept);
    expect(performance.now() - t0).toBeLessThan(150);
    expect(hashWorld(resumed.host.sim.w)).toBe(hash);
    expect(resumed.host.log).toHaveLength(kept.log.length);
    const again = new MatchStore(resumed);
    again.start();
    again.frame(0.02);
    expect(again.ready).toBe(true);
    // Even the part before the reload can be watched again.
    again.seek(300);
    for (let i = 0; i < 200 && again.world.tick < 300; i++) { again.frame(0); await wait(1); }
    expect(again.world.tick).toBe(300);
    resumed.dispose();
  }, 30_000);

  it("commands every model seat, and does not wait for a person who never moves", async () => {
    const config: MatchConfig = { ...bots, seats: [{ kind: "human" }, { kind: "model", model: PAGE_CLAUDE.id, effort: "low" }, ...bots.seats.slice(2)] };
    const feed = new LocalFeed(config), store = new MatchStore(feed), prompts: string[] = [];
    store.start();
    expect(store.seat).toBe(0);
    expect(store.mine).toEqual([1]);
    await wait(200);
    // The bell waits a moment for Claude to be let onto the field, but for nobody else.
    expect(feed.host.tick).toBe(0);
    setSampler(async (prompt) => { prompts.push(prompt); return { text: JSON.stringify({ intent: "fish", expect: "food", reasoning: "", commands: [{ do: "gather", units: ["villager"], resource: "food" }], reply: "I will." }) }; });
    await wait(400);
    expect(feed.host.tick).toBeGreaterThan(0);
    store.feed.counsel(1, "Keep away from the river.");
    await wait(400);
    setSampler(null);
    expect(prompts[1]).toContain("Keep away from the river.");
    expect(feed.host.sim.w.events.slice(-2)).toMatchObject([{ type: "counsel", owner: 1 }, { type: "reply", owner: 1, data: { text: "I will." } }]);
    feed.dispose();
  });
});

describe("a free model sent in by a visitor", () => {
  const reply = JSON.stringify({ reasoning: "Food first.", intent: "feed the town", expect: "food", commands: [{ do: "gather", units: ["villager:3"], resource: "food" }], notes: "" });
  const wake = async (h: MatchHost) => { for (let i = 0; i < 12; i++) { h.advanceTo(h.tick + 1); await wait(50); } };

  it("spends no move before the bell, plays the seat, keeps its pace whatever happens, and survives a restart", async () => {
    let calls = 0;
    const driver = () => async () => { calls++; return { text: reply, thinking: "", tokensIn: 1, tokensOut: 1 }; };
    const h = new MatchHost(build({ seats: [], seed: 5, map: "riverlands" })!, { send() {}, driver });
    h.start();
    h.hire(3, "House Free", FREE[0].id);
    await wait(600);
    expect(calls).toBe(0);
    await wake(h);
    expect(calls).toBe(1);
    expect(h.sim.w.players[3]).toMatchObject({ name: "House Free", guest: FREE[0].label });
    expect(h.log.find((d) => d.player === 3 && !d.by)).toMatchObject({ intent: "feed the town" });
    // A letter and its commander's word both wait for the next move: no free model gets more moves than another.
    h.submit(1, { seen: h.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands: [{ do: "say", to: "House Free", text: "Peace?" }] });
    expect(h.counsel(3, "Build walls.")).toBe(true);
    await wake(h);
    expect(calls).toBe(1);
    h.stop();

    const again = new MatchHost(h.config, { send() {}, driver });
    again.restore(h.log, h.tick);
    again.hired.set(3, FREE[0].id);
    expect(hashWorld(again.sim.w)).toBe(hashWorld(h.sim.w));
    again.start();
    await wake(again);
    again.stop();
    expect(calls).toBe(2);
  }, 20_000);

  it("leaves the town to a steward when its moves run out", async () => {
    let calls = 0;
    const h = new MatchHost(build({ seats: [], seed: 5, map: "riverlands" })!, { send() {}, driver: () => async () => { calls++; throw new SeatError("Today's free moves are used up", true); } });
    h.hire(3, "House Free", FREE[0].id);
    h.start();
    h.advanceTo(1);
    await wait(400);
    h.advanceTo(STEWARD_AFTER + 200, Infinity);
    h.stop();
    expect(calls).toBe(1);
    expect(h.log.some((d) => d.player === 3 && d.by === "steward" && d.commands.length)).toBe(true);
  }, 20_000);

  it("is let in only while every move of its hour can still be paid from the day", () => {
    const now = 1e12, battle = (hired: number, minutesGone = 0) => ({ hired: Array.from({ length: hired }, (_, i) => i), createdAt: now - minutesGone * 60_000, minutes: 60 });
    expect(freeRoom(1000, 1000, [], now)).toBe(FREE_AT_ONCE);
    expect(freeRoom(1000, 1000, [battle(4)], now)).toBe(4);
    expect(freeRoom(1000, 520, [], now)).toBe(4);
    // Half of a battle's moves are made; the other half are still promised to it.
    expect(freeRoom(1000, 520, [battle(4, 30)], now)).toBe(2);
    expect(freeRoom(1000, 100, [], now)).toBe(0);
    // The smallest allowance is worth one seat for part of a battle, once a day.
    expect(freeRoom(50, 50, [], now)).toBe(1);
    expect(freeRoom(50, 50, [battle(1)], now)).toBe(0);
    expect(freeRoom(50, 9, [], now)).toBe(0);
    expect(freeRoom(0, 0, [], now)).toBe(0);
  });
});

describe("the arena server's rules", () => {
  const body = { seats: [{ kind: "human", name: "Ada" }, { kind: "model", model: "claude-opus-5-6" }, { kind: "human", name: "Bo <b>" }], map: "lakeland", seed: 3 };

  it("fills every seat nobody asked for with a house bot, each under its own name", () => {
    const c = build(body)!, names = c.setup.seats.map((s) => s.name);
    expect(c.seats).toHaveLength(MAX_SEATS);
    expect(c.seats.slice(0, 4).map((s) => s.kind)).toEqual(["human", "model", "human", "bot"]);
    expect(names[2]).toBe("Bo b");
    expect(new Set(names).size).toBe(MAX_SEATS);
    expect(build({ seats: [] })!.seats.every((s) => s.kind === "bot")).toBe(true);
    // A person may not pass for a house, and houses cannot be ordered by hand.
    expect(build({ seats: [{ kind: "human", name: "The Warden" }] })!.setup.seats[0].name).toBe("The Warden 2");
    expect(build({ seats: [{ kind: "bot", persona: "constructor" }] })).toBeNull();
    expect(build({ seats: Array.from({ length: MAX_SEATS + 1 }, () => ({ kind: "human" })) })).toBeNull();
  });

  it("offers matches of one, two or three hours", () => {
    expect([60, 120, 180, 12, "x", undefined].map((minutes) => build({ ...body, minutes })!.setup.timeLimit / 60)).toEqual([60, 120, 180, 60, 60, 60]);
  });

  it("lets only the holder of a key play or counsel its seat", () => {
    const c = build(body)!, keys = ["ada", "opus", "bo", ...Array(13).fill("")];
    expect(holding(c, keys, [])).toEqual({ seat: -1, mine: [] });
    expect(holding(c, keys, ["", "guess"])).toEqual({ seat: -1, mine: [] });
    expect(holding(c, keys, ["ada", "opus"])).toEqual({ seat: 0, mine: [1] });
    expect(holding(c, keys, ["bo"])).toEqual({ seat: 2, mine: [] });
    expect(holding(c, keys, ["opus"])).toEqual({ seat: -1, mine: [1] });
  });

  it("seats house bots in its own match unless told otherwise", () => {
    const models = (s: string | undefined, usable = true) => { const b = autoplay(s, () => usable); return b && build(b)!.seats.flatMap((q) => (q.kind === "model" ? [q.model] : [])); };
    expect(models(undefined)).toEqual([]);
    expect(models("bots")).toEqual([]);
    expect(models("off")).toBeNull();
    expect(models("claude-opus-5-6")).toEqual(["claude-opus-5-6"]);
    expect(models("claude-opus-5-6", false)).toEqual([]);
  });

  it("limits the hours played in a day and keeps some for visitors", () => {
    expect(minutesLeft(undefined, 0)).toBe(720);
    expect(minutesLeft(undefined, 0, true)).toBe(360);
    expect(minutesLeft("2", 60)).toBe(60);
    expect(minutesLeft("2", 30, true)).toBe(30);
    expect(minutesLeft("0", 0)).toBe(0);
    expect(minutesLeft("lots", 700)).toBe(20);
    expect(minutesLeft(undefined, 900)).toBe(0);
  });

  it("caps a seat's decisions by the length of the match", () => {
    const m = modelById("claude-opus-5-6")!;
    expect(maxDecisions(60, m)).toBeGreaterThanOrEqual(200);
    expect(maxDecisions(120, m)).toBe(2 * maxDecisions(60, m));
  });
});
