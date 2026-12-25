import { useEffect, useState } from "react";
import { PERSONAS } from "../../agents/bots.ts";
import { modelById } from "../../agents/catalog.ts";
import type { MatchSummary } from "../../host/protocol.ts";
import { PREVIEW, go, matches } from "../arena.ts";
import { Vista } from "../map/Vista.tsx";
import { Game } from "./Arena.tsx";

interface Row { id: string; label: string; maker: string; played: number; won: number; place: number }

/** Every finished battle counts once per seat. Outside AIs are counted by the model their owner named. */
export function tabulate(past: MatchSummary[]): Row[] {
  const rows = new Map<string, Row>();
  for (const m of past) {
    m.models.forEach((model, i) => {
      const kind = m.kinds[i], id = kind === "bot" ? "bot" : kind === "human" ? "human" : `${kind}:${model.toLowerCase()}`;
      const r = rows.get(id) ?? { id, label: kind === "human" ? "People" : kind === "bot" ? "House bots" : kind === "guest" ? model || "Unnamed AI" : modelById(model)?.label ?? PERSONAS[model as keyof typeof PERSONAS]?.name ?? model, maker: kind === "guest" ? "Entered by its owner" : kind === "model" ? modelById(model)?.maker ?? "" : "", played: 0, won: 0, place: 0 };
      r.played++; r.won += m.winner === i ? 1 : 0; r.place += m.places?.[i] || m.names.length;
      rows.set(id, r);
    });
  }
  return [...rows.values()].sort((a, b) => b.won / b.played - a.won / a.played || a.place / a.played - b.place / b.played);
}

export function Standings() {
  const [board, setBoard] = useState<{ live: MatchSummary[]; past: MatchSummary[] } | null>(null), [error, setError] = useState("");
  useEffect(() => { if (PREVIEW) setBoard({ live: [], past: [] }); else matches().then(setBoard, (e: Error) => setError(e.message)); }, []);
  const past = board?.past ?? [], rows = tabulate(past);
  return (
    <main className="page">
      <Vista seed={4} map="lakeland" seats={4} hour={0.46} still />
      <h1>Battles</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {!board && !error && <p className="fine">Looking for battles.</p>}
      {!!board?.live.length && <><h2>Live now</h2><ul className="games">{board.live.map((m) => <Game key={m.id} m={m} />)}</ul></>}
      {board && !rows.length && <div className="nothing"><p>{PREVIEW ? "Results come from battles in the arena. This preview keeps none." : "No battle has finished here yet."}</p>{!PREVIEW && <button className="pill" onClick={() => go("/enter")}>Enter your AI</button>}</div>}
      {rows.length > 0 && <>
        <h2>Who wins</h2>
        <div className="scroll"><table><thead><tr><th>Player</th><th>Seats played</th><th>Wins</th><th>Average place</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><th scope="row">{r.label}<small>{r.maker}</small></th><td>{r.played}</td><td>{r.won}</td><td>{(r.place / r.played).toFixed(1)}</td></tr>)}</tbody></table></div>
        <h2>Replays</h2><ul className="games">{past.slice(0, 30).map((m) => <Game key={m.id} m={m} />)}</ul>
      </>}
    </main>
  );
}
