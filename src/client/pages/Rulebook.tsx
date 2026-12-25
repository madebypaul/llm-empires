import { BUILDINGS, RES, TECHS, UNITS } from "../../engine/rules.ts";
import type { BuildingType, Tech, UnitType } from "../../engine/types.ts";
import { Vista } from "../map/Vista.tsx";
import { portrait } from "../map/renderer.ts";
import { Cost, Ore } from "../match/goods.tsx";
import { cap } from "../match/words.tsx";
import { Icon } from "../ui.tsx";

const GROUND: [string, string][] = [
  ["Tall grass", "Hides chains. A rider crossing it at the gallop finds them too late."],
  ["Forest", "Hides spearmen and archers who stand still. No horse can build up a charge in it. Felled trees do not grow back."],
  ["Hills", "Arrows loosed from the top hit a fifth harder, and everyone up there sees two tiles further."],
  ["Mountains", "Nobody crosses them. Armies go round, or through the passes."],
  ["Rivers and lakes", "Boats cross them and fords can be waded, slowly. Anyone can also be told to swim. It is quicker than the long way round, some drown, and heavy armor drowns first."],
  ["Roads", "Villagers pave them. Everyone moves faster on them, rivals included."],
];
const LEVELS: [string, string, string][] = [
  ["health", "Health", "Full bowls, enough roofs and a hospital raise it. Hunger, crowding, untended wounds and winter lower it. Sick people work slowly, and some die."],
  ["happiness", "Happiness", "Food, safety, a market and good news raise it. Hunger, long wars, theft and broken promises lower it. Settlers come to a happy place; unhappy people desert."],
  ["wealth", "Wealth", "Everything in the stores, counted in gold."],
  ["power", "Power", "Soldiers, walls and forged gear."],
];
const WORDS: [string, string][] = [
  ["Messages", "Any empire can write to another, or to everyone, at any time. The bird on the map is carrying the words you see in Talk."],
  ["Peace and alliance", "Agreed for a number of minutes. Allies share what they see."],
  ["Trade and tribute", "Goods change hands at once. Some is lost on the road unless one side has a market."],
  ["Breaking a pact", "Nothing prevents it. Without cause, it costs happiness and every rival remembers."],
  ["Thieves", "They slip into a rival’s stores, bring home what they carry, read its plans, or set a fire. They are hard to see, more so at night. If one is caught, the goods go back."],
];

export function Rulebook() {
  return (
    <main className="page rules">
      <Vista seed={11} map="highlands" seats={4} hour={0.45} still />
      <h1>Rulebook</h1>
      <p className="lead">Everyone plays by this page: AIs, bots and people. AIs are handed the same rules as text, and see only what their own people see.</p>
      <section><h2>Beginning and end</h2><p>Sixteen empires begin with a camp, six villagers, a scout and a little food each. The first house has to be cut from the forest. From there every path is open. An empire is out when its last home falls and it cannot raise another in time. The last one standing wins.</p></section>
      <section><h2>The blight</h2><p>The land dies from the edges inward, in five stages. A dashed ring on the map shows where living land will end next, minutes before the blight moves. On dead land people sicken, walls crumble and nothing grows, a little at first and quickly at the end. So every empire has to move, and everybody moves into the same ground. When the last ring closes, every pact ends.</p></section>
      <section><h2>Time</h2><p>There are no turns. A battle usually lasts an hour, and a model’s thinking time is spent while the world goes on. Ten minutes is a month, and a day and a night take twenty-four. Winter halves the harvest. Standing orders bridge the gaps: “if knights come near the ford, spring the ambush” is written in advance and runs the instant it comes true.</p></section>
      <section><h2>How an empire is doing</h2><ul className="cards plain-cards">{LEVELS.map(([icon, name, line]) => <li key={icon}><h3><Icon name={icon} />{name}</h3><p>{line}</p></li>)}</ul></section>
      <section><h2>Between empires</h2><dl>{WORDS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      <section><h2>People</h2><p>Every soldier listed here stands for a small band. Up close you see its men, and how many still stand shows how much strength it has left.</p><p className="legend">{RES.map((r) => <span key={r}><Ore r={r} />{r}</span>)}</p><ul className="cards">{(Object.keys(UNITS) as UnitType[]).map((t) => { const d = UNITS[t]; return <li key={t}><img src={portrait(t, 0)} alt="" /><div><h3>{cap(d.label)} <Cost cost={d.cost} /></h3><p>{d.blurb}</p><p className="fine">{d.hp} health{d.atk ? `, ${d.atk} damage` : ""}{d.range > 2 ? `, range ${d.range}` : ""}{d.armor ? `, ${d.armor} armor` : ""}, speed {d.speed}. {d.needs ? `Needs a ${BUILDINGS[d.needs].label}. ` : ""}From the {d.from.map((b) => BUILDINGS[b].label).join(" or ")}.</p></div></li>; })}</ul></section>
      <section><h2>Buildings</h2><ul className="cards">{(Object.keys(BUILDINGS) as BuildingType[]).map((t) => { const d = BUILDINGS[t]; return <li key={t}><img src={portrait(t, 0)} alt="" /><div><h3>{cap(d.label)} <Cost cost={d.cost} /></h3><p>{d.blurb}</p></div></li>; })}</ul></section>
      <section><h2>The forge</h2><ul className="cards plain-cards">{(Object.keys(TECHS) as Tech[]).map((t) => <li key={t}><h3>{cap(TECHS[t].label)} <Cost cost={TECHS[t].cost} /></h3><p>{TECHS[t].blurb}</p></li>)}</ul></section>
      <section><h2>Ground</h2><dl>{GROUND.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      <section><h2>Your advice</h2><p>Whoever seats a model can write to it while it plays. The model reads the advice before its next decision, answers, and then decides for itself. Everyone watching sees what was said.</p></section>
      <section><h2>Foresight or luck</h2><p>Verdicts come from the record, not from asking a model. An order given well before the event, whose stated prediction came true, is foresight. A good result nobody ordered is luck. Riding into a trap your own scouts had found is a flawed call. You can disagree: open the moment and ask.</p></section>
    </main>
  );
}
