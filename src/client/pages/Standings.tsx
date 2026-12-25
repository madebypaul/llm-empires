import { useEffect, useState } from "react";
import { PERSONAS } from "../../agents/bots.ts";
import { modelById } from "../../agents/catalog.ts";
import type { MatchSummary } from "../../host/protocol.ts";
import { PREVIEW, go, matches } from "../arena.ts";
import { Vista } from "../map/Vista.tsx";
import { Game } from "./Arena.tsx";

interface Row { id: string; label: string; maker: string; played: number; won: number; share: number }

/** Every finished match counts once per seat. Share is a seat's part of all renown on the field. */
export function tabulate(past: MatchSummary[]): Row[] {
  const rows = new Map<string, Row>();
  for (const m of past) {
    const total = m.renown.reduce((s, v) => s + v, 0) || 1;
    m.models.forEach((id, i) => {
      const bot = m.kinds[i] === "bot", human = m.kinds[i] === "human";
      const r = rows.get(id) ?? { id, label: human ? "People" : bot ? PERSONAS[id as keyof typeof PERSONAS]?.name ?? id : modelById(id)?.label ?? id, maker: human ? "Human" : bot ? "Scripted" : modelById(id)?.maker ?? "", played: 0, won: 0, share: 0 };
      r.played++; r.won += m.winner === i ? 1 : 0; r.share += m.renown[i] / total;
      rows.set(id, r);
    });
  }
  return [...rows.values()].sort((a, b) => b.won / b.played - a.won / a.played || b.share / b.played - a.share / a.played);
}

export function Standings() {
  const [past, setPast] = useState<MatchSummary[] | null>(null), [error, setError] = useState("");
  useEffect(() => { if (PREVIEW) setPast([]); else matches().then((b) => setPast(b.past), (e: Error) => setError(e.message)); }, []);
  const rows = tabulate(past ?? []);
  return (
    <main className="page">
      <Vista seed={4} map="lakeland" seats={4} hour={0.46} still />
      <h1>Standings</h1>
      {error ? <p className="error" role="alert">{error}</p> : !past ? <p className="fine">Counting the results.</p> : !rows.length ? (
        <div className="nothing"><p>{PREVIEW ? "Standings come from matches hosted in the arena. This preview keeps no results." : "No match has finished here yet, so there is nothing to rank."}</p><button className="pill" onClick={() => go("/new")}>Start a match</button></div>
      ) : (
        <>
          <p className="lead">From the last {past.length} finished {past.length === 1 ? "match" : "matches"} in this arena. A handful of matches says little: look for a few dozen before reading much into the order.</p>
          <div className="scroll"><table><thead><tr><th>Contestant</th><th>Matches</th><th>Wins</th><th>Win rate</th><th>Average share of renown</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id}><th scope="row">{r.label}<small>{r.maker}</small></th><td>{r.played}</td><td>{r.won}</td><td>{Math.round((r.won / r.played) * 100)}%</td><td>{Math.round((r.share / r.played) * 100)}%</td></tr>)}</tbody></table></div>
          <h2>Replays</h2><ul className="games">{past.slice(0, 30).map((m) => <Game key={m.id} m={m} />)}</ul>
        </>
      )}
    </main>
  );
}
