import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FREE, MODELS, modelById } from "../src/agents/catalog.ts";
import { driverFor } from "../src/agents/drivers.ts";
import { answerFromRecord, askPrompt } from "../src/agents/interrogate.ts";
import { observe, render } from "../src/agents/observe.ts";
import { parseReply } from "../src/agents/parse.ts";
import { Bot, HOUSES } from "../src/agents/bots.ts";
import { rulebook } from "../src/agents/prompt.ts";
import { RULES, SIZE, TPS } from "../src/engine/rules.ts";
import { Sim, createWorld, hashWorld } from "../src/engine/sim.ts";
import { MatchHost } from "../src/host/match.ts";
import type { MatchConfig, Wire } from "../src/host/protocol.ts";
import { MatchStore, type Feed } from "../src/client/store.ts";
import { rules } from "../src/worker/agents.ts";

const answer = JSON.stringify({ intent: "open with villagers", expect: "food comes in", reasoning: "berries are close", commands: [{ do: "gather", units: ["idle:villager"], resource: "food" }, { do: "train", unit: "villager" }, { do: "summon", unit: "dragon" }], notes: "berries first" });
const replying = JSON.stringify({ ...JSON.parse(answer), reply: "Agreed, wood first.", commands: [{ do: "gather", units: ["villager:3"], resource: "wood" }] });

describe("reading a model's answer", () => {
  it.each([["bare", answer], ["fenced", "Here you go:\n```json\n" + answer + "\n```\nGood luck!"], ["after prose with braces", "I think {maybe} this:\n" + answer]])("accepts JSON that is %s", (_, text) => {
    const r = parseReply(text);
    expect(r.intent).toBe("open with villagers");
    expect(r.commands).toHaveLength(2);
    expect(r.rejected).toHaveLength(1);
  });
  it("does not mistake a fragment of a cut-off answer for the whole", () => { expect(() => parseReply(answer.slice(0, -20))).toThrow(/cut off/); });
  it("refuses prose", () => { expect(() => parseReply("I would rather not.")).toThrow(); });
});

describe("what a player can see", () => {
  it("never mentions a rival that is out of sight", () => {
    const w = createWorld({ seed: 3, map: "riverlands", timeLimit: 3600, seats: [{ name: "Ada" }, { name: "Bo" }] });
    const sim = new Sim(w), o = observe(sim, 0);
    expect(o.seen).toEqual([]);
    expect(o.known).toEqual([]);
    const s = w.starts[1];
    for (const place of o.places) expect(w.vis[0][Math.floor(place.y) * SIZE + Math.floor(place.x)]).toBeGreaterThan(0);
    expect(render(o)).not.toMatch(new RegExp(`\\b${s.x},${s.y}\\b`));
  });
  it("comes with rules that match the engine", () => { expect(rulebook()).toMatch(/chains cost 8 iron/i); });
});

// ---------------------------------------------------------------- mock providers
let server: Server, base = "", asked: { path: string; auth: string; body: any }[] = [], mode: "ok" | "reply" | "refuse" | "down" | "spent" | "busy" = "ok";
beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      const body = JSON.parse(raw);
      asked.push({ path: req.url!, auth: String(req.headers["x-api-key"] ?? req.headers.authorization), body });
      if (mode === "down") { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "secret detail sk-123" } })); }
      if (mode === "spent" || mode === "busy") { res.writeHead(429, { "x-ratelimit-reset": String(Date.now() + (mode === "spent" ? 9 * 3_600_000 : 20_000)) }); return res.end("{}"); }
      if (!req.url!.includes("/messages")) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 9 } }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const ev = (o: any) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
      ev({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 11, output_tokens: 1 } } });
      ev({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
      ev({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Food first." } });
      ev({ type: "content_block_stop", index: 0 });
      ev({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } });
      if (mode === "ok" || mode === "reply") ev({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: mode === "ok" ? answer : replying } });
      ev({ type: "content_block_stop", index: 1 });
      ev({ type: "message_delta", delta: { stop_reason: mode === "ok" || mode === "reply" ? "end_turn" : "refusal", stop_sequence: null }, usage: { output_tokens: 42 } });
      ev({ type: "message_stop" });
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

const keys = () => ({ ANTHROPIC_API_KEY: "test-a", OPENROUTER_API_KEY: "test-o", ANTHROPIC_BASE_URL: base, OPENROUTER_BASE_URL: base });
const ask = (id: string) => driverFor(modelById(id)!, keys())({ system: "s", turns: [{ role: "user", content: "u" }], effort: "low", maxTokens: 500 });

describe("providers", () => {
  it("calls Claude through the Messages API with adaptive thinking, and no sampling settings", async () => {
    mode = "ok"; asked = [];
    const r = await ask("claude-opus-5-6");
    expect(r).toMatchObject({ text: answer, thinking: "Food first.", tokensOut: 42 });
    const { path, auth, body } = asked[0];
    expect(path).toContain("/v1/messages");
    expect(auth).toContain("test-a");
    expect(body).toMatchObject({ model: "claude-opus-5-6", stream: true, thinking: { type: "adaptive" }, output_config: { effort: "low" } });
    expect(body).not.toHaveProperty("temperature");
  });
  it("calls every other maker through OpenRouter", async () => {
    asked = [];
    const r = await ask("openai/gpt-6.3-astra");
    expect(r).toMatchObject({ text: answer, tokensIn: 7, tokensOut: 9 });
    expect(asked[0]).toMatchObject({ auth: "Bearer test-o", body: { model: "openai/gpt-6.3-astra", reasoning: { effort: "low" } } });
  });
  it("turns failures into words for spectators, without provider details", async () => {
    mode = "refuse";
    await expect(ask("claude-opus-5-6")).rejects.toThrow("declined");
    mode = "down";
    for (const id of ["claude-opus-5-6", "openai/gpt-6.3-astra"]) await expect(ask(id)).rejects.toThrow(/^(?!.*(secret|sk-)).*$/);
    mode = "ok";
  });
  it("lists no model twice", () => { expect(new Set([...MODELS, ...FREE].map((m) => m.id)).size).toBe(MODELS.length + FREE.length); });
  it("asks for the free variant of every free model, by its full name and with no paid one to fall back on", async () => {
    mode = "ok";
    for (const m of FREE) {
      asked = [];
      await ask(m.id);
      expect(asked[0].body.model).toMatch(/^[a-z0-9-]+\/[a-z0-9.-]+:free$/);
      expect(asked[0].body).not.toHaveProperty("models");
      expect([m.inPrice, m.outPrice, m.gapMs]).toEqual([0, 0, 30_000]);
    }
  });
  it("gives a free model up when its day is spent, but not when it is only busy", async () => {
    mode = "spent";
    await expect(ask(FREE[0].id)).rejects.toMatchObject({ final: true, message: expect.stringContaining("used up") });
    mode = "busy";
    await expect(ask(FREE[0].id)).rejects.toMatchObject({ final: false });
    mode = "ok";
  });
});

describe("a match with a model in it", () => {
  const config: MatchConfig = { id: "m", createdAt: 0, seats: [{ kind: "model", model: "claude-opus-5-6", effort: "low" }, { kind: "bot", persona: "steward" }], setup: { seed: 21, map: "lakeland", timeLimit: 3600, seats: [{ name: "Claude Opus 5.6" }, { name: "The Steward" }] } };

  it("plays the model's orders, keeps its reasoning, restores from its log and answers for itself", async () => {
    mode = "ok";
    const wire: Wire[] = [], saw = new Map<number, string>();
    const h = new MatchHost(config, { send: (w) => wire.push(JSON.parse(JSON.stringify(w)) as Wire), driver: (id) => driverFor(modelById(id)!, keys()), saw: (id, t) => saw.set(id, t) });
    h.start();
    for (let t = 1; t <= 60 && !h.log.some((d) => d.player === 0); t++) { h.advanceTo(t); await new Promise((r) => setTimeout(r, 25)); }
    h.advanceTo(300, 400);
    h.stop();
    const d = h.log.find((x) => x.player === 0)!;
    expect(d).toMatchObject({ intent: "open with villagers", expect: "food comes in", thinking: "Food first.", notes: "berries first", tokensOut: 42 });
    expect(d.commands).toHaveLength(2);
    expect(saw.get(d.id)).toContain("Claude Opus 5.6");
    expect(h.sim.w.units.filter((u) => u.owner === 0 && u.order.k === "gather").length).toBeGreaterThan(3);

    const again = new MatchHost(config, { send() {} });
    again.restore(h.log, h.tick);
    expect(hashWorld(again.sim.w)).toBe(hashWorld(h.sim.w));

    const w = h.sim.w, ctx = { name: "Claude Opus 5.6", kind: "model" as const, players: w.players, events: w.events, log: h.log, player: 0, decision: d, event: null, saw: saw.get(d.id)!, now: w.tick };
    const p = askPrompt(ctx, "Why berries?", []);
    expect(p.system).toContain("You are Claude Opus 5.6");
    expect(p.system).toContain("berries are close");
    expect(answerFromRecord(ctx)).toContain("berries are close");

    // A spectator's browser hears only the wire, and must end up with the same world.
    let hear: (m: Wire) => void = () => {};
    const feed: Feed = { open: (on) => { hear = on; return () => {}; }, send() {}, counsel() {}, past: async () => null, ask: async () => "record" };
    const store = new MatchStore(feed);
    store.start();
    hear({ t: "hello", config, log: [], tick: 0, over: false, seat: -1, mine: [] });
    wire.forEach(hear);
    while (store.behind > 0) store.frame(0.05);
    expect(store.desync).toBe(false);
    expect(hashWorld(store.head.w)).toBe(hashWorld(h.sim.w));
    // A jump plays through a slice at once and the rest over the next frames.
    for (const t of [120, 33, 290]) { store.seek(t); for (let i = 0; i < 100 && store.world.tick !== t; i++) store.frame(0); expect(store.world.tick).toBe(t); }
    expect(store.report(d)).toContain("Claude Opus 5.6");
  }, 20_000);

  it("keeps the match going when a model fails", async () => {
    mode = "down";
    const h = new MatchHost(config, { send() {}, driver: (id) => driverFor(modelById(id)!, keys()) });
    h.start();
    for (let t = 1; t <= 60 && !h.log.some((d) => d.error); t++) { h.advanceTo(t); await new Promise((r) => setTimeout(r, 25)); }
    h.advanceTo(400, 500);
    h.stop();
    expect(h.log.find((d) => d.player === 0)?.error).toBeTruthy();
    expect(h.tick).toBe(400);
    mode = "ok";
  }, 20_000);

  it("hears its commander at once, answers on record, and only when it was spoken to", async () => {
    mode = "reply"; asked = [];
    const h = new MatchHost(config, { send() {}, driver: (id) => driverFor(modelById(id)!, keys()) });
    h.start();
    const until = async (done: () => boolean) => { for (let i = 0; i < 80 && !done(); i++) { h.advanceTo(h.tick + 1); await new Promise((r) => setTimeout(r, 25)); } expect(done()).toBe(true); };
    const mine = () => h.log.filter((d) => d.player === 0 && !d.by);
    await until(() => mine().length === 1);
    // Nobody had said anything, so there is nothing to answer.
    expect(mine()[0].commands.map((c) => c.do)).toEqual(["gather"]);
    expect(h.counsel(1, "a bot has no commander")).toBe(false);
    expect(h.counsel(0, "  Chop wood\nfirst.  ")).toBe(true);
    await until(() => mine().length === 2);
    h.stop();
    const said = h.log.find((d) => d.by)!, reply = mine()[1];
    expect(said).toMatchObject({ by: "commander", player: 0, commands: [{ do: "counsel", text: "Chop wood first." }] });
    expect(asked[1].body.messages.at(-1).content).toContain("Chop wood first.");
    expect(asked[0].body.system).toEqual(asked[1].body.system);
    expect(reply.commands[0]).toEqual({ do: "reply", text: "Agreed, wood first." });
    const ev = h.sim.w.events, heardIt = ev.find((e) => e.type === "counsel")!, answered = ev.find((e) => e.type === "reply")!;
    expect(answered).toMatchObject({ owner: 0, causes: [heardIt.id], decs: [reply.id], data: { text: "Agreed, wood first." } });
    // The rival never learns of it, and a replay tells the same story.
    expect(render(observe(h.sim, 1))).not.toMatch(/Chop wood|Agreed/);
    const again = new MatchHost(config, { send() {} });
    again.restore(h.log, h.tick);
    expect(hashWorld(again.sim.w)).toBe(hashWorld(h.sim.w));
    mode = "ok";
  }, 20_000);

  it("looks up early for a private message, but rests otherwise", async () => {
    mode = "ok"; asked = [];
    const h = new MatchHost(config, { send() {}, driver: (id) => driverFor(modelById(id)!, keys()) });
    h.start();
    const wait = async (ms: number) => { for (let t = 0; t < ms; t += 50) { h.advanceTo(h.tick + 1); await new Promise((r) => setTimeout(r, 50)); } };
    await wait(1500);
    expect(asked).toHaveLength(1);
    h.submit(1, { seen: h.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands: [{ do: "say", to: "Claude Opus 5.6", text: "Do you want my wood?" }] });
    await wait(5000);
    h.stop();
    expect(asked).toHaveLength(2);
    expect(asked[1].body.messages.at(-1).content).toContain("Do you want my wood?");
  }, 20_000);
});

describe("the house bots", () => {
  it("do not all take a stranger at their word", () => {
    const signed = [1, 2, 3].map((seed) => {
      const w = createWorld({ rules: RULES, seed, map: "riverlands", timeLimit: 3600, seats: HOUSES.map((h) => ({ name: h.name })) }), sim = new Sim(w);
      const bots = HOUSES.map((h) => new Bot(h.persona)), last = HOUSES.map(() => 0);
      let id = 1;
      const act = (player: number, commands: never[] | object[]) => sim.apply({ id: id++, player, seen: w.tick, commands: commands as never });
      for (let i = 0; i < 150 * TPS; i++) {
        // The first empire writes to everybody as soon as the battle opens.
        if (w.tick % 300 === 60) act(0, w.players.slice(1).map((p) => ({ do: "offer", to: p.name, kind: "peace", minutes: 10 })));
        for (let p = 1; p < 16; p++) if (w.tick % 30 === p) { const d = bots[p].decide(observe(sim, p, last[p])); last[p] = w.tick; act(p, d.commands); }
        sim.tick();
      }
      return w.pacts.filter((p) => p.a === 0 || p.b === 0).length;
    });
    for (const n of signed) expect(n).toBeLessThanOrEqual(5);
  });

  it("send a villager who found no place at a mine to something else", () => {
    const w = createWorld({ rules: RULES, seed: 3, map: "riverlands", timeLimit: 3600, seats: [{ name: "Ada" }, { name: "Bo" }] }), sim = new Sim(w), bot = new Bot("steward");
    const first = bot.decide(observe(sim, 0)).commands.find((c) => c.do === "gather");
    if (first?.do !== "gather") throw new Error("no work was given out");
    const again = new Bot("steward").decide(observe(sim, 0, 0, [`0 gathering ${first.resource}; 3 left idle, every place at the ${first.resource} near ${first.x},${first.y} is taken`]));
    const same = again.commands.filter((c) => c.do === "gather" && c.resource === first.resource && c.x !== undefined && Math.hypot(c.x - first.x!, c.y! - first.y!) < 8);
    expect(same).toHaveLength(0);
    expect(again.commands.some((c) => c.do === "gather")).toBe(true);
  });
});

describe("the guide", () => {
  it("shows no number with a long tail of decimals", () => {
    expect(rules()).not.toMatch(/\d\.\d{3,}/);
    expect(rules()).toContain("1.8 food a minute per person, 2.7 for soldiers");
  });
});
