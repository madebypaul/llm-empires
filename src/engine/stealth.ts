import { BUILDINGS, RES, SPY_FOR, STORES, THIEF_LOAD, THIEF_SHARE, THIEF_WORK, TPS, stock, ticks, worth } from "./rules.ts";
import { rectDist, clampTile, type Sim } from "./sim.ts";
import type { BasicCommand, Building, Order, Player, Stock, Unit } from "./types.ts";
import { mood } from "./vitals.ts";

/** Thieves: stealing, spying and fire. */

type Errand = Extract<Order, { k: "steal" | "spy" | "sabotage" }>;
type ErrandCommand = Extract<BasicCommand, { do: "steal" | "spy" | "sabotage" }>;

const errand = (u: Unit): Errand | null => (u.order.k === "steal" || u.order.k === "spy" || u.order.k === "sabotage" ? u.order : null);

export function startErrand(sim: Sim, p: Player, c: ErrandCommand, dec: number): string {
  const w = sim.w;
  let mark: { id: number; owner: number; x: number; y: number } | undefined;
  const closest = <K extends { x: number; y: number }>(all: K[], x: number, y: number) =>
    all.slice().sort((a, b) => Math.abs(a.x - x) + Math.abs(a.y - y) - Math.abs(b.x - x) - Math.abs(b.y - y))[0];
  if (c.do === "sabotage") {
    const x = clampTile(c.x), y = clampTile(c.y);
    mark = closest(p.known.filter((k) => Math.abs(k.x - x) <= 6 && Math.abs(k.y - y) <= 6), x, y);
    if (!mark) return `sabotage failed: you know of no rival building near ${x},${y}`;
  } else {
    const to = sim.rival(p.id, c.to);
    if (!to?.alive) return `${c.do} failed: no rival called ${String(c.to).slice(0, 40)}`;
    const homes = p.known.filter((k) => k.owner === to.id && STORES.includes(k.type));
    if (!homes.length) return `${c.do} failed: you have not found where ${to.name} lives. Scout for a camp, village, keep or storehouse first`;
    const near = c.do === "steal" && c.x !== undefined && c.y !== undefined ? { x: clampTile(c.x), y: clampTile(c.y) } : w.starts[p.id];
    mark = closest(homes, near.x, near.y);
  }
  const us = sim.select(p.id, c.units, mark.x, mark.y, (u) => u.type === "thief");
  if (!us.length) return `${c.do} failed: no such thieves`;
  const swim = c.do === "steal" && c.swim ? sim.party(p.id, us, dec) : 0;
  for (const u of us) sim.order(u, { k: c.do, to: mark.owner, id: mark.id, left: ticks(THIEF_WORK), seen: false, home: !!u.loot, swim }, dec);
  return `${us.length} ${us.length > 1 ? "thieves" : "thief"} on the way to ${w.players[mark.owner].name}'s ${BUILDINGS[p.known.find((k) => k.id === mark!.id)!.type].label} at ${mark.x},${mark.y}`;
}

/** Drop what you are doing and make for home. With `sim`, also unload when already there. */
export function homeward(u: Unit, sim?: Sim) {
  const o = errand(u);
  if (!sim) {
    if (o && !o.home) { o.home = true; u.path = []; u.goal = -1; }
    return;
  }
  const b = sim.dropoff(u, STORES);
  if (!u.loot || !b || rectDist(b, u.x, u.y) > 1.3) return;
  const me = sim.w.players[u.owner], { goods, event } = u.loot;
  for (const r of RES) me.res[r] += goods[r];
  me.plunder += worth(goods);
  u.loot = null;
  const party = sim.w.events.findLast((e) => e.type === "theft" && e.owner === u.owner && e.data.home);
  if (!party || !party.causes.includes(event)) sim.emit("theft", u.owner, u.x, u.y, 1, { home: true, place: sim.place(u.x, u.y) }, { causes: [event], decs: [u.dec] });
  mood(sim, me, "happiness", 0.7, "loot", () => "stolen goods came home", event);
}

export function runErrand(sim: Sim, u: Unit, o: Errand) {
  const w = sim.w;
  if (o.home) {
    const b = sim.dropoff(u, STORES);
    if (!b) { u.order = { k: "idle" }; return; }
    sim.go(u, b.x + b.w / 2, b.y + b.h / 2, 0.4);
    if (rectDist(b, u.x, u.y) <= 1.3 && !u.loot) { u.order = { k: "idle" }; u.path = []; }
    return;
  }
  const b = sim.building(o.id);
  if (!b || b.hp <= 0) return homeward(u);
  const got = sim.go(u, b.x + b.w / 2, b.y + b.h / 2, 0.4);
  if (sim.canSee(o.to, u) && rectDist(b, u.x, u.y) < 8) o.seen = true;
  if (rectDist(b, u.x, u.y) > 1.3) { if (got === 2) homeward(u); return; }
  u.path = [];
  u.goal = -1;
  if (--o.left > 0) return;
  // Everyone in the party who is at the wall by now acts together, so it is told as one deed.
  const party = w.units.filter((q) => {
    const e = q.owner === u.owner && q.hp > 0 && q.type === "thief" ? errand(q) : null;
    return e && e.k === o.k && e.id === o.id && !e.home && (q === u || rectDist(b, q.x, q.y) <= 1.6);
  });
  const seen = party.some((q) => errand(q)!.seen);
  if (o.k === "steal") steal(sim, u, b, party, seen);
  else if (o.k === "spy") spy(sim, u, b, seen);
  else ignite(sim, u, b, seen);
  for (const q of party) homeward(q);
}

/** What a deed done in the open under a pact costs: the wronged may walk out, and everyone hears why. */
function wrong(sim: Sim, u: Unit, victim: Player, seen: boolean): boolean {
  if (seen) victim.wronged[u.owner] = sim.w.tick;
  return seen && !!sim.pact(u.owner, victim.id);
}

function steal(sim: Sim, u: Unit, b: Building, party: Unit[], seen: boolean) {
  const w = sim.w, victim = w.players[b.owner], total: Stock = stock();
  const bags = party.map(() => {
    const bag = stock();
    let room = Math.min(THIEF_LOAD, Math.floor(RES.reduce((n, r) => n + victim.res[r], 0) * THIEF_SHARE));
    // Gold first, then whatever there is most of.
    for (const r of ["gold", ...RES.filter((q) => q !== "gold").sort((x, y) => victim.res[y] - victim.res[x])] as const) {
      const n = Math.min(room, Math.floor(victim.res[r] * (r === "gold" ? 0.3 : 0.5)));
      bag[r] = n; total[r] += n; room -= n;
      victim.res[r] -= n;
    }
    return bag;
  });
  const sum = RES.reduce((n, r) => n + total[r], 0), pact = wrong(sim, u, victim, seen);
  if (!sum) return;
  const spied = w.players[u.owner].intel.find((i) => i.of === victim.id);
  const event = sim.emit("theft", u.owner, b.x + b.w / 2, b.y + b.h / 2, pact ? 3 : 2,
    { goods: total, building: b.type, seen, pact, count: party.length, place: sim.place(b.x, b.y) },
    { other: victim.id, causes: [spied?.event ?? 0, u.swam, pact ? sim.pact(u.owner, victim.id)!.event : 0], decs: party.map((q) => q.dec) });
  party.forEach((q, i) => { q.loot = { goods: bags[i], from: victim.id, event }; });
  mood(sim, victim, "happiness", -Math.min(6, 1 + sum / 40), "robbed", () => `${sum} goods stolen from the ${BUILDINGS[b.type].label} near ${sim.place(b.x, b.y)}`, event);
}

function spy(sim: Sim, u: Unit, b: Building, seen: boolean) {
  const w = sim.w, me = w.players[u.owner], victim = w.players[b.owner], pact = wrong(sim, u, victim, seen);
  const event = sim.emit("spied", u.owner, b.x + b.w / 2, b.y + b.h / 2, 2, { seen, pact, place: sim.place(b.x, b.y) }, { other: victim.id, decs: [u.dec] });
  me.intel = [...me.intel.filter((i) => i.of !== victim.id), { of: victim.id, until: w.tick + SPY_FOR * TPS, event }];
}

function ignite(sim: Sim, u: Unit, b: Building, seen: boolean) {
  const w = sim.w, victim = w.players[b.owner], pact = wrong(sim, u, victim, seen);
  const event = sim.emit("sabotage", u.owner, b.x + b.w / 2, b.y + b.h / 2, pact ? 3 : 2, { building: b.type, seen, pact, place: sim.place(b.x, b.y) }, { other: victim.id, causes: [u.swam], decs: [u.dec] });
  b.fire = { until: w.tick + ticks(75), by: u.owner, dec: u.dec, event, seen };
  mood(sim, victim, "happiness", -2, "arson", () => `fire in the ${BUILDINGS[b.type].label} near ${sim.place(b.x, b.y)}`, event);
}
