import { BUILDINGS, RES, TECHS, UNITS } from "./rules.ts";
import type { BuildingType, Condition, GameEvent, Player, Stock, Tech, UnitType } from "./types.ts";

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

/** "40 gold and 20 iron" */
export const goods = (s: Partial<Stock> | null | undefined) => {
  const all = RES.filter((r) => (s?.[r] ?? 0) > 0).map((r) => `${s![r]} ${r}`);
  return all.length ? list(all) : "nothing";
};
const some = (s: Partial<Stock> | undefined) => !!s && RES.some((r) => (s[r] ?? 0) > 0);

export const battleName = (place: string, nth: number) => `${nth > 1 ? `${cap(ordinal(nth))} ` : ""}Battle of ${place.replace(/^the /, "the ")}`;

export const a = (noun: string) => `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;

const at = (place: string) => (/(Hill|Tor|Rise|Down|Seat|Fell|Cairn|Saddleback|Seat|Isle)$/.test(place) ? `on ${place}` : /Ford|Crossing/.test(place) ? `at ${place}` : `in ${place}`);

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
    case "have": return `once the stores hold ${list(RES.filter((r) => c[r]).map((r) => `${c[r]} ${r}`))}`;
    case "built": return `once the ${BUILDINGS[c.building]?.label ?? c.building} stands`;
    case "researched": return `once ${TECHS[c.tech]?.label ?? c.tech} is forged`;
    case "time": return `at ${clock(c.at)}`;
  }
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const deed = (d: { type: string; building?: BuildingType; tech?: Tech; unit?: UnitType; nth?: number }) =>
  d.type === "research" ? `forged ${TECHS[d.tech!].label}`
    : d.type === "launched" ? `launched ${d.nth === 1 ? "a first" : "another"} ${UNITS[d.unit!].label}`
    : d.type === "founded" ? `founded a ${ordinal(d.nth ?? 1)} ${BUILDINGS[d.building ?? "village"].label}`
    : d.type === "landed" ? "landed troops"
    : d.type === "muster" ? "mustered more soldiers"
    : `raised ${a(BUILDINGS[d.building!].label)}`;

const total = (n: Record<string, number>) => Object.values(n).reduce((x, y) => x + y, 0);
const sentence = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1).replace(/[.\s]+$/, "")}.`;

/** Tell one event as a sentence, to somebody who may know everything. */
export function tell(e: GameEvent): Part[] {
  const A = { p: e.owner }, B = { p: e.other }, d = e.data;
  switch (e.type) {
    case "blight": return [d.moves ? `The blight closes in. Within ${Math.max(1, Math.round(d.lasts / 60))} minutes nothing will live farther than ${d.r} tiles from ${d.place}.${d.last ? " All pacts end here: only one empire will be left." : ""}`
      : `The ${d.last ? "last" : "next"} ring is known: ${d.r} tiles around ${d.place}. The land outside it begins to die in ${Math.max(1, Math.round(d.wait / 60))} minutes.`];
    case "withered": return [A, `’s ${BUILDINGS[d.building as BuildingType].label} near ${d.place} falls to the blight.`];
    case "moved": return [A, ` moves its seat to ${a(BUILDINGS[d.building as BuildingType].label)} near ${d.place}.`];
    case "entered": return [A, `${d.ai ? `, played by ${d.ai},` : ""} takes over from ${d.was}.`];
    case "begin": return ["The match begins. Each side has a camp, six villagers, a scout and a little food. Everything else must be earned."];
    case "built": return [A, ` raises ${d.nth === 1 ? a(BUILDINGS[d.building as BuildingType].label) : `another ${BUILDINGS[d.building as BuildingType].label}`} near ${d.place}.`];
    case "founded": return d.building === "camp" ? [A, ` pitches a new camp near ${d.place}.`] : [A, ` founds a ${d.nth === 1 ? "" : `${ordinal(d.nth)} `}village near ${d.place}.`];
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
    case "battle": return d.betrayal
      ? ["The pact is hardly cold. ", A, " and ", B, ` clash in the ${battleName(d.place, d.nth)}, and `, { p: d.by }, " is the one who broke it."]
      : [A, " and ", B, ` clash in the ${battleName(d.place, d.nth)}.`];
    case "battle_end": {
      const out: Part[] = e.owner >= 0 ? [A, ` wins the ${battleName(d.place, d.nth)}. `] : [`The ${battleName(d.place, d.nth)} ends without a winner. `];
      const sides = (d.sides as number[]).filter((s) => d.lost[s]);
      if (!sides.length) out.push("Nobody died.");
      sides.forEach((s, i) => out.push({ p: s }, ` lost ${force(d.lost[s])}${i < sides.length - 1 ? "; " : "."}`));
      return out;
    }
    case "raid": return [A, " raids ", B, `’s villagers near ${d.place}.`];
    case "razed": return d.raw ? [A, ` pulls down `, B, `’s unfinished ${BUILDINGS[d.building as BuildingType].label} near ${d.place}.`] : d.building === "keep" ? [A, " brings down ", B, "’s keep."] : d.fire ? [B, `’s ${BUILDINGS[d.building as BuildingType].label} near ${d.place} burns to the ground. `, A, "’s thief set the fire."] : [A, " burns ", B, `’s ${BUILDINGS[d.building as BuildingType].label} near ${d.place}.`];
    case "launched": return [A, ` launches ${d.nth === 1 ? "a first" : "another"} ${UNITS[d.unit as UnitType].label}.`];
    case "landed": return [A, ` lands ${force(d.count)} near ${d.place}.`];
    case "saved": return [A, `’s hospital pulls a fallen ${UNITS[d.unit as UnitType].label} back from the brink.`];
    case "plan_set": return [A, ` leaves a standing order, “${d.name}”: act ${describeCondition(d.when)}.`];
    case "plan_fired": return [A, `’s standing order “${d.name}” triggers, ${d.lead} seconds after it was given.`];
    case "say": return e.other >= 0 ? [A, " to ", B, `: “${d.text}”`] : [A, ` to all: “${d.text}”`];
    case "meanwhile": return [`While others fought near ${d.place}, `, A, ` ${list([...new Set<string>(d.did.map(deed))])}.`];
    case "fallen": return e.owner >= 0 && e.owner !== e.other ? [B, " is out of the match. The last blow was ", A, "’s."] : [B, " is out of the match. Nobody is left to raise another home."];
    case "victory": return d.reason === "conquest" ? [A, " wins. No rival has a home left."] : ["Time. ", A, ` wins on renown, ${(d.renown as number[])[e.owner]} points.`];
    case "dusk": return ["Dusk falls. Eyes reach less far, and thieves move more freely."];
    case "dawn": return ["Dawn breaks."];
    case "hunger": return [A, ` has run out of food with ${d.people} mouths to feed.`];
    case "homeless": return [A, ` has no home left. Its people have ${Math.round(d.seconds / 60)} minutes to raise a camp.`];
    case "path": return d.from ? [A, ` turns from the path of ${d.from} to the path of ${d.name}${d.why ? `: ${sentence(d.why)}` : "."}`] : [A, ` chooses the path of ${d.name}${d.why ? `: ${sentence(d.why)}` : "."}`];
    case "offer": return d.kind === "trade"
      ? [A, " offers ", B, ` ${goods(d.give)} for ${goods(d.want)}${d.text ? `: “${d.text}”` : "."}`]
      : [A, " offers ", B, ` ${d.kind === "peace" ? "peace" : "an alliance"} for ${d.minutes} minutes${some(d.give) ? `, with ${goods(d.give)}` : ""}${some(d.want) ? `, against ${goods(d.want)}` : ""}${d.text ? `: “${d.text}”` : "."}`];
    case "declined": return d.empty ? [A, " accepts, but ", B, " no longer has the goods. Nothing changes hands."] : [A, " turns down ", B, `’s offer of ${d.kind}${d.text ? `: “${d.text}”` : "."}`];
    case "pact": return [A, " and ", B, d.kind === "peace" ? ` agree on peace for ${d.minutes} minutes.` : ` become allies for ${d.minutes} minutes and share what they see.`,
      ...(some(d.give) || some(d.want) ? [" It cost ", some(d.want) ? B : A, ` ${goods(some(d.want) ? d.want : d.give)}.`] : [])];
    case "pact_broken": return [A, ` breaks ${d.kind === "peace" ? "the peace" : "the alliance"} with `, B, `, ${Math.max(1, Math.round(d.early / 60))} minutes early${d.grounds ? ", after being wronged" : ""}${d.text ? `: “${d.text}”` : "."}`];
    case "pact_over": return [`The ${d.kind} between `, A, " and ", B, " runs out."];
    case "trade": return [A, ` trades ${goods(d.give)} for `, B, `’s ${goods(d.want)}${d.lost ? `. ${d.lost}% is lost on the road` : ""}.`];
    case "tribute": return [A, " sends ", B, ` ${goods(d.got)}.`];
    case "theft": return d.home ? [A, "’s thieves are home with the goods."] : [A, `’s ${d.count > 1 ? `${num(d.count)} thieves take` : "thief takes"} ${goods(d.goods)} from `, B, `’s ${BUILDINGS[d.building as BuildingType].label} near ${d.place}, ${d.seen ? "and somebody sees" : "unseen"}${d.pact ? ", in the middle of a pact" : ""}.`];
    case "caught": return [A, " brings down ", B, `’s ${d.job === "spy" ? "spy" : d.job === "sabotage" ? "fire-setter" : "thief"} near ${d.place}${d.goods ? `. ${cap(goods(d.goods))} ${d.victim === e.owner ? "is back in the stores" : "goes back to its owner"}` : ""}${d.pact ? ". There was a pact between them" : ""}.`];
    case "looted": return [A, "’s soldiers carry off ", `${goods(d.goods)} from `, B, `’s fallen ${BUILDINGS[d.building as BuildingType].label}.`];
    case "spied": return [A, "’s spy learns what ", B, ` has and means to do${d.seen ? ", but is noticed" : ""}.`];
    case "sabotage": return [A, "’s thief sets fire to ", B, `’s ${BUILDINGS[d.building as BuildingType].label} near ${d.place}${d.seen ? " and is seen" : ""}.`];
    case "crossing": return [A, ` swims ${force(d.count)} across ${d.place} rather than march round.`];
    case "drowned": return [`${cap(d.place)} takes ${force(d.count)} of `, A, `, out of ${d.of} who swam.`];
    case "unrest": return d.riot ? ["Unrest among ", A, `’s people. ${cap(force(d.left) || "nobody")} ${total(d.left) === 1 ? "walks" : "walk"} out.`] : [cap(force(d.left)), " deserts ", A, "."];
    case "settlers": return [d.count > 1 ? `${cap(num(d.count))} settlers join ` : "A settler joins ", A, ` near ${d.place}. Word travels that life is good there.`];
    case "counsel": return [A, `’s commander advises: “${d.text}”`];
    case "reply": return [A, ` answers its commander: “${d.text}”`];
  }
}

export const plain = (parts: Part[], players: Pick<Player, "name">[]) =>
  parts.map((p) => (typeof p === "string" ? p : players[p.p]?.name ?? "?")).join("");

const OWN = new Set<GameEvent["type"]>(["ambush_set", "chains_laid", "plan_set", "plan_fired", "spotted", "counsel", "reply", "path", "hunger", "settlers", "crossing", "drowned", "withered", "moved"]);
const LOUD = new Set<GameEvent["type"]>(["begin", "fallen", "victory", "homeless", "dusk", "dawn", "blight", "entered"]);

/**
 * What one player gets to hear of an event, or null for nothing at all. A victim of thieves learns
 * that goods are gone, and whose thief it was only if somebody saw it.
 */
export function heard(e: GameEvent, p: number): Part[] | null {
  if (e.owner === p || LOUD.has(e.type)) return tell(e);
  if (OWN.has(e.type)) return null;
  const d = e.data;
  if (e.type === "pact" || e.type === "pact_over") return e.other === p ? tell(e) : null;
  if (e.type === "pact_broken") return tell(e);
  if (e.type === "say") return e.other === p || e.other === -1 ? tell(e) : null;
  // A pact abused in the open is everybody's news.
  if (d.pact && (d.seen || e.type === "caught")) return tell(e);
  if (e.type === "caught" && d.victim === p) return tell(e);
  if (e.other !== p) return (d.sides as number[] | undefined)?.includes(p) ? tell(e) : null;
  if (e.type === "theft") return d.home ? null : d.seen ? tell(e) : [`${cap(goods(d.goods))} ${/ and /.test(goods(d.goods)) ? "are" : "is"} missing from your ${BUILDINGS[d.building as BuildingType].label} near ${d.place}. Nobody saw who took it.`];
  if (e.type === "sabotage") return d.seen ? tell(e) : [`Fire breaks out in your ${BUILDINGS[d.building as BuildingType].label} near ${d.place}. Nobody saw who set it.`];
  if (e.type === "spied") return d.seen ? tell(e) : null;
  if (e.type === "razed" && d.unseen) return [`Your ${BUILDINGS[d.building as BuildingType].label} near ${d.place} has burned to the ground.`];
  if (e.type === "unrest") return null;
  return tell(e);
}
