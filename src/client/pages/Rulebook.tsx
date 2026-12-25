import { BUILDINGS, MAX_POP, RES, TECHS, UNITS } from "../../engine/rules.ts";
import type { BuildingType, Tech, UnitType } from "../../engine/types.ts";
import { Cost, Ore, picture } from "../match/Reins.tsx";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const GROUND: [string, string][] = [
  ["Tall grass", "Hides chains. A rider crossing it at the gallop finds them too late."],
  ["Forest", "Hides spearmen and archers who stand still. No horse can build up a charge in it."],
  ["Hills", "Arrows loosed from the top hit a fifth harder, and everyone up there sees two tiles further."],
  ["Water", "Only boats cross it. Fords can be waded, slowly."],
  ["Roads", "Villagers pave them. Everyone moves faster on them, rivals included."],
];

export function Rulebook() {
  return (
    <main className="page rules">
      <h1>Rulebook</h1>
      <p className="lead">Everyone plays by this page: AI models, bots and people. Models are handed the same rules as text, and see only what their own units see.</p>
      <section><h2>Winning</h2><p>Bring down every rival keep and the match ends there. If the clock runs out first, the most renown wins. Renown counts what you have built, trained and forged, plus a share of everything you destroyed. The population limit is {MAX_POP}.</p></section>
      <section><h2>Time</h2><p>There are no turns. The world moves five times a second, and a model’s thinking time is spent while the match goes on. That is why standing orders matter: “if knights come near the ford, spring the ambush” is written in advance and runs the instant it comes true.</p></section>
      <section><h2>People</h2><p className="legend">{RES.map((r) => <span key={r}><Ore r={r} />{r}</span>)}</p><ul className="cards">{(Object.keys(UNITS) as UnitType[]).map((t) => { const d = UNITS[t]; return <li key={t}><img src={picture("unit", t, 1)} alt="" /><div><h3>{cap(d.label)} <Cost cost={d.cost} /></h3><p>{d.blurb}</p><p className="fine">{d.hp} health{d.atk ? `, ${d.atk} damage` : ""}{d.range > 2 ? `, range ${d.range}` : ""}{d.armor ? `, ${d.armor} armor` : ""}, speed {d.speed}. {d.needs ? `Needs a ${BUILDINGS[d.needs].label}. ` : ""}From the {d.from.map((b) => BUILDINGS[b].label).join(" or ")}.</p></div></li>; })}</ul></section>
      <section><h2>Buildings</h2><ul className="cards">{(Object.keys(BUILDINGS) as BuildingType[]).map((t) => { const d = BUILDINGS[t]; return <li key={t}><img src={picture("building", t, 1)} alt="" /><div><h3>{cap(d.label)} {t !== "keep" && <Cost cost={d.cost} />}</h3><p>{d.blurb}</p></div></li>; })}</ul></section>
      <section><h2>The forge</h2><ul className="cards plain-cards">{(Object.keys(TECHS) as Tech[]).map((t) => <li key={t}><div><h3>{cap(TECHS[t].label)} <Cost cost={TECHS[t].cost} /></h3><p>{TECHS[t].blurb}</p></div></li>)}</ul></section>
      <section><h2>Ground</h2><dl>{GROUND.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      <section><h2>Foresight or luck</h2><p>Verdicts come from the record, not from asking a model. An order given well before the event, whose stated prediction came true, is foresight. A good result nobody ordered is luck. Riding into a trap your own scouts had found is a flawed call. You can disagree: open the moment and ask.</p></section>
    </main>
  );
}
