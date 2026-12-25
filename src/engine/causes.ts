import { TPS } from "./rules.ts";
import type { DecisionRecord, GameEvent } from "./types.ts";

/** Walk back through what led to an event, oldest first, the event itself last. */
export function chainOf(events: GameEvent[], id: number, max = 9): GameEvent[] {
  const seen = new Set<number>();
  let edge = [id];
  while (edge.length && seen.size < max) {
    const next: number[] = [];
    for (const e of edge) {
      if (seen.has(e) || !events[e - 1] || seen.size >= max) continue;
      seen.add(e);
      next.push(...events[e - 1].causes);
    }
    edge = next;
  }
  return [...seen].map((i) => events[i - 1]).sort((a, b) => a.tick - b.tick || a.id - b.id);
}

/** What followed from a decision: events it ordered, then events those caused. */
export function aftermath(events: GameEvent[], decision: number, max = 12): GameEvent[] {
  const hit = new Set<number>();
  const out: GameEvent[] = [];
  for (const e of events) {
    if (out.length >= max) break;
    if (e.type === "spotted" ? false : e.decs.includes(decision) || e.causes.some((c) => hit.has(c))) { hit.add(e.id); out.push(e); }
  }
  return out;
}

export type Verdict = "foresight" | "reaction" | "unplanned" | "misread" | "blind" | "betrayal" | "gamble";

export const VERDICTS: Record<Verdict, string> = {
  foresight: "Foresight",
  reaction: "Quick reaction",
  unplanned: "Luck",
  misread: "Flawed call",
  blind: "Caught blind",
  betrayal: "Betrayal",
  gamble: "Gamble",
};

export interface Credit { player: number; verdict: Verdict; text: string; decision: number }

const secs = (t: number) => Math.max(0, Math.round(t / TPS));
const quote = (s: string) => (s ? ` It predicted: “${s.replace(/[.\s]+$/, "")}.”` : "");

/**
 * Judge a moment from the record alone: when was the order given, had the player seen the enemy
 * yet, and does what happened match what it said it was doing? No model is asked.
 */
export function judge(e: GameEvent, events: GameEvent[], log: Map<number, DecisionRecord>): Credit[] {
  const own = (p: number) => e.decs.map((d) => log.get(d)).filter((d): d is DecisionRecord => !!d && d.player === p).sort((a, b) => b.tick - a.tick);
  const out: Credit[] = [];
  const add = (player: number, verdict: Verdict, text: string, decision = own(player)[0]?.id ?? 0) => { if (player >= 0) out.push({ player, verdict, text, decision }); };
  const lead = (d?: DecisionRecord) => (d ? secs(e.tick - d.tick) : 0);
  const causes = e.causes.map((c) => events[c - 1]).filter(Boolean);
  const mine = own(e.owner)[0], theirs = own(e.other)[0];

  switch (e.type) {
    case "chains_sprung":
      add(e.owner, "foresight", `Laid the chains ${e.data.lead} seconds before anyone rode over them.${quote(mine?.expect ?? "")}`);
      if (e.data.warned) add(e.other, "misread", "Its scouts had already found these chains. It sent troops over them anyway.");
      else add(e.other, "blind", "Never saw them. Only a scout passing within 4 tiles would have.");
      break;
    case "ambush_sprung":
      add(e.owner, "foresight", `Hid them ${lead(mine)} seconds earlier and held fire until the enemy was close.${quote(mine?.expect ?? "")}`);
      add(e.other, "blind", "Walked past trees it had not scouted.");
      break;
    case "plan_fired":
      add(e.owner, "foresight", `Wrote this order ${e.data.lead} seconds in advance. It ran the instant the condition was met, with no thinking time.`);
      break;
    case "glance": {
      const forged = causes.find((c) => c.type === "research");
      if (forged) add(e.owner, "foresight", `The armor was finished ${secs(e.tick - forged.tick)} seconds before these arrows flew.`, forged.decs[0] ?? 0);
      else add(e.owner, "unplanned", "Its troops wear some armor by default. Nothing was forged for this.", 0);
      break;
    }
    case "meanwhile": {
      const fight = events[(causes.find((c) => c.type === "battle_end")?.causes[0] ?? 0) - 1];
      const during = own(e.owner).filter((d) => fight && d.tick >= fight.tick);
      if (during.length) add(e.owner, "reaction", `Ordered ${during.length === 1 ? "some of this" : "most of this"} while the others were fighting.`, during[0].id);
      else add(e.owner, "unplanned", "All of this was already under way before the fight began.");
      break;
    }
    case "battle_end": {
      for (const side of e.data.sides as number[]) {
        const ds = own(side).filter((d) => d.tick <= e.tick);
        const trap = causes.find((c) => c.owner === side && (c.type === "ambush_sprung" || c.type === "chains_sprung"));
        const march = ds.find((d) => d.commands.some((c) => c.do === "attack" || c.do === "ferry"));
        const won = e.owner === side, lost = e.owner >= 0 && !won;
        const swam = causes.find((c) => c.owner === side && c.type === "crossing");
        if (swam && (won || lost)) add(side, "gamble", won ? "Swam to get here, and it paid." : "Swam to get here, arrived weakened, and lost.", swam.decs[0] ?? 0);
        if (won && trap) add(side, "foresight", "The trap did the work. It was set before the enemy came.", trap.decs[0] ?? 0);
        else if (won && march) add(side, march.tick < e.data.start - 3 * TPS ? "foresight" : "reaction", march.tick < e.data.start - 3 * TPS ? `Chose this fight ${secs(e.data.start - march.tick)} seconds before contact.${quote(march.expect)}` : "Answered an attack with an attack.", march.id);
        else if (won) add(side, "unplanned", "Its soldiers were standing guard and fought without being told to.");
        else if (lost && march) add(side, "misread", `Ordered the attack that led here.${quote(march.expect)}`, march.id);
        else if (lost) add(side, "blind", "Was hit where it stood, with no order covering this.");
      }
      break;
    }
    case "pact_broken": {
      const plan = theirs?.commands.length ? theirs : undefined;
      if (e.data.grounds) add(e.owner, "reaction", "It had been wronged while the pact stood, so the word was already broken.");
      else add(e.owner, "betrayal", `Walked out ${Math.max(1, Math.round(e.data.early / 60))} minutes early${e.data.close ? ` with ${e.data.close} soldiers already at the border` : ""}.${quote(mine?.expect ?? "")}`);
      if (!e.data.grounds) add(e.other, e.data.guard >= 6 ? "foresight" : "blind", e.data.guard >= 6 ? `Never took the promise at its word: ${e.data.guard} soldiers were standing at home.` : `Trusted the pact. ${e.data.guard || "No"} soldiers were at home.`, plan?.id ?? 0);
      break;
    }
    case "theft":
      if (e.data.home) break;
      add(e.owner, "foresight", `Sent them ${lead(mine)} seconds earlier${causes.some((c) => c.type === "spied") ? ", knowing from a spy what was in the stores" : ""}.${quote(mine?.expect ?? "")}`);
      add(e.other, "blind", e.data.seen ? "Somebody saw them, but no soldier stood close enough to stop it." : "Nobody was near enough to notice. Soldiers see a thief within 3 tiles, scouts and towers within 5, and less at night.");
      if (e.data.pact) add(e.owner, "betrayal", "Did it while a pact stood, and was seen.");
      break;
    case "caught":
      add(e.owner, "unplanned", "Its people were close enough to notice, and struck.");
      add(e.other, "misread", `Sent a thief where somebody was watching.${quote(theirs?.expect ?? "")}`);
      break;
    case "crossing":
      add(e.owner, "gamble", `Chose the water over the long way round ${lead(mine)} seconds earlier.${quote(mine?.expect ?? "")}`);
      break;
    case "drowned": {
      const lost = Object.values(e.data.count as Record<string, number>).reduce((a, b) => a + b, 0);
      const paid = events.filter((x) => x.id > e.id && x.owner === e.owner && x.tick - e.tick < 420 * TPS && x.causes.some((c) => e.causes.includes(c)) && ["razed", "looted", "theft", "battle_end", "raid"].includes(x.type));
      add(e.owner, paid.length ? "gamble" : "misread", `Lost ${lost} of ${e.data.of} to the water. ${paid.length ? "What the rest did on the far bank may have been worth it." : "Nothing gained on the far bank yet."}`);
      break;
    }
    case "hunger": add(e.owner, "misread", "Let the stores run dry. Every person eats, and soldiers eat more."); break;
    case "razed": case "raid": case "looted": case "sabotage": case "spied": case "charge": case "landed": case "fallen":
      if (mine) add(e.owner, lead(mine) >= 8 ? "foresight" : "reaction", `Gave the order ${lead(mine)} seconds earlier.${quote(mine.expect)}`);
      break;
    case "research": case "built": case "founded": case "launched": case "ambush_set": case "chains_laid": {
      const seen = causes.filter((c) => c.type === "spotted").sort((a, b) => b.tick - a.tick)[0];
      if (mine && seen && mine.tick >= seen.tick) add(e.owner, "reaction", `Gave the order ${secs(mine.tick - seen.tick)} seconds after spotting the enemy.`);
      else if (mine) add(e.owner, "foresight", `Ordered ${lead(mine)} seconds earlier, before any threat was in sight.${quote(mine.expect)}`);
      break;
    }
    case "battle":
      if (e.data.betrayal) add(e.data.by, "betrayal", "Struck soon after walking out of a pact.");
      for (const d of [mine, theirs]) {
        const attack = d?.commands.some((c) => c.do === "attack" || c.do === "ferry");
        if (d && attack) add(d.player, d.tick < e.tick - 3 * TPS ? "foresight" : "reaction", `Ordered this attack ${lead(d)} seconds earlier.${quote(d.expect)}`, d.id);
      }
      break;
    default:
  }
  return out;
}
