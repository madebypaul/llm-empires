import {
  HOMELESS_GRACE, HUBS, STRENGTH, TPS, UNITS, UPKEEP, VITALS, harvest, isBoat, isMilitary, isSoldier, ticks, worth,
} from "./rules.ts";
import { blightStage, ringAt, within } from "./blight.ts";
import { tx, ty, type Sim } from "./sim.ts";
import { spread } from "./path.ts";
import type { Mood, Player, Unit } from "./types.ts";

/** How an empire is doing: food, health, happiness, wealth and power, and the reasons they change. */

const EVERY = 5;
const clamp = (v: number) => Math.max(0, Math.min(100, v));

/**
 * Change health or happiness at once and write down why. Blows of the same kind that land close
 * together are told as one: `why` gets the running count. The lower happiness already is, the less
 * one more blow takes from it, so a beaten empire can still find its feet.
 */
export function mood(sim: Sim, p: Player, stat: "health" | "happiness", delta: number, key: string, why: (n: number) => string, event = 0, n = 1) {
  if (!p.alive) return;
  const before = p.vitals[stat];
  if (stat === "happiness" && delta < 0) delta *= Math.min(1, 0.2 + before / 70);
  p.vitals[stat] = clamp(before + delta);
  const change = p.vitals[stat] - before, now = sim.w.tick;
  const last = p.moods.findLast((m) => m.stat === stat && m.key === key && now - m.tick < ticks(45));
  if (last) {
    last.n += n;
    last.delta = Math.round((last.delta + change) * 10) / 10;
    last.why = why(last.n);
    last.tick = now;
    return;
  }
  p.moods.push({ tick: now, stat, delta: Math.round(change * 10) / 10, why: why(n), event, key, n });
  if (p.moods.length > 12) p.moods.shift();
}

type Factor = [points: number, up: string, down: string];

/** Move a level toward what conditions deserve, and explain it once it has moved a few points. */
function drift(sim: Sim, p: Player, stat: "health" | "happiness", base: number, factors: Factor[]) {
  const goal = clamp(factors.reduce((n, f) => n + f[0], base)), v = p.vitals[stat];
  const step = Math.max(-0.45, Math.min(0.25, goal - v));
  p.vitals[stat] = clamp(v + step);
  p.drift[stat] += step;
  if (Math.abs(p.drift[stat]) < 5) return;
  const up = p.drift[stat] > 0;
  const lead = factors.filter((f) => (up ? f[0] > 0 && f[1] : f[0] < 0 && f[2])).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]))[0];
  const why = lead ? (up ? lead[1] : lead[2]) : up ? "time heals" : "the good mood wears off";
  const delta = Math.round(p.drift[stat] * 10) / 10;
  p.drift[stat] = 0;
  p.moods.push({ tick: sim.w.tick, stat, delta, why, event: 0, key: "drift", n: 1 } satisfies Mood);
  if (p.moods.length > 12) p.moods.shift();
}

/** People leave: hungry or miserable soldiers first, then villagers. */
function leave(sim: Sim, p: Player, n: number): Record<string, number> {
  const w = sim.w, gone: Record<string, number> = {};
  const all = w.units.filter((u) => u.owner === p.id && u.hp > 0 && !u.aboard && !isBoat(u.type) && u.type !== "ram" && u.type !== "scout")
    .sort((a, b) => (isSoldier(b.type) ? 1 : 0) - (isSoldier(a.type) ? 1 : 0) || a.hp - b.hp || b.id - a.id);
  for (const u of all.slice(0, n)) { u.hp = 0; gone[u.type] = (gone[u.type] ?? 0) + 1; }
  return gone;
}

/** Every five seconds: meals, moods, newcomers, departures and the books. `first` only fills in the books. */
export function tend(sim: Sim, first = false) {
  const w = sim.w, every = (seconds: number) => w.tick % ticks(seconds) === 0;
  const winter = (1 - harvest(w.tick)) * 2, ring = blightStage(w.blight, w.tick) ? ringAt(w.blight, w.tick) : null;
  for (const p of w.players) {
    if (!p.alive) { if (every(10)) sample(sim, p, 0); continue; }
    let workers = 0, soldiers = 0, hurt = 0, army = 0, people = 0, doomed = 0;
    let weakest: Unit | undefined;
    for (const u of w.units) {
      if (u.owner !== p.id || u.hp <= 0) continue;
      const max = UNITS[u.type].hp;
      people++;
      if (ring && !within(ring, u.x, u.y)) doomed++;
      if (isSoldier(u.type)) soldiers++; else workers++;
      if (!isBoat(u.type) && u.type !== "ram") { if (u.hp < max * 0.6) hurt++; if (!weakest || u.hp / max < weakest.hp / UNITS[weakest.type].hp) weakest = u; }
      if (isMilitary(u.type)) army += STRENGTH[u.type]! * (0.4 + (0.6 * u.hp) / max);
    }
    let walls = 0, home = false, queued = 0;
    for (const b of w.buildings) {
      if (b.owner !== p.id) continue;
      if (HUBS.includes(b.type)) home = true;
      queued += b.queue.length;
      if (b.done >= b.need) walls += b.type === "tower" ? 15 : b.type === "keep" ? 50 : 0;
    }
    if (!first) {
      const eat = EVERY * (workers * UPKEEP.worker + soldiers * UPKEEP.soldier);
      if (p.res.food >= eat) {
        p.res.food -= eat;
        p.hungry = Math.max(0, p.hungry - 2 * EVERY * TPS);
        if (!p.hungry) p.hungerEvent = 0;
      } else {
        p.res.food = 0;
        p.hungry += EVERY * TPS;
        const { x, y } = w.starts[p.id];
        if (!p.hungerEvent && p.hungry >= ticks(15)) p.hungerEvent = sim.emit("hunger", p.id, x, y, 2, { people });
      }
      const starved = p.hungry / TPS, cap = sim.cap(p.id), crowd = Math.max(0, people - cap), meals = people ? p.res.food / people : 0;
      const calm = w.tick - p.hurt > ticks(300), hospital = sim.has(p.id, "hospital");
      drift(sim, p, "health", 62, [
        [Math.min(14, meals * 1.4), "food enough for everyone", ""], [-Math.min(60, starved * 0.25), "", "hunger"],
        [-Math.min(25, crowd * 3), "", "too many people under too few roofs"], [hospital ? 14 : 0, "a hospital to go to", ""],
        [-14 * winter, "", "the winter cold"], [people ? -45 * (doomed / people) : 0, "", "the blight in the air"], [people ? -30 * (hurt / people) : 0, "", "wounds that nobody tends"],
      ]);
      drift(sim, p, "happiness", 52, [
        [Math.min(10, meals), "full stores", ""], [-Math.min(48, starved * 0.3), "", "empty bowls"],
        [-Math.min(20, crowd * 2), "", "no roof for the newcomers"], [calm ? 8 : -6, "five quiet minutes and more", "the fighting drags on"],
        [sim.has(p.id, "market") ? 6 : 0, "a busy market", ""], [sim.has(p.id, "keep") ? 5 : 0, "a keep to look up to", ""],
        [p.vitals.health < 45 ? -10 : p.vitals.health > 85 ? 4 : 0, "good health", "sickness in the houses"],
      ]);
      turnout(sim, p, people, cap, weakest, every);
      if (roofless(sim, p, home, people, queued)) continue;
      settle(sim, p);
    }
    p.vitals.wealth = Math.floor(worth(p.res) / 2);
    p.vitals.power = Math.round(army * 10 + walls + p.techs.length * 12);
    if (!first && every(10)) sample(sim, p, people);
  }
}

/** An empire whose people have built themselves a new life elsewhere has its seat there from now on. */
function settle(sim: Sim, p: Player) {
  const w = sim.w, b = sim.hub(p.id), was = w.starts[p.id];
  if (!b || b.done < b.need) return;
  const x = b.x + Math.floor(b.w / 2), y = b.y + Math.floor(b.h / 2);
  if ((x - was.x) ** 2 + (y - was.y) ** 2 < 24 * 24) return;
  w.starts[p.id] = { x, y };
  sim.emit("moved", p.id, x, y, 2, { place: sim.place(x, y), building: b.type }, { decs: [b.dec] });
}

function turnout(sim: Sim, p: Player, people: number, cap: number, weakest: Unit | undefined, every: (s: number) => boolean) {
  const w = sim.w, v = p.vitals, { x, y } = w.starts[p.id];
  if (v.health < VITALS.dying && every(60) && weakest) {
    weakest.hp = 0;
    sim.fxAt("fall", weakest.x, weakest.y, weakest.x, weakest.y, p.id);
    mood(sim, p, "happiness", -1.5, "sick", (n) => `${n} dead of sickness`);
  }
  if (v.happiness < VITALS.unrest && every(300)) {
    const left = leave(sim, p, Math.min(5, Math.ceil(people * 0.06)));
    sim.emit("unrest", p.id, x, y, 2, { left, riot: true }, { causes: [p.hungerEvent] });
  } else if (v.happiness < VITALS.desert && every(60)) {
    const left = leave(sim, p, 1);
    if (Object.keys(left).length) sim.emit("unrest", p.id, x, y, 1, { left }, { causes: [p.hungerEvent] });
  }
  if (v.happiness >= VITALS.settlers && every(120) && people < cap && p.res.food > 60) {
    const b = sim.hub(p.id), n = Math.min(cap - people, v.happiness > 88 ? 2 : 1);
    if (!b || b.done < b.need) return;
    for (const s of spread(w, b.x + b.w / 2, b.y + b.h, n, "foot")) sim.addUnit("villager", p.id, tx(s), ty(s), 0);
    sim.emit("settlers", p.id, b.x + b.w / 2, b.y + b.h / 2, 1, { count: n, place: sim.place(b.x, b.y) });
  }
}

/** With the last home gone, the people have a few minutes to raise another. True when the empire is over. */
function roofless(sim: Sim, p: Player, home: boolean, people: number, queued: number): boolean {
  const w = sim.w;
  if (home) {
    p.homeless = 0;
    if (people || queued || p.res.food >= UNITS.villager.cost.food) return false;
    sim.eliminate(p.id);
    return true;
  }
  const founders = w.units.some((u) => u.owner === p.id && u.type === "villager" && u.hp > 0);
  if (founders && !p.homeless) {
    p.homeless = w.tick;
    sim.emit("homeless", p.id, w.starts[p.id].x, w.starts[p.id].y, 3, { seconds: HOMELESS_GRACE }, { other: p.ruin.by, causes: [p.ruin.event] });
  }
  if (founders && w.tick - p.homeless < ticks(HOMELESS_GRACE)) return false;
  sim.eliminate(p.id);
  return true;
}

function sample(sim: Sim, p: Player, people: number) {
  const t = p.track, v = p.vitals;
  t.renown.push(sim.renown(p.id));
  t.health.push(p.alive ? Math.round(v.health) : 0);
  t.happiness.push(p.alive ? Math.round(v.happiness) : 0);
  t.wealth.push(p.alive ? v.wealth : 0);
  t.power.push(p.alive ? v.power : 0);
  t.people.push(people);
}

/** A rough word for a rival, for whoever has seen its land lately. */
export function impression(me: Player, q: Player): string {
  const a = me.vitals.power + 20, b = q.vitals.power + 20, words = [b > a * 1.8 ? "much stronger than you" : b > a * 1.2 ? "stronger than you" : b < a * 0.55 ? "weak" : b < a * 0.83 ? "weaker than you" : "about as strong as you"];
  if (q.vitals.happiness < VITALS.desert) words.push("close to revolt"); else if (q.vitals.happiness < 45) words.push("restless"); else if (q.vitals.happiness > VITALS.settlers) words.push("content");
  if (q.vitals.health < 40) words.push("sickly");
  return words.join(", ");
}
