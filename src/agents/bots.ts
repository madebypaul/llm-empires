import { a, force } from "../engine/chronicle.ts";
import { BUILDINGS, MAX_POP, RES, TECHS, UNITS, isMilitary, isSoldier } from "../engine/rules.ts";
import { T, type BuildingType, type Command, type Res, type Tech, type UnitType } from "../engine/types.ts";
import { strength, type Observation } from "./observe.ts";

/**
 * House bots: scripted opponents that play through the same view and the same commands as a
 * model. They are never presented as AI models. Their "thoughts" are the rules that fired, with
 * the numbers they fired on.
 */

export type Persona = "warden" | "lancer" | "steward" | "corsair";

export const PERSONAS: Record<Persona, { name: string; line: string }> = {
  warden: { name: "The Warden", line: "Scripted. Hides archers in the woods, chains the tall grass, and waits." },
  lancer: { name: "The Lancer", line: "Scripted. Rushes knights and hits villagers before the walls are manned." },
  steward: { name: "The Steward", line: "Scripted. Builds wealth first, then strikes while others are busy fighting." },
  corsair: { name: "The Corsair", line: "Scripted. Lives off the lake and lands troops where nobody is looking." },
};

interface Style {
  order: BuildingType[];
  mix: Partial<Record<UnitType, number>>;
  techs: Tech[];
  villagers: number;
  /** Army strength at which it marches, and the earliest second it will. */
  marchAt: number;
  marchAfter: number;
  /** Share of villagers wanted on each resource once the economy is running. */
  labor: Record<Res, number>;
}

const STYLES: Record<Persona, Style> = {
  warden: {
    order: ["village", "armory", "blacksmith", "tower", "village", "hospital", "tower", "armory"],
    mix: { archer: 0.62, spearman: 0.38 }, techs: ["bodkin", "mail", "blades", "plate"],
    villagers: 20, marchAt: 19, marchAfter: 300, labor: { food: 0.36, wood: 0.38, stone: 0.12, iron: 0.14 },
  },
  lancer: {
    order: ["village", "armory", "blacksmith", "village", "hospital", "village", "armory"],
    mix: { knight: 0.72, spearman: 0.28 }, techs: ["mail", "blades", "plate"],
    villagers: 21, marchAt: 11, marchAfter: 170, labor: { food: 0.5, wood: 0.2, stone: 0.07, iron: 0.23 },
  },
  steward: {
    order: ["village", "village", "armory", "blacksmith", "hospital", "tower", "armory", "tower"],
    mix: { knight: 0.34, archer: 0.33, spearman: 0.33 }, techs: ["mail", "bodkin", "plate", "blades"],
    villagers: 21, marchAt: 25, marchAfter: 390, labor: { food: 0.4, wood: 0.3, stone: 0.12, iron: 0.18 },
  },
  corsair: {
    order: ["village", "dock", "armory", "blacksmith", "village", "hospital", "tower"],
    mix: { archer: 0.5, spearman: 0.5 }, techs: ["bodkin", "mail", "blades"],
    villagers: 19, marchAt: 15, marchAfter: 250, labor: { food: 0.26, wood: 0.44, stone: 0.12, iron: 0.18 },
  },
};

export interface BotDecision { intent: string; expect: string; thoughts: string; commands: Command[] }

interface Memory {
  phase: "build" | "march" | "home";
  target: { x: number; y: number; owner: number; what: string } | null;
  marched: number;
  peak: number;
  trapped: number;
  ambush: { x: number; y: number; name: string } | null;
  ambushAt: number;
  scout: number;
  said: Set<string>;
  roads: number;
  lastRally: string;
  prevIntent: string;
  ferryAt: number;
}

const d2 = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);

export class Bot {
  persona: Persona;
  private m: Memory = {
    phase: "build", target: null, marched: -999, peak: 0, trapped: -999, ambush: null, ambushAt: -999, scout: 0, said: new Set(),
    roads: 0, lastRally: "", prevIntent: "", ferryAt: -999,
  };

  constructor(persona: Persona) { this.persona = persona; }

  decide(o: Observation): BotDecision {
    const s = STYLES[this.persona];
    const cmds: Command[] = [];
    const why: string[] = [];
    let intent = "", expect = "";
    const say = (key: string, text: string) => { if (!this.m.said.has(key)) { this.m.said.add(key); cmds.push({ do: "say", text }); } };

    const res = { ...o.me.res };
    const spend = (c: Record<Res, number>) => { for (const r of RES) res[r] -= c[r]; };
    const can = (c: Record<Res, number>) => RES.every((r) => res[r] >= c[r]);
    const own = (t: BuildingType, ready = false) => o.buildings.filter((b) => b.type === t && (b.ready || !ready));
    const villagers = o.units.filter((u) => u.type === "villager");
    const army = o.units.filter((u) => isMilitary(u.type) && u.type !== "galley");
    const keep = o.buildings.find((b) => b.type === "keep");
    if (!keep) return { intent: "", expect: "", thoughts: "", commands: [] };
    const home = { x: o.me.x, y: o.me.y };
    const mid = { x: 31.5, y: 31.5 };
    const toMid = { x: Math.sign(mid.x - home.x), y: Math.sign(mid.y - home.y) };
    const idle = villagers.filter((v) => v.idle);
    /** Take named villagers off the idle list so a later order does not call them away. */
    const crew = (n: number, at: { x: number; y: number }) => {
      const pool = villagers.filter((v) => (v.idle || v.order === "gather") && !busy.has(v.id))
        .sort((a, b) => (a.idle ? 0 : 5) + d2(a, at) - (b.idle ? 0 : 5) - d2(b, at)).slice(0, n);
      for (const v of pool) { busy.add(v.id); const i = idle.indexOf(v); if (i >= 0) idle.splice(i, 1); }
      return pool.map((v) => String(v.id));
    };
    const busy = new Set<number>();

    // ---- The steward's book: people, houses, work.
    const queued = o.buildings.reduce((n, b) => n + b.queue.length, 0);
    const room = o.me.cap - o.me.pop;
    const target = Math.min(s.villagers, 8 + Math.floor(o.seconds / 11));
    const coming = o.buildings.reduce((n, b) => n + b.queue.filter((q) => q === "villager").length, 0);
    if (villagers.length + coming < target && room > 0 && coming < 2 + own("village", true).length && can(UNITS.villager.cost)) {
      const n = Math.min(2, room, target - villagers.length - coming, Math.floor(res.food / 50));
      cmds.push({ do: "train", unit: "villager", count: n });
      for (let i = 0; i < n; i++) spend(UNITS.villager.cost);
      why.push(`${villagers.length} villagers at work and I want ${target} by now, so the keep trains ${n} more.`);
    }

    for (const b of o.buildings) {
      if (!b.ready && b.crew === 0) {
        const hands = crew(2, b);
        if (hands.length) {
          cmds.push({ do: "repair", building: b.id, units: hands });
          why.push(`Nobody is working on the ${BUILDINGS[b.type].label} at ${b.x},${b.y}. ${hands.length} go back to it.`);
        }
      }
    }

    // Decide the next building: housing first when the limit bites, then the opening list.
    const pending = o.buildings.filter((b) => !b.ready);
    const counts: Partial<Record<BuildingType, number>> = {};
    let next: BuildingType | null = null;
    let note = "";
    const villagesSoon = own("village").length * 8 + 12;
    if (room <= 3 && villagesSoon <= o.me.cap && o.me.cap < MAX_POP) {
      next = "village";
      note = `Population ${o.me.pop} of ${o.me.cap}: without another village nobody else can be trained.`;
    } else {
      for (const b of s.order) {
        counts[b] = (counts[b] ?? 0) + 1;
        if (own(b).length < counts[b]!) { next = b; note = `Next on my list is ${a(BUILDINGS[b].label)}.`; break; }
      }
    }
    const berries = o.nodes.filter((n) => n.res === "food" && n.d < 20).reduce((a, n) => a + n.left, 0);
    const wantFarms = Math.max(0, Math.round(villagers.length * (s.labor.food + 0.06)) - Math.floor(berries / 130));
    if (own("farm").length < wantFarms && pending.filter((b) => b.type === "farm").length < 2 && (!next || res.wood > BUILDINGS[next].cost.wood + 50 || res.food < 60) && can(BUILDINGS.farm.cost)) {
      const n = own("farm").length;
      const at = { x: home.x - toMid.x + ((n % 4) - 1) * 3, y: home.y - toMid.y * 3 - toMid.y * Math.floor(n / 4) * 3 };
      cmds.push({ do: "build", building: "farm", ...at, units: crew(1, at) });
      spend(BUILDINGS.farm.cost);
      why.push(`Berries are thinning, so a farm goes up near the keep.`);
    }
    if (next && pending.filter((b) => b.type !== "farm").length < (o.seconds > 200 ? 2 : 1)) {
      if (can(BUILDINGS[next].cost)) {
        const at = this.siteFor(next, o, home, toMid);
        if (at) {
          cmds.push({ do: "build", building: next, x: at.x, y: at.y, units: crew(o.seconds < 60 ? 2 : 3, at) });
          spend(BUILDINGS[next].cost);
          intent = `raise ${a(BUILDINGS[next].label)}`;
          why.push(`${note} I can pay for it now.`);
          expect = next === "village" ? "room for eight more within half a minute" : `the ${BUILDINGS[next].label} stands within a minute`;
          next = null;
        }
      } else why.push(`${note} Saving for it.`);
    }

    // Labor: send the idle and rebalance the most crowded trade.
    const want = this.labor(s, o, next);
    const have: Record<Res, number> = { food: 0, wood: 0, stone: 0, iron: 0 };
    for (const v of villagers) if (v.job) have[v.job]++;
    const need = () => RES.slice().sort((a, b) => (have[a] - want[a] * villagers.length) - (have[b] - want[b] * villagers.length))[0];
    for (const v of idle.slice(0, 8)) {
      const r = need();
      have[r]++;
      cmds.push({ do: "gather", units: [String(v.id)], resource: r });
    }
    if (!idle.length && villagers.length > 6) {
      const poor = need();
      const rich = RES.slice().sort((a, b) => (have[b] - want[b] * villagers.length) - (have[a] - want[a] * villagers.length))[0];
      if (poor !== rich && have[poor] - want[poor] * villagers.length < -1.2 && have[rich] - want[rich] * villagers.length > 0.8) {
        const v = villagers.find((q) => q.job === rich && q.order === "gather" && !busy.has(q.id));
        if (v) {
          cmds.push({ do: "gather", units: [String(v.id)], resource: poor });
          why.push(`${poor[0].toUpperCase()}${poor.slice(1)} is running behind, so one villager moves over from ${rich}.`);
        }
      }
    }
    if (o.seconds > 210 && this.m.roads < 2 && res.wood > 170) {
      const far = o.nodes.find((n) => n.res === (this.m.roads ? "stone" : "iron") && n.d > 5 && n.d < 24);
      if (far) {
        cmds.push({ do: "road", x: home.x + toMid.x * 2, y: home.y + toMid.y * 2, x2: far.x, y2: far.y });
        spend({ food: 0, wood: far.d * 2, stone: 0, iron: 0 });
        why.push(`A road to the ${far.res} at ${far.x},${far.y} will speed every load.`);
      }
      this.m.roads++;
    }

    // ---- The forge.
    const smith = own("blacksmith", true).find((b) => !b.forging);
    const tech = s.techs.find((t) => !o.me.techs.includes(t));
    let saving: Record<Res, number> | null = next ? BUILDINGS[next].cost : null;
    if (smith && tech && (army.length >= 3 || o.seconds > 260)) {
      if (can(TECHS[tech].cost)) {
        cmds.push({ do: "research", tech });
        spend(TECHS[tech].cost);
        why.push(`The forge is free and the iron is in, so ${TECHS[tech].label} is next.`);
        intent ||= `forge ${TECHS[tech].label}`;
      } else if (!saving) saving = TECHS[tech].cost;
    }

    // ---- The muster.
    const soldiers = army.filter((u) => isSoldier(u.type));
    if (own("armory", true).length) {
      const canSpare = (c: Record<Res, number>) => can(c) && (!saving || RES.every((r) => c[r] === 0 || saving![r] === 0 || res[r] - c[r] >= saving![r] * (army.length < 5 ? 0.3 : 0.75)));
      const mix = (Object.entries(s.mix) as [UnitType, number][]).filter(([u]) => !UNITS[u].needs || own(UNITS[u].needs!, true).length);
      let slots = Math.min(4, o.me.cap - o.me.pop - queued * 0);
      for (let i = 0; i < 4 && slots > 0 && mix.length; i++) {
        const total = soldiers.length + 1;
        const inQueue = (u: UnitType) => o.buildings.reduce((n, b) => n + b.queue.filter((q) => q === u).length, 0) + cmds.filter((c) => c.do === "train" && c.unit === u).length;
        const pick = mix.slice().sort((a, b) =>
          (soldiers.filter((u) => u.type === a[0]).length + inQueue(a[0])) / total / a[1] - (soldiers.filter((u) => u.type === b[0]).length + inQueue(b[0])) / total / b[1])
          .find(([u]) => canSpare(UNITS[u].cost));
        if (!pick || own("armory", true).every((b) => b.queue.length >= 4)) break;
        cmds.push({ do: "train", unit: pick[0], count: 1 });
        spend(UNITS[pick[0]].cost);
        slots--;
      }
      const rams = army.filter((u) => u.type === "ram").length + o.buildings.reduce((n, b) => n + b.queue.filter((q) => q === "ram").length, 0);
      if (own("blacksmith", true).length && strength(soldiers) > s.marchAt * 0.7 && rams < (o.seconds > 420 ? 3 : 2) && can(UNITS.ram.cost)) {
        cmds.push({ do: "train", unit: "ram", count: 1 });
        spend(UNITS.ram.cost);
        why.push("The army is nearly strong enough to march. It will need a ram to break a keep.");
      }
    }

    if (this.persona === "corsair") this.sea(o, cmds, why, res, spend, can);

    // ---- Eyes.
    const scouts = o.units.filter((u) => u.type === "scout");
    if (scouts.length && (scouts[0].idle || scouts[0].order === "idle")) {
      const [cx, cy] = [home.x - mid.x, home.y - mid.y];
      const ring: [number, number][] = [
        [home.x + toMid.x * 10, home.y + toMid.y * 6], [mid.x - cy * 0.75, mid.y + cx * 0.75], [mid.x - cy * 0.3, mid.y + cx * 0.55],
        [mid.x - cx * 0.72, mid.y - cy * 0.72], [mid.x + cy * 0.4, mid.y - cx * 0.6], [mid.x + cy * 0.75, mid.y - cx * 0.75], [home.x + toMid.x * 15, home.y + toMid.y * 15],
      ];
      const [x, y] = ring[this.m.scout++ % ring.length];
      cmds.push({ do: "move", units: [String(scouts[0].id)], x: Math.round(x), y: Math.round(y) });
      why.push(`The scout rides on to ${Math.round(x)},${Math.round(y)}.`);
    } else if (!scouts.length && o.seconds > 60 && !o.buildings.some((b) => b.queue.includes("scout")) && can(UNITS.scout.cost) && room > 0) {
      cmds.push({ do: "train", unit: "scout" });
      why.push("My scout is gone. I will not fight blind.");
    }

    // ---- War.
    const war = this.war(o, s, army, home, toMid, cmds, why, say);
    if (war) { intent = war.intent; expect = war.expect; }
    intent ||= o.seconds < 120 ? "get the economy moving" : "grow the stores and the army";
    expect ||= "steady income while I watch the roads";
    return { intent, expect, thoughts: why.join(" "), commands: cmds };
  }

  private labor(s: Style, o: Observation, next: BuildingType | null): Record<Res, number> {
    const w = { ...s.labor };
    if (o.seconds < 100) { w.food = 0.5; w.wood = 0.42; w.stone = 0.08; w.iron = 0; }
    if (o.seconds < 45) { w.food = 0.55; w.wood = 0.45; w.stone = 0; }
    if (next) for (const r of RES) if (o.me.res[r] < BUILDINGS[next].cost[r]) w[r] += 0.12;
    for (const r of RES) w[r] *= o.me.res[r] > 300 ? 0.3 : o.me.res[r] > 180 ? 0.7 : o.me.res[r] < 40 && o.seconds > 100 ? 1.4 : 1;
    for (const r of ["stone", "iron"] as const) if (!o.nodes.some((n) => n.res === r && n.d < 30)) w[r] = 0;
    const sum = RES.reduce((a, r) => a + w[r], 0);
    for (const r of RES) w[r] /= sum;
    return w;
  }

  private siteFor(b: BuildingType, o: Observation, home: { x: number; y: number }, m: { x: number; y: number }): { x: number; y: number } | null {
    const n = o.buildings.filter((q) => q.type === b).length;
    if (b === "dock") {
      let best: { x: number; y: number } | null = null, bd = 1e9;
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          if (o.terrain(x, y) !== T.water) continue;
          const d = d2(home, { x, y }) + d2({ x, y }, { x: 31.5, y: 31.5 }) * 0.5;
          if (d < bd) { bd = d; best = { x, y }; }
        }
      }
      return best;
    }
    if (b === "village") {
      const near = o.nodes.filter((q) => q.res === (n % 2 ? "iron" : "wood") && q.d > 4 && q.d < 26)[0];
      return near ? { x: Math.round(near.x * 0.7 + home.x * 0.3), y: Math.round(near.y * 0.7 + home.y * 0.3) } : { x: home.x + m.x * 6, y: home.y - m.y * 3 };
    }
    const spots: Partial<Record<BuildingType, [number, number]>> = {
      armory: [m.x * 5, m.y * 1 + n * m.y * 4], blacksmith: [m.x * 1, m.y * 5], hospital: [m.x * 4, m.y * 5],
      tower: n ? [m.x * 3, m.y * 9] : [m.x * 9, m.y * 4],
    };
    const [dx, dy] = spots[b] ?? [m.x * 5, m.y * 5];
    return { x: home.x + dx, y: home.y + dy };
  }

  private sea(o: Observation, cmds: Command[], why: string[], res: Record<Res, number>, spend: (c: Record<Res, number>) => void, can: (c: Record<Res, number>) => boolean) {
    const dock = o.buildings.find((b) => b.type === "dock" && b.ready);
    if (!dock || o.me.cap - o.me.pop < 1) return;
    const boats = (t: UnitType) => o.units.filter((u) => u.type === t).length + o.buildings.reduce((n, b) => n + b.queue.filter((q) => q === t).length, 0);
    if (boats("fisher") < 4 && can(UNITS.fisher.cost)) {
      cmds.push({ do: "train", unit: "fisher" });
      spend(UNITS.fisher.cost);
      why.push(`${boats("fisher")} fishing boats on the lake. Fish need no farmland, so I want four.`);
    } else if (boats("fisher") >= 2 && boats("galley") < 3 && res.wood > 130 && can(UNITS.galley.cost)) {
      cmds.push({ do: "train", unit: "galley" });
      spend(UNITS.galley.cost);
      why.push("A galley lets me choose which shore the war happens on.");
    }
    const prey = o.seen.find((u) => UNITS[u.type].kind === "boat");
    if (prey) {
      const g = o.units.filter((u) => u.type === "galley" && u.idle);
      if (g.length) cmds.push({ do: "attack", units: g.map((u) => String(u.id)), x: prey.x, y: prey.y });
    }
  }

  private war(o: Observation, s: Style, army: Observation["units"], home: { x: number; y: number }, m: { x: number; y: number },
    cmds: Command[], why: string[], say: (k: string, t: string) => void): { intent: string; expect: string } | null {
    const mem = this.m;
    const soldiers = army.filter((u) => isSoldier(u.type));
    const mine = strength(soldiers);
    const foes = o.seen.filter((u) => isMilitary(u.type) && u.type !== "galley");
    const close = foes.filter((u) => o.buildings.some((b) => d2(b, u) < 13));
    const name = (id: number) => o.rivals.find((r) => r.id === id)?.name ?? "?";

    // Someone is at the gates.
    if (close.length) {
      const threat = strength(close);
      const near = close.slice().sort((a, b) => d2(a, home) - d2(b, home))[0];
      const ready = soldiers.filter((u) => u.order !== "ambush" && (mem.phase !== "march" || d2(u, home) < 20 || threat > 6));
      if (ready.length) {
        const count: Record<string, number> = {};
        for (const u of close) count[u.type] = (count[u.type] ?? 0) + 1;
        if (mine > threat * 0.55 || threat < 4) {
          if (ready.some((u) => u.idle || u.order === "move" || u.order === "retreat" || mem.phase === "march")) {
            cmds.push({ do: "attack", units: ready.filter((u) => !u.fighting).map((u) => String(u.id)), x: near.x, y: near.y });
          }
          mem.phase = "build";
          why.push(`${force(count)} from ${name(near.owner)} at ${near.x},${near.y}, close to my buildings. My strength ${mine.toFixed(0)} against ${threat.toFixed(0)}: I meet them.`);
          return { intent: `drive ${name(near.owner)} off my land`, expect: mine > threat ? "they break or run" : "a hard fight near my towers" };
        }
        cmds.push({ do: "retreat", units: ready.map((u) => String(u.id)) });
        why.push(`${force(count)} from ${name(near.owner)} outmatch me ${threat.toFixed(0)} to ${mine.toFixed(0)}. Better to fight beside the keep and the hospital.`);
        return { intent: "hold at the keep", expect: "the keep's arrows even the odds" };
      }
    }

    if (this.persona === "warden") {
      const set = this.trapwork(o, soldiers, home, cmds, why, say);
      if (set) return set;
    }

    // On the march.
    if (mem.phase === "march" && mem.target) {
      const field = soldiers.filter((u) => d2(u, home) > 14 || u.order === "attack");
      const s0 = strength(field);
      const lead = field.slice().sort((a, b) => d2(a, mem.target!) - d2(b, mem.target!))[0];
      const local = lead ? foes.filter((u) => d2(u, lead) < 11) : [];
      const gone = !o.known.some((k) => k.owner === mem.target!.owner && d2(k, mem.target!) < 4) && lead && d2(lead, mem.target) < 6;
      if (!field.length || s0 < mem.peak * 0.4 || strength(local) > s0 * 1.7) {
        mem.phase = "build";
        mem.marched = o.seconds;
        if (field.length) {
          cmds.push({ do: "retreat", units: field.map((u) => String(u.id)) });
          why.push(`The attack has spent itself: strength ${s0.toFixed(0)} left of ${mem.peak.toFixed(0)}, facing ${strength(local).toFixed(0)}. I pull back to heal.`);
          return { intent: "save what is left of the army", expect: "the hospital puts most of them back on their feet" };
        }
        return null;
      }
      if (gone) {
        const left = o.known.filter((k) => k.owner === mem.target!.owner).sort((a, b) => (a.type === "keep" ? -20 : 0) + d2(a, lead!) - (b.type === "keep" ? -20 : 0) - d2(b, lead!))[0];
        if (left) mem.target = { x: left.x, y: left.y, owner: left.owner, what: left.type };
        else { mem.phase = "build"; mem.target = null; return null; }
      }
      const idle = army.filter((u) => (u.idle || u.order === "guard") && !u.fighting && (d2(u, home) > 14 || u.type === "ram"));
      if (idle.length || gone) {
        cmds.push({ do: "attack", units: idle.map((u) => String(u.id)), x: mem.target!.x, y: mem.target!.y });
        why.push(`Pressing on to the ${BUILDINGS[mem.target!.what as BuildingType]?.label ?? "keep"} at ${mem.target!.x},${mem.target!.y}.`);
      }
      return { intent: `break ${name(mem.target!.owner)}`, expect: `their ${mem.target!.what} falls if the line holds` };
    }

    // Time to march?
    const horns = o.news.some((n) => n.includes("rivals are fighting"));
    const bold = horns && this.persona === "steward" ? 0.6 : 1;
    const hurry = o.left < 200 ? 0.6 : 1;
    if (mine >= s.marchAt * bold * hurry && o.seconds >= s.marchAfter * bold && o.seconds - mem.marched > 45) {
      const targets = o.known.filter((k) => o.rivals.find((r) => r.id === k.owner)?.alive);
      const score = (k: (typeof targets)[number]) => d2(k, home) + (k.type === "keep" ? -8 : k.type === "tower" ? 8 : k.type === "village" && this.persona === "lancer" ? -6 : 0) + (o.rivals.find((r) => r.id === k.owner)!.renown > o.me.renown ? 6 : 0);
      const t = targets.sort((a, b) => score(a) - score(b))[0];
      if (t) {
        const galleys = o.units.filter((u) => u.type === "galley").length;
        mem.phase = "march";
        mem.target = { x: t.x, y: t.y, owner: t.owner, what: t.type };
        mem.peak = mine;
        const go = army.filter((u) => !(this.persona === "warden" && u.order === "ambush" && o.units.filter((q) => q.order === "ambush").indexOf(u) < 4));
        if (this.persona === "corsair" && galleys && o.seconds - mem.ferryAt > 80) {
          const party = go.filter((u) => u.type !== "ram").slice(0, galleys * 8);
          const rest = go.filter((u) => !party.includes(u));
          mem.ferryAt = o.seconds;
          cmds.push({ do: "ferry", units: party.map((u) => String(u.id)), x: t.x, y: t.y });
          if (rest.length) cmds.push({ do: "attack", units: rest.map((u) => String(u.id)), x: t.x, y: t.y });
          why.push(`Strength ${mine.toFixed(0)} is enough. ${party.length} soldiers cross the water while the rest walk, so ${name(t.owner)} is hit from two sides.`);
          say("ferry", "Watch the water.");
          return { intent: `land troops behind ${name(t.owner)}`, expect: "they are looking at the road, not the shore" };
        }
        cmds.push({ do: "attack", units: go.map((u) => String(u.id)), x: t.x, y: t.y });
        why.push(`My army's strength is ${mine.toFixed(0)}, past the ${(s.marchAt * bold * hurry).toFixed(0)} I wanted${horns && bold < 1 ? ", and horns on the wind say my rivals are busy with each other" : ""}. ${name(t.owner)}'s ${BUILDINGS[t.type].label} at ${t.x},${t.y} is the nearest thing worth taking.`);
        if (this.persona === "lancer") say("march", "Bar your doors.");
        if (this.persona === "steward") say("march", "I waited until you were busy.");
        return { intent: `march on ${name(t.owner)}`, expect: horns && bold < 1 ? "their soldiers are elsewhere" : `we reach their ${BUILDINGS[t.type].label} within a minute` };
      }
      why.push("The army is ready but I have not found a rival yet.");
    }

    // Gather the army where it can cover the base.
    const camp = { x: home.x + m.x * 7, y: home.y + m.y * 6 };
    const stray = soldiers.filter((u) => u.idle && d2(u, camp) > 9 && u.order !== "ambush");
    const key = `${stray.map((u) => u.id).join()}`;
    if (stray.length && key !== mem.lastRally) {
      cmds.push({ do: "guard", units: stray.map((u) => String(u.id)), x: camp.x, y: camp.y });
      mem.lastRally = key;
    }
    return null;
  }

  /** Forest for the archers, chains in the tall grass in front of them. */
  private trapwork(o: Observation, soldiers: Observation["units"], home: { x: number; y: number }, cmds: Command[], why: string[], say: (k: string, t: string) => void) {
    const mem = this.m;
    if (mem.phase === "march") return null;
    const mid = { x: 31.5, y: 31.5 };
    if (!mem.ambush) {
      const woods = o.places.filter((p) => p.kind === "forest" && d2(p, home) > 7 && d2(p, home) < 27);
      const best = woods.sort((a, b) => d2(a, home) * 0.6 + d2(a, mid) - d2(b, home) * 0.6 - d2(b, mid))[0];
      if (best && soldiers.length >= 4) mem.ambush = { x: best.x, y: best.y, name: best.name };
    }
    if (!mem.ambush) return null;
    const archers = soldiers.filter((u) => u.type === "archer");
    const lying = archers.filter((u) => u.order === "ambush");
    const free = archers.filter((u) => u.order !== "ambush" && !u.fighting);
    if (free.length >= 3 && lying.length < 10 && o.seconds - mem.ambushAt > 20) {
      mem.ambushAt = o.seconds;
      const go = free.slice(0, 10 - lying.length);
      cmds.push({ do: "ambush", units: go.map((u) => String(u.id)), x: mem.ambush.x, y: mem.ambush.y, trigger: 5 });
      why.push(`${mem.ambush.name} lies between my keep and the middle of the map. ${go.length} archers standing still in there cannot be seen, and their first volley counts double.`);
      return { intent: `turn ${mem.ambush.name} into a killing ground`, expect: "whoever comes for me takes that road" };
    }
    const iron = o.me.res.iron;
    if (lying.length >= 3 && o.buildings.some((b) => b.type === "blacksmith" && b.ready) && o.chains.length < 9 && iron >= 32 && o.seconds - mem.trapped > 50) {
      const grass = this.cover(o, mem.ambush, home);
      if (grass) {
        mem.trapped = o.seconds;
        const n = Math.min(5, Math.floor(iron / 8));
        const [dx, dy] = Math.abs(grass.x - home.x) > Math.abs(grass.y - home.y) ? [0, 1] : [1, 0];
        const h = Math.floor(n / 2);
        cmds.push({ do: "chains", x: grass.x - dx * h, y: grass.y - dy * h, x2: grass.x - dx * h + dx * (n - 1), y2: grass.y - dy * h + dy * (n - 1) });
        why.push(`Horses hit my line hardest at the gallop. ${n} chains in the tall grass at ${grass.x},${grass.y} will stop them inside bowshot of ${mem.ambush.name}.`);
        say("chains", "Mind your step in the long grass.");
        return { intent: "chain the tall grass in front of my archers", expect: "a charge ends there, not at my gate" };
      }
    }
    return null;
  }

  private cover(o: Observation, near: { x: number; y: number }, home: { x: number; y: number }) {
    let best: { x: number; y: number } | null = null, bd = 1e9;
    for (let y = Math.max(1, near.y - 8); y < Math.min(63, near.y + 9); y++) {
      for (let x = Math.max(1, near.x - 8); x < Math.min(63, near.x + 9); x++) {
        if (o.terrain(x, y) !== T.tall || o.chains.some((c) => Math.abs(c.x - x) + Math.abs(c.y - y) < 3)) continue;
        const d = d2({ x, y }, near) + Math.abs(d2({ x, y }, home) - d2(near, home)) * 0.4;
        if (d < bd) { bd = d; best = { x, y }; }
      }
    }
    return best;
  }
}
