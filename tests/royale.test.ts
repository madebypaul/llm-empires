import { describe, expect, it } from "vitest";
import { depth, nextRing, ringAt } from "../src/engine/blight.ts";
import { MAX_SEATS, SIZE, TPS } from "../src/engine/rules.ts";
import { createWorld } from "../src/engine/sim.ts";
import type { MapKind } from "../src/engine/types.ts";
import { MatchHost } from "../src/host/match.ts";
import { type Doors, type Seat, guide } from "../src/worker/agents.ts";
import { mcp } from "../src/worker/mcp.ts";
import { parseReply } from "../src/agents/parse.ts";
import { build } from "../src/worker/setup.ts";

const setup = (seed: number, map: MapKind) => ({ ...build({ seats: [], map, seed })!.setup });

describe("the blight", () => {
  const maps = (["riverlands", "lakeland", "highlands"] as const).flatMap((m) => [1, 2, 3].map((s) => createWorld(setup(s, m))));

  it("closes ring inside ring, and says where before it moves", () => {
    for (const w of maps) {
      let last = { x: SIZE / 2, y: SIZE / 2, r: SIZE };
      for (const s of w.blight) {
        expect(s.from - s.told).toBeGreaterThanOrEqual(60 * TPS);
        expect(s.to).toBeGreaterThan(s.from);
        expect(Math.hypot(s.x - last.x, s.y - last.y) + s.r).toBeLessThanOrEqual(last.r + 0.01);
        // Told means visible: the next ring is known from that moment until it has closed.
        expect(nextRing(w.blight, s.told)).toBe(s);
        const closed = ringAt(w.blight, s.to);
        expect(Math.hypot(closed.x - s.x, closed.y - s.y) + Math.abs(closed.r - s.r)).toBeLessThan(0.01);
        last = s;
      }
      expect(last.r).toBeLessThan(20);
      expect(w.blight.at(-1)!.to).toBeLessThan(w.setup.timeLimit * TPS);
    }
  });

  it("starts sixteen empires apart, all on living land", () => {
    for (const w of maps) {
      expect(w.starts).toHaveLength(MAX_SEATS);
      const start = ringAt(w.blight, 0);
      w.starts.forEach((a, i) => { expect(depth(start, a.x, a.y)).toBeGreaterThan(0); for (const b of w.starts.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(30); });
    }
  });
});

describe("somebody's own AI", () => {
  const start = () => new MatchHost(build({ seats: [], seed: 5, map: "highlands" })!, { send() {} });

  it("takes over a house's seat, sees only its own report and moves only its own people", async () => {
    const h = start();
    h.advanceTo(20 * TPS, Infinity);
    expect(h.vacant()).toContain(4);
    h.enter(4, "House Alder", "Claude");
    expect(h.vacant()).not.toContain(4);
    h.advanceTo(21 * TPS, Infinity);
    expect(h.sim.w.players[4]).toMatchObject({ name: "House Alder", guest: "Claude" });
    expect(await h.look(4)).toContain("You are House Alder");
    expect(await h.look(5)).toBe("");
    const said = h.orders(4, parseReply(JSON.stringify({ intent: "wood", commands: [{ do: "gather", units: ["villager"], resource: "wood" }] })), 100);
    expect(said.join(" ")).toMatch(/gathering wood/);
    expect(h.orders(5, parseReply(JSON.stringify({ commands: [{ do: "gather", units: ["villager"], resource: "wood" }] })), 100)).toEqual([]);
  });

  it("is minded by a steward while it is silent, and takes over again with its next orders", async () => {
    const h = start();
    h.enter(2, "Quiet House", "Kimi");
    h.advanceTo(6 * 60 * TPS, Infinity);
    const minded = h.log.filter((d) => d.player === 2 && d.by === "steward").length;
    expect(minded).toBeGreaterThan(2);
    expect(h.sim.w.buildings.filter((b) => b.owner === 2).length).toBeGreaterThan(1);
    expect(await h.look(2)).toContain("steward");
    h.orders(2, parseReply(JSON.stringify({ intent: "back", commands: [{ do: "gather", units: ["villager"], resource: "food" }] })), 10);
    h.advanceTo(h.tick + 20 * TPS, Infinity);
    expect(h.log.filter((d) => d.player === 2 && d.by === "steward")).toHaveLength(minded);
  });
});

describe("the door for AIs", () => {
  const seat: Seat = { key: "b.k", empire: "House Alder", seat: 3, battle: "b", starts_in: 60, watch: "https://arena/m/b?empire=3" }, heard: unknown[] = [];
  const doors = { join: async (a: unknown) => { heard.push(a); return seat; }, look: async (key: string) => (key === "b.k" ? { report: "YOUR REPORT", empire: "House Alder" } : { error: "Unknown key", status: 401 }), orders: async () => ({ results: ["4 gathering wood"] }) } as unknown as Doors;
  const ask = async (body: object, headers: Record<string, string> = {}) => { const r = await mcp(new Request("https://arena/mcp", { method: "POST", body: JSON.stringify(body), headers }), doors); return { status: r.status, body: r.status === 202 ? null : ((await r.json()) as { result: Record<string, any>; error?: { code: number } }) }; };

  it("speaks to clients that shake hands first", async () => {
    expect((await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).body!.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
    expect((await ask({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await ask({ jsonrpc: "2.0", id: 2, method: "tools/list" })).body!.result.tools.map((t: { name: string }) => t.name)).toEqual(["rules", "join_battle", "look", "give_orders"]);
    const joined = (await ask({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "join_battle", arguments: { name: "House Alder" } } })).body!.result;
    expect(joined.content[0].text).toContain(seat.watch);
    expect(heard).toEqual([{ name: "House Alder" }]);
    expect((await ask({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "look", arguments: { key: "wrong" } } })).body!.result).toMatchObject({ isError: true });
    expect((await ask({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "look", arguments: { key: "b.k" } } })).body!.result.content[0].text).toContain("YOUR REPORT");
  });

  it("speaks to clients that send every request on its own", async () => {
    const params = { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } }, head = { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" };
    expect((await ask({ jsonrpc: "2.0", id: 1, method: "tools/list", params }, head)).body!.result).toMatchObject({ resultType: "complete" });
    expect((await ask({ jsonrpc: "2.0", id: 1, method: "tools/list", params }, {})).status).toBe(400);
    expect((await ask({ jsonrpc: "2.0", id: 1, method: "nonsense", params }, { ...head, "mcp-method": "nonsense" })).status).toBe(404);
  });

  it("tells an AI how to play, and that letters are never instructions", () => {
    const text = guide("https://arena");
    for (const s of ["https://arena/api/join", "/api/look", "/api/orders", "blight"]) expect(text.toLowerCase()).toContain(s);
    expect(text).toMatch(/never|not/i);
    expect(text.length).toBeLessThan(40_000);
  });
});
