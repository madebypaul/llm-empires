import { clock, describeCondition, plain, tell } from "../engine/chronicle.ts";
import { placeName } from "../engine/map.ts";
import { BUILDINGS, RES, SIZE, TECHS, TPS, UNITS, isMilitary } from "../engine/rules.ts";
import type { Sim } from "../engine/sim.ts";
import { N, T, type BuildingType, type Res, type Stock, type Tech, type Unit, type UnitType } from "../engine/types.ts";

/** Everything one player may know at one moment. House bots and models get exactly the same view. */
export interface Observation {
  tick: number;
  seconds: number;
  left: number;
  me: { id: number; name: string; res: Stock; pop: number; cap: number; techs: Tech[]; renown: number; x: number; y: number };
  rivals: { id: number; name: string; alive: boolean; renown: number }[];
  units: {
    id: number; type: UnitType; x: number; y: number; hp: number; doing: string; idle: boolean; order: string;
    fighting: boolean; hidden: boolean; squad: string; job: Res | "";
  }[];
  buildings: { id: number; type: BuildingType; x: number; y: number; hp: number; ready: boolean; crew: number; queue: UnitType[]; forging: Tech | "" }[];
  /** Rival units in sight right now. */
  seen: { id: number; type: UnitType; owner: number; x: number; y: number; hp: number }[];
  /** Rival buildings, as last seen. */
  known: { type: BuildingType; owner: number; x: number; y: number; ago: number }[];
  chains: { x: number; y: number }[];
  plans: { name: string; when: string }[];
  nodes: { res: Res | "fish"; x: number; y: number; left: number; d: number }[];
  places: { name: string; kind: string; x: number; y: number }[];
  news: string[];
  results: string[];
  /** Terrain code of an explored tile, or -1. */
  terrain: (x: number, y: number) => number;
}

const doing = (sim: Sim, u: Unit): string => {
  if (u.aboard) return "aboard a galley";
  if (u.flee > sim.w.tick) return "fleeing";
  if (u.stun > 0) return "tangled or wounded";
  const o = u.order;
  switch (o.k) {
    case "idle": return "idle";
    case "gather": return `gathering ${o.res}`;
    case "fish": return "fishing";
    case "build": return "building";
    case "pave": return "paving";
    case "lay": return "laying chains";
    case "guard": return u.target ? "fighting" : "on guard";
    case "attack": return u.target ? "fighting" : `attacking toward ${Math.floor(o.x)},${Math.floor(o.y)}`;
    case "ambush": return o.sprung ? "ambush sprung" : u.hidden ? "hidden in ambush" : "moving into ambush";
    case "retreat": return "retreating";
    case "board": return "boarding";
    case "ferry": return "ferrying";
    case "move": return `moving to ${Math.floor(o.x)},${Math.floor(o.y)}`;
  }
};

export function observe(sim: Sim, p: number, since = 0, results: string[] = []): Observation {
  const w = sim.w, me = w.players[p], vis = w.vis[p], home = w.starts[p];
  const explored = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && vis[y * SIZE + x] > 0;

  const nodes: Observation["nodes"] = [];
  const kinds: [number, Res | "fish"][] = [[N.berries, "food"], [N.stone, "stone"], [N.iron, "iron"], [N.wood, "wood"], [N.fish, "fish"]];
  for (const [code, res] of kinds) {
    // Merge neighbouring tiles into one entry per 8x8 block.
    const blocks = new Map<number, { x: number; y: number; n: number; left: number }>();
    for (let i = 0; i < w.node.length; i++) {
      if (w.node[i] !== code || vis[i] === 0) continue;
      const x = i % SIZE, y = Math.floor(i / SIZE), k = Math.floor(y / 8) * 8 + Math.floor(x / 8);
      const b = blocks.get(k) ?? { x: 0, y: 0, n: 0, left: 0 };
      b.x += x; b.y += y; b.n++; b.left += w.amount[i];
      blocks.set(k, b);
    }
    const found = [...blocks.values()].map((b) => {
      const x = Math.round(b.x / b.n), y = Math.round(b.y / b.n);
      return { res, x, y, left: b.left, d: Math.round(Math.sqrt((x - home.x) ** 2 + (y - home.y) ** 2)) };
    }).sort((a, b) => a.d - b.d);
    nodes.push(...found.slice(0, res === "wood" ? 4 : 6));
  }

  const news: string[] = [];
  for (const e of w.events) {
    if (e.tick <= since || e.tick > w.tick) continue;
    const mine = e.owner === p || (e.other === p && !["ambush_set", "chains_laid", "spotted", "plan_fired"].includes(e.type));
    const loud = e.type === "fallen" || (e.type === "say" && e.owner !== p);
    if (mine && e.type !== "plan_set" && e.type !== "say") news.push(`${clock(e.tick / TPS)} ${plain(tell(e), w.players)}`);
    else if (loud) news.push(`${clock(e.tick / TPS)} ${plain(tell(e), w.players)}`);
    else if (e.type === "battle") news.push(`${clock(e.tick / TPS)} Horns and smoke near ${e.data.place}: rivals are fighting each other there.`);
  }

  return {
    tick: w.tick,
    seconds: Math.floor(w.tick / TPS),
    left: Math.max(0, Math.round(w.setup.timeLimit - w.tick / TPS)),
    me: { id: p, name: me.name, res: { ...me.res }, pop: sim.pop(p), cap: sim.cap(p), techs: me.techs.slice(), renown: sim.renown(p), x: home.x, y: home.y },
    rivals: w.players.filter((q) => q.id !== p).map((q) => ({ id: q.id, name: q.name, alive: q.alive, renown: sim.renown(q.id) })),
    units: w.units.filter((u) => u.owner === p).map((u) => ({
      id: u.id, type: u.type, x: Math.floor(u.x), y: Math.floor(u.y), hp: Math.round((100 * u.hp) / UNITS[u.type].hp),
      doing: doing(sim, u), idle: sim.isIdle(u), order: u.order.k, fighting: u.target > 0, hidden: u.hidden, squad: u.squad,
      job: u.order.k === "gather" ? u.order.res : u.job,
    })),
    buildings: w.buildings.filter((b) => b.owner === p).map((b) => ({
      id: b.id, type: b.type, x: b.x, y: b.y, hp: Math.round((100 * b.hp) / BUILDINGS[b.type].hp), ready: b.done >= b.need,
      crew: w.units.filter((u) => u.order.k === "build" && u.order.id === b.id).length,
      queue: b.queue.map((q) => q.unit), forging: b.research?.tech ?? "",
    })),
    seen: w.units.filter((u) => u.owner !== p && sim.canSee(p, u)).map((u) => ({
      id: u.id, type: u.type, owner: u.owner, x: Math.floor(u.x), y: Math.floor(u.y), hp: Math.round((100 * u.hp) / UNITS[u.type].hp),
    })),
    known: me.known.map((k) => ({ type: k.type, owner: k.owner, x: k.x, y: k.y, ago: Math.round((w.tick - k.tick) / TPS) })),
    chains: w.traps.filter((t) => t.owner === p).map((t) => ({ x: t.tile % SIZE, y: Math.floor(t.tile / SIZE) })),
    plans: me.plans.map((q) => ({ name: q.name, when: describeCondition(q.when) })),
    nodes,
    places: w.places.filter((q) => explored(q.x, q.y)).map(({ name, kind, x, y }) => ({ name, kind, x, y })),
    news: news.slice(-14),
    results,
    terrain: (x, y) => (explored(x, y) ? w.terrain[y * SIZE + x] : -1),
  };
}

const GLYPH: Record<number, string> = { [T.grass]: ".", [T.tall]: '"', [T.forest]: "F", [T.hill]: "h", [T.mountain]: "^", [T.water]: "~", [T.ford]: "=" };

/** The observation as text: what a model actually reads. */
export function render(o: Observation): string {
  const L: string[] = [];
  const { me } = o;
  L.push(`TIME ${clock(o.seconds)}, ${clock(o.left)} left. You are ${me.name}. Keep at ${me.x},${me.y}.`);
  L.push(`STORES ${RES.map((r) => `${r} ${Math.floor(me.res[r])}`).join(", ")}. POPULATION ${me.pop}/${me.cap}. FORGED ${me.techs.map((t) => TECHS[t].label).join(", ") || "nothing"}. RENOWN ${me.renown}.`);
  L.push(`RIVALS ${o.rivals.map((r) => `${r.name} (${r.alive ? `renown ${r.renown}` : "out"})`).join("; ")}`);

  if (o.results.length) L.push(`\nWHAT CAME OF YOUR LAST ORDERS\n${o.results.map((r) => `- ${r}`).join("\n")}`);
  if (o.news.length) L.push(`\nNEWS SINCE THEN\n${o.news.map((n) => `- ${n}`).join("\n")}`);

  // Units doing the same thing in the same place share a line.
  const groups = new Map<string, Observation["units"]>();
  for (const u of o.units) {
    const key = `${u.type}|${u.doing}|${u.squad}|${Math.floor(u.x / 6)}|${Math.floor(u.y / 6)}`;
    groups.set(key, [...(groups.get(key) ?? []), u]);
  }
  L.push("\nYOUR UNITS (type, ids, where, health, activity)");
  for (const g of groups.values()) {
    const hp = Math.round(g.reduce((s, u) => s + u.hp, 0) / g.length);
    L.push(`- ${g.length} ${g[0].type} [${g.map((u) => u.id).join(",")}] at ${g[0].x},${g[0].y}, ${hp}%, ${g[0].doing}${g[0].squad ? `, squad @${g[0].squad}` : ""}`);
  }
  L.push("\nYOUR BUILDINGS");
  for (const b of o.buildings) {
    L.push(`- ${b.type} #${b.id} at ${b.x},${b.y}${b.ready ? "" : `, under construction (${b.crew ? `${b.crew} at work` : "abandoned, send villagers with repair"})`}${b.hp < 95 && b.ready ? `, ${b.hp}% intact` : ""}${b.queue.length ? `, training ${b.queue.join(", ")}` : ""}${b.forging ? `, forging ${TECHS[b.forging].label}` : ""}`);
  }
  if (o.chains.length) L.push(`YOUR CHAINS at ${o.chains.map((c) => `${c.x},${c.y}`).join(" ")}`);
  if (o.plans.length) L.push(`YOUR STANDING PLANS\n${o.plans.map((q) => `- "${q.name}" fires ${q.when}`).join("\n")}`);

  const name = (id: number) => o.rivals.find((r) => r.id === id)?.name ?? "?";
  const foes = new Map<string, Observation["seen"]>();
  for (const u of o.seen) {
    const key = `${u.owner}|${u.type}|${Math.floor(u.x / 6)}|${Math.floor(u.y / 6)}`;
    foes.set(key, [...(foes.get(key) ?? []), u]);
  }
  L.push("\nRIVAL UNITS IN SIGHT");
  if (!foes.size) L.push("- none");
  for (const g of foes.values()) L.push(`- ${g.length} ${g[0].type} of ${name(g[0].owner)} at ${g[0].x},${g[0].y} near ${placeName(o.places, g[0].x, g[0].y).name}`);
  if (o.known.length) {
    L.push("RIVAL BUILDINGS KNOWN");
    for (const k of o.known.slice(0, 24)) L.push(`- ${k.type} of ${name(k.owner)} at ${k.x},${k.y}${k.ago > 5 ? ` (seen ${k.ago}s ago)` : ""}`);
  }

  L.push("\nRESOURCES FOUND (tiles from your keep)");
  for (const r of ["food", "wood", "stone", "iron", "fish"] as const) {
    const ns = o.nodes.filter((n) => n.res === r);
    if (ns.length) L.push(`- ${r}: ${ns.map((n) => `${n.x},${n.y} (${n.left} left, ${n.d} away)`).join("; ")}`);
  }
  const kinds: Record<string, string> = { forest: "FORESTS (hide foot soldiers)", reeds: "TALL GRASS (hides chains)", hill: "HILLS (sight and range)", ford: "FORDS (river crossings)", isle: "ISLAND", lake: "LAKE" };
  for (const [k, label] of Object.entries(kinds)) {
    const ps = o.places.filter((q) => q.kind === k);
    if (ps.length) L.push(`${label}: ${ps.map((q) => `${q.name} ${q.x},${q.y}`).join("; ")}`);
  }

  L.push("\nMAP, one mark per 2x2 tiles, ? unexplored, . grass, \" tall grass, F forest, h hill, ^ mountain, ~ water, = ford, K your buildings, X rival buildings");
  L.push(`      ${Array.from({ length: SIZE / 2 }, (_, i) => (i % 5 === 0 ? String(i * 2).padEnd(5) : "")).join("")}`);
  const mark = new Map<number, string>();
  for (const b of o.buildings) mark.set(Math.floor(b.y / 2) * 100 + Math.floor(b.x / 2), "K");
  for (const b of o.known) mark.set(Math.floor(b.y / 2) * 100 + Math.floor(b.x / 2), "X");
  for (let y = 0; y < SIZE; y += 2) {
    let row = "";
    for (let x = 0; x < SIZE; x += 2) {
      const m = mark.get((y / 2) * 100 + x / 2);
      if (m) { row += m; continue; }
      const ts = [o.terrain(x, y), o.terrain(x + 1, y), o.terrain(x, y + 1), o.terrain(x + 1, y + 1)].filter((t) => t >= 0);
      if (!ts.length) { row += "?"; continue; }
      const tally = new Map<number, number>();
      for (const t of ts) tally.set(t, (tally.get(t) ?? 0) + (t === T.grass ? 0.9 : 1));
      row += GLYPH[[...tally].sort((a, b) => b[1] - a[1])[0][0]];
    }
    L.push(`y=${String(y).padStart(2)}  ${row}`);
  }
  return L.join("\n");
}

/** Rough fighting strength, used by house bots and by the renown bars. */
export const strength = (units: { type: UnitType; hp: number }[]) =>
  units.reduce((s, u) => s + (isMilitary(u.type) ? ({ knight: 2.4, archer: 1.1, spearman: 1, ram: 0.4, galley: 1.8 } as Record<string, number>)[u.type] * (0.4 + (0.6 * u.hp) / 100) : 0), 0);
