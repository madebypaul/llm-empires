/** Headless matches between house bots, for balancing: npm run sim -- --n 4 --minutes 60 --map riverlands */
import { Bot, PERSONAS, type Persona } from "../src/agents/bots.ts";
import { observe, render } from "../src/agents/observe.ts";
import { clock, plain, tell } from "../src/engine/chronicle.ts";
import { TPS } from "../src/engine/rules.ts";
import { Sim, createWorld } from "../src/engine/sim.ts";
import type { MapKind } from "../src/engine/types.ts";

const arg = (k: string, d = "") => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const n = Number(arg("n", "1")), seed0 = Number(arg("seed", "1")), limit = Number(arg("minutes", "60")) * 60, stop = Number(arg("until", "0")) * 60 * TPS;
const maps: MapKind[] = arg("map") ? [arg("map") as MapKind] : ["riverlands", "lakeland", "highlands"];
const seats = arg("seats", "warden,lancer,steward,corsair").split(",") as Persona[];
const EVERY = 6 * TPS;
const wins: Record<string, number> = {}, tally: Record<string, number> = {}, reasons: Record<string, number> = {};
let ms = 0, total = 0, lateMs = 0, lateTicks = 0, looks = 0, lookMs = 0, worst = 0;

for (let g = 0; g < n; g++) {
  const order = seats.map((_, i) => seats[(i + g) % seats.length]);
  const w = createWorld({ seed: seed0 + g, map: maps[(seed0 + g) % maps.length], timeLimit: limit, seats: order.map((p) => ({ name: PERSONAS[p].name })) });
  const sim = new Sim(w), bots = order.map((p) => new Bot(p));
  const last = order.map(() => 0), results = order.map(() => [] as string[]);
  let id = 1;
  const t0 = performance.now();
  while (!w.over && (!stop || w.tick < stop)) {
    const t1 = performance.now();
    for (let p = 0; p < bots.length; p++) {
      if (w.tick % EVERY !== (p * EVERY) >> 2 || !w.players[p].alive) continue;
      const a = performance.now(), o = observe(sim, p, last[p], results[p]), d = bots[p].decide(o);
      lookMs += performance.now() - a; looks++;
      last[p] = w.tick;
      results[p] = sim.apply({ id: id++, player: p, commands: d.commands, intent: d.intent, seen: w.tick });
      if (arg("why") === String(p) && d.commands.length) console.log(`   [${clock(w.tick / TPS)}] ${d.intent} | ${d.thoughts}\n      ${results[p].join(" / ")}`);
    }
    sim.tick();
    const dt = performance.now() - t1;
    worst = Math.max(worst, dt);
    if (w.tick > limit * TPS * 0.75) { lateMs += dt; lateTicks++; }
    if (arg("stats") && w.tick % (TPS * 60 * Number(arg("stats"))) === 0) {
      console.log(clock(w.tick / TPS), w.players.map((p) => {
        const us = w.units.filter((u) => u.owner === p.id), v = p.vitals;
        return `\n   ${p.name.slice(4).padEnd(8)}${p.alive ? "" : "OUT "} v${us.filter((u) => u.type === "villager").length} army${us.filter((u) => ["spearman", "archer", "knight"].includes(u.type)).length} pop${sim.pop(p.id)}/${sim.cap(p.id)} f${p.res.food | 0} w${p.res.wood | 0} s${p.res.stone | 0} i${p.res.iron | 0} g${p.res.gold | 0} R${sim.renown(p.id)} health${v.health | 0} happy${v.happiness | 0} ${p.path?.name ?? "-"} ${w.buildings.filter((b) => b.owner === p.id).reduce((m, b) => { m[b.type] = (m[b.type] ?? 0) + 1; return m; }, {} as Record<string, number>) && Object.entries(w.buildings.filter((b) => b.owner === p.id).reduce((m, b) => { m[b.type] = (m[b.type] ?? 0) + 1; return m; }, {} as Record<string, number>)).map(([k, c]) => `${k}${c}`).join(" ")}`;
      }).join(""));
    }
  }
  ms += performance.now() - t0; total += w.tick;
  for (const e of w.events) tally[e.type] = (tally[e.type] ?? 0) + 1;
  if (arg("report")) console.log(render(observe(sim, Number(arg("report")), w.tick - 300)));
  const name = w.over ? w.players[w.over.winner].name : "nobody yet", fell = w.events.filter((e) => e.type === "fallen").map((e) => `${w.players[e.other].name} ${clock(e.tick / TPS)}`).join(", ") || "none";
  wins[name] = (wins[name] ?? 0) + 1;
  reasons[w.over?.reason ?? "running"] = (reasons[w.over?.reason ?? "running"] ?? 0) + 1;
  if (n === 1 && !arg("quiet")) for (const e of w.events) if (e.weight >= Number(arg("weight", "1"))) console.log(`${clock(e.tick / TPS)} ${"*".repeat(e.weight).padEnd(3)} ${plain(tell(e), w.players)}`);
  if (n > 1 || arg("quiet")) console.log(`seed ${seed0 + g} ${w.setup.map}: ${name} by ${w.over?.reason} at ${clock(w.tick / TPS)}, fallen ${fell}, decisions ${id - 1}`);
}
console.log(JSON.stringify({ wins, reasons, tally }), `${(ms / total).toFixed(3)} ms/tick, last quarter ${(lateMs / Math.max(1, lateTicks)).toFixed(3)}, worst tick ${worst.toFixed(0)} ms, a bot's look and thought ${(lookMs / looks).toFixed(2)} ms, ${(ms / 1000 / n).toFixed(1)} s per match`);
