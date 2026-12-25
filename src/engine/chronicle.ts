import { BUILDINGS, TECHS, UNITS } from "./rules.ts";
import type { BuildingType, Condition, GameEvent, Player, Tech, UnitType } from "./types.ts";

/** A sentence made of plain text and references to players, so names can be drawn in their colors. */
export type Part = string | { p: number };

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
export const num = (n: number) => WORDS[n] ?? String(n);
const ordinal = (n: number) => ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"][n] ?? `${n}th`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const list = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

export const force = (count: Record<string, number>) =>
  list(Object.entries(count).sort((a, b) => b[1] - a[1]).map(([t, n]) => {
    const d = UNITS[t as UnitType];
    return `${num(n)} ${n === 1 ? d.label : d.plural}`;
  }));

export const battleName = (place: string, nth: number) => `${nth > 1 ? `${cap(ordinal(nth))} ` : ""}Battle of ${place.replace(/^the /, "the ")}`;

export const a = (noun: string) => `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;

const at = (place: string) => (/(Hill|Tor|Rise|Down|Seat|Fell|Cairn|Saddleback|Isle)$/.test(place) ? `on ${place}` : /Ford|Crossing/.test(place) ? `at ${place}` : `in ${place}`);

const FORGED: Record<Tech, string> = {
  mail: " forges mail armor. Plain arrows will start to glance off.",
  plate: " forges plate armor. Only bodkin arrows will bite now.",
  bodkin: " switches to bodkin arrows, made to punch through armor.",
  blades: " puts new edges on every sword and spear.",
};

export function describeCondition(c: Condition): string {
  switch (c.if) {
    case "enemy_near": return `if ${c.count && c.count > 1 ? `${num(c.count)} ` : ""}${c.unit && c.unit !== "any" ? UNITS[c.unit].plural : "enemy soldiers"} come within ${c.r ?? 7} tiles of ${c.x},${c.y}`;
    case "attacked": return "if attacked";
    case "have": return `once the stores hold ${list((["food", "wood", "stone", "iron"] as const).filter((r) => c[r]).map((r) => `${c[r]} ${r}`))}`;
    case "built": return `once the ${BUILDINGS[c.building]?.label ?? c.building} stands`;
    case "researched": return `once ${TECHS[c.tech]?.label ?? c.tech} is forged`;
    case "time": return `at ${clock(c.at)}`;
  }
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const deed = (d: { type: string; building?: BuildingType; tech?: Tech; unit?: UnitType; nth?: number }) =>
  d.type === "research" ? `forged ${TECHS[d.tech!].label}`
    : d.type === "launched" ? `launched ${d.nth === 1 ? "a first" : "another"} ${UNITS[d.unit!].label}`
    : d.type === "founded" ? `founded a ${ordinal(d.nth ?? 1)} village`
    : d.type === "landed" ? "landed troops"
    : d.type === "muster" ? "mustered more soldiers"
    : `raised ${a(BUILDINGS[d.building!].label)}`;

/** Tell one event as a sentence. */
export function tell(e: GameEvent): Part[] {
  const A = { p: e.owner }, B = { p: e.other }, d = e.data;
  switch (e.type) {
    case "begin": return ["The match begins. Each side has a keep, five villagers and a scout."];
    case "built": return [A, ` raises ${d.nth === 1 ? a(BUILDINGS[d.building as BuildingType].label) : `another ${BUILDINGS[d.building as BuildingType].label}`} near ${d.place}.`];
    case "founded": return [A, ` founds a ${d.nth === 1 ? "" : `${ordinal(d.nth)} `}village near ${d.place}.`];
    case "road": return [A, ` paves ${d.tiles} tiles of road near ${d.place}.`];
    case "muster": return [A, ` now fields ${force(d.count)}.`];
    case "research": return [A, FORGED[d.tech as Tech]];
    case "spotted": {
      const by = d.by in UNITS ? UNITS[d.by as UnitType].label : BUILDINGS[d.by as BuildingType].label;
      return [A, `’s ${by} spots ${force(d.count)} from `, B, ` near ${d.place}.`];
    }
    case "ambush_set": return [A, ` hides ${num(d.count)} ${d.count === 1 ? UNITS[d.unit as UnitType].label : UNITS[d.unit as UnitType].plural} ${at(d.place)}.`];
    case "ambush_sprung": return ["Ambush! ", A, `’s hidden ${UNITS[d.unit as UnitType].plural} strike ${force(d.prey)} from `, B, ` near ${d.place}.`];
    case "chains_laid": return [A, d.hidden > 0 ? ` hides ${num(d.count)} chains ${at(d.place)}.` : ` lays ${num(d.count)} chains near ${d.place}, in plain view.`];
    case "chains_sprung": return ["Chains snap taut ", at(d.place), ". ", B, ` loses its footing: ${force(d.caught)} caught by `, A, "."];
    case "charge": return [A, "’s knights charge home against ", B, ` near ${d.place}.`];
    case "glance": return [B, `’s arrows glance off `, A, `’s ${d.tech ? TECHS[d.tech as Tech].label : UNITS[d.unit as UnitType].plural}.`];
    case "battle": return [A, " and ", B, ` clash in the ${battleName(d.place, d.nth)}.`];
    case "battle_end": {
      const out: Part[] = e.owner >= 0 ? [A, ` wins the ${battleName(d.place, d.nth)}. `] : [`The ${battleName(d.place, d.nth)} ends without a winner. `];
      const sides = (d.sides as number[]).filter((s) => d.lost[s]);
      if (!sides.length) out.push("Nobody died.");
      sides.forEach((s, i) => out.push({ p: s }, ` lost ${force(d.lost[s])}${i < sides.length - 1 ? "; " : "."}`));
      return out;
    }
    case "raid": return [A, " raids ", B, `’s villagers near ${d.place}.`];
    case "razed": return d.building === "keep" ? [A, " brings down ", B, "’s keep."] : [A, " burns ", B, `’s ${BUILDINGS[d.building as BuildingType].label} near ${d.place}.`];
    case "launched": return [A, ` launches ${d.nth === 1 ? "a first" : "another"} ${UNITS[d.unit as UnitType].label}.`];
    case "landed": return [A, ` lands ${force(d.count)} near ${d.place}.`];
    case "saved": return [A, `’s hospital pulls a fallen ${UNITS[d.unit as UnitType].label} back from the brink.`];
    case "plan_set": return [A, ` leaves a standing order, “${d.name}”: act ${describeCondition(d.when)}.`];
    case "plan_fired": return [A, `’s standing order “${d.name}” triggers, ${d.lead} seconds after it was given.`];
    case "say": return [A, ` says: “${d.text}”`];
    case "meanwhile": return [`While others fought near ${d.place}, `, A, ` ${list([...new Set<string>(d.did.map(deed))])}.`];
    case "fallen": return [B, " is out of the match. ", A, " took the keep."];
    case "victory": return d.reason === "conquest" ? [A, " wins. No rival keep is left standing."] : ["Time. ", A, ` wins on renown, ${(d.renown as number[])[e.owner]} points.`];
  }
}

export const plain = (parts: Part[], players: Pick<Player, "name">[]) =>
  parts.map((p) => (typeof p === "string" ? p : players[p.p]?.name ?? "?")).join("");
