/** Headless matches between house bots, for balancing: npm run sim -- --n 10 --map riverlands */
import { Bot, PERSONAS, type Persona } from "../src/agents/bots.ts";
import { observe } from "../src/agents/observe.ts";
import { clock, plain, tell } from "../src/engine/chronicle.ts";
import { TPS } from "../src/engine/rules.ts";
import { Sim, createWorld } from "../src/engine/sim.ts";
import type { MapKind } from "../src/engine/types.ts";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const n = Number(arg("n", "1")), seed0 = Number(arg("seed", "1")), limit = Number(arg("minutes", "12")) * 60;
const maps: MapKind[] = arg("map", "") ? [arg("map", "") as MapKind] : ["riverlands", "lakeland", "highlands"];
const seats = arg("seats", "warden,lancer,steward,corsair").split(",") as Persona[];
const wins: Record<string, number> = {}, tally: Record<string, number> = {}, reasons: Record<string, number> = {};
let ms = 0, total = 0;

for (let g = 0; g < n; g++) {
  const order = seats.map((_, i) => seats[(i + g) % seats.length]);
  const w = createWorld({ seed: seed0 + g, map: maps[g % maps.length], timeLimit: limit, seats: order.map((p) => ({ name: PERSONAS[p].name })) });
  const sim = new Sim(w);
  const bots = order.map((p) => new Bot(p));
  const last = order.map(() => 0), results = order.map(() => [] as string[]);
  let id = 1;
  const t0 = performance.now();
  while (!w.over) {
    for (let p = 0; p < bots.length; p++) {
      if (w.tick % 20 !== p * 5 || !w.players[p].alive) continue;
      const d = bots[p].decide(observe(sim, p, last[p], results[p]));
      last[p] = w.tick;
      results[p] = sim.apply({ id: id++, player: p, commands: d.commands });
      if (arg("why", "") === String(p) && d.commands.length) console.log(`   [${clock(w.tick / TPS)}] ${d.intent} | ${d.thoughts}\n      ${results[p].join(" / ")}`);
    }
    sim.tick();
    if (arg("stats", "") && w.tick % (TPS * 60) === 0) {
      console.log(clock(w.tick / TPS), w.players.map((p) => `${p.name.slice(4)} v${w.units.filter((u) => u.owner === p.id && u.type === "villager").length} pop${sim.pop(p.id)}/${sim.cap(p.id)} f${p.res.food | 0} w${p.res.wood | 0} s${p.res.stone | 0} i${p.res.iron | 0} R${sim.renown(p.id)}`).join(" | "));
    }
  }
  ms += performance.now() - t0; total += w.tick;
  for (const e of w.events) tally[e.type] = (tally[e.type] ?? 0) + 1;
  const name = w.players[w.over.winner].name;
  wins[name] = (wins[name] ?? 0) + 1;
  reasons[w.over.reason] = (reasons[w.over.reason] ?? 0) + 1;
  if (n === 1) for (const e of w.events) console.log(`${clock(e.tick / TPS)} ${"*".repeat(e.weight).padEnd(3)} ${plain(tell(e), w.players)}`);
  else console.log(`seed ${seed0 + g} ${w.setup.map}: ${name} by ${w.over.reason} at ${clock(w.over.tick / TPS)}, fallen ${w.players.filter((p) => !p.alive).map((p) => p.name).join(", ") || "none"}`);
}
console.log(wins, reasons, tally, `${(ms / total).toFixed(3)} ms/tick`);
