import { modelById } from "../../agents/catalog.ts";
import { describeCondition, goods } from "../../engine/chronicle.ts";
import { TPS, UNITS } from "../../engine/rules.ts";
import type { DecisionRecord } from "../../engine/types.ts";
import type { MatchStore } from "../store.ts";
import { Name, Shield, hms, tint } from "../ui.tsx";

/** What the right-hand panel is showing. */
export type Open = { event: number; decision: number; player: number } | null;

export const at = (tick: number) => hms(tick / TPS);
export const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
export const stop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
export const maker = (store: MatchStore, p: number) => {
  const s = store.config!.seats[p], guest = store.world.players[p].guest;
  if (guest) return guest;
  return s.kind === "bot" ? "House bot" : s.kind === "human" ? (p === store.seat ? "You" : "Human") : modelById(s.model)?.maker ?? "";
};

/** A decision's orders in plain words. */
export function orders(d: DecisionRecord): string[] {
  // Selectors read "idle:villager:3", "villager:3", "army" or a squad's name.
  const one = (sel: string) => {
    const bits = String(sel).split(":"), idle = bits[0] === "idle" && bits.length > 1;
    if (idle) bits.shift();
    const t = UNITS[bits[0] as keyof typeof UNITS], n = Number(bits[1]);
    return `${n ? `${n} ` : idle ? "the " : ""}${idle ? "idle " : ""}${bits[0] === "army" ? "the army" : t ? (n === 1 ? t.label : t.plural) : bits[0]}`.toLowerCase();
  };
  const units = (u?: string[]) => (u?.length ? u.map(one).join(", ") : "someone");
  const wet = (c: { swim?: boolean }) => (c.swim ? ", swimming whatever lies between" : "");
  return d.commands.map((c) => {
    switch (c.do) {
      case "gather": return `Send ${units(c.units)} to gather ${c.resource}`;
      case "build": return `Build a ${c.building} at ${c.x},${c.y}`;
      case "road": return `Pave a road from ${c.x},${c.y} to ${c.x2},${c.y2}`;
      case "repair": return "Repair or finish a building";
      case "train": return `Train ${c.count ?? 1} ${(c.count ?? 1) === 1 ? UNITS[c.unit]?.label ?? c.unit : UNITS[c.unit]?.plural ?? c.unit}`;
      case "research": return `Forge ${c.tech}`;
      case "move": return `Move ${units(c.units)} to ${c.x},${c.y}${wet(c)}`;
      case "attack": return `Attack toward ${c.x},${c.y} with ${units(c.units)}${wet(c)}`;
      case "guard": return `Guard ${c.x},${c.y} with ${units(c.units)}`;
      case "ambush": return `Hide ${units(c.units)} at ${c.x},${c.y}`;
      case "retreat": return `Pull back ${units(c.units)}${wet(c)}`;
      case "chains": return `Lay chains at ${c.x},${c.y}`;
      case "ferry": return `Ferry ${units(c.units)} to ${c.x},${c.y}`;
      case "squad": return `Name ${units(c.units)} “${c.name}”`;
      case "say": return `Tell ${c.to || "everyone"} “${c.text}”`;
      case "offer": return c.kind === "trade" ? `Offer ${c.to} ${goods(c.give) || "nothing"} for ${goods(c.want) || "nothing"}` : `Offer ${c.to} ${c.kind === "peace" ? "peace" : "an alliance"}`;
      case "answer": return c.accept ? "Accept an offer" : "Turn down an offer";
      case "break": return `Break the pact with ${c.with}`;
      case "tribute": return `Send ${c.to} ${goods(c)}`;
      case "exchange": return `Exchange ${c.amount} ${c.give} for ${c.want}`;
      case "path": return `Follow the path of ${c.name}`;
      case "steal": return `Steal from ${c.to} with ${units(c.units)}${wet(c)}`;
      case "spy": return `Spy on ${c.to}`;
      case "sabotage": return `Set a fire at ${c.x},${c.y}`;
      case "plan": return `Standing order “${c.name}”: act ${describeCondition(c.when)}`;
      case "cancel_plan": return `Drop the standing order “${c.name}”`;
      case "counsel": return `Advice from its commander: “${c.text}”`;
      case "reply": return `Answer its commander: “${c.text}”`;
      case "enter": return `${c.name}${c.ai ? `, played by ${c.ai},` : ""} takes the throne`;
    }
  });
}

export function Decision({ d, names, onSeek }: { d: DecisionRecord; names: string[]; onSeek: (t: number) => void }) {
  return (
    <div className="decision" style={tint(d.player)}>
      <p className="who"><Shield p={d.player} size={16} /><Name p={d.player} names={names} /> <span>decided at <button className="link" onClick={() => onSeek(d.tick)}>{at(d.tick)}</button>{d.latencyMs > 900 ? `, after thinking for ${Math.round(d.latencyMs / 1000)} seconds` : ""}</span></p>
      {d.error ? <p>{d.error}</p> : d.intent || d.thoughts ? <blockquote>{stop(cap(d.intent))}{d.thoughts ? <span> {stop(cap(d.thoughts))}</span> : null}</blockquote> : <p className="plain">{orders(d).slice(0, 3).join(". ")}.</p>}
      {d.plan && <p className="expect"><b>Next:</b> {d.plan}</p>}
      {d.expect && <p className="expect"><b>Predicted:</b> {stop(cap(d.expect))}</p>}
    </div>
  );
}
