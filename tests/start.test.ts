import { expect, it } from "vitest";
import { Sim, createWorld } from "../src/engine/sim.ts";
import { SIZE, TPS } from "../src/engine/rules.ts";
import { N, T } from "../src/engine/types.ts";
import type { BasicCommand, DecisionRecord } from "../src/engine/types.ts";
for (const map of ["riverlands", "lakeland", "highlands"] as const) it(`${map}: the orders a player's clicks send lead to wood and a first house`, () => {
  const w = createWorld({ seed: 11, map, timeLimit: 3600, seats: [{ name: "Me" }, { name: "Bo" }, { name: "Cy" }, { name: "Di" }] }), sim = new Sim(w);
  let id = 1; const give = (...commands: BasicCommand[]) => { const d: DecisionRecord = { id: id++, player: 0, seen: w.tick, tick: w.tick, latencyMs: 0, intent: "", expect: "", thoughts: "", commands }; return sim.apply(d); };
  const men = w.units.filter((u) => u.owner === 0 && u.type === "villager"), at = men[0];
  let best = -1, d0 = 1e9; for (let i = 0; i < SIZE * SIZE; i++) if (w.node[i] === N.wood && w.vis[0][i]) { const d = Math.hypot(i % SIZE - at.x, Math.floor(i / SIZE) - at.y); if (d < d0) { d0 = d; best = i; } }
  expect(best, "a tree in sight at the start").toBeGreaterThanOrEqual(0);
  give({ do: "gather", units: men.map((u) => String(u.id)), resource: "wood", x: best % SIZE, y: Math.floor(best / SIZE) } as BasicCommand);
  let t = 0; while (w.players[0].res.wood < 30 && t < 400 * TPS) { sim.tick(); t++; }
  expect(w.players[0].res.wood).toBeGreaterThanOrEqual(30);
  const camp = w.buildings.find((b) => b.owner === 0)!; let spot: [number, number] | null = null;
  for (let r = 3; r < 9 && !spot; r++) for (let k = -r; k <= r && !spot; k++) { const x = camp.x + k, y = camp.y + r, i = y * SIZE + x; if (w.terrain[i] === T.grass && !w.node[i] && !w.buildings.some((b) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h)) spot = [x, y]; }
  give({ do: "build", building: "house", x: spot![0], y: spot![1], units: men.map((u) => String(u.id)) } as BasicCommand);
  t = 0; const h = () => w.buildings.find((b) => b.owner === 0 && b.type === "house"); while (!(h() && h()!.done >= h()!.need) && t < 300 * TPS) { sim.tick(); t++; }
  expect(h()!.done).toBeGreaterThanOrEqual(h()!.need);
});
