import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { chainOf, judge, VERDICTS } from "../../engine/causes.ts";
import { TPS } from "../../engine/rules.ts";
import type { DecisionRecord, GameEvent } from "../../engine/types.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Name, Shield, Tell, tint, useMatch } from "../ui.tsx";
import { Empire } from "./Empire.tsx";
import { Decision, at, type Open } from "./words.tsx";

const QUIET = new Set(["muster", "road", "plan_set", "dawn", "settlers"]);

export function Chronicle({ store, names, open, all, setAll, only = -1 }: { store: MatchStore; names: string[]; open: (o: Open) => void; all: boolean; setAll: (v: boolean) => void; only?: number }) {
  useMatch(store);
  const w = store.world;
  const list = useMemo(() => {
    const known = w.events.filter((e) => store.mayKnow(e) && (only < 0 || e.owner === only || e.other === only || e.type === "blight")), big = known.filter((e) => e.weight >= 2 && !QUIET.has(e.type));
    // A young match has few turning points, so the small steps fill in until it does.
    return (all || big.length < 6 ? known : big).slice(-160).reverse();
  }, [w.events, w.events.length, all, only, store.playingSeat]);
  return (
    <section className="chronicle" aria-label="Story">
      {only >= 0 && <p className="fine">Only what touches {names[only]}. Press it again in the list to hear about everyone.</p>}
      <ol>
        {list.map((e) => (
          <li key={e.id} className={`w${e.weight}`}>
            <button onClick={() => open({ event: e.id, decision: e.decs[0] ?? 0, player: e.owner })}><time>{at(e.tick)}</time><span><Tell e={e} names={names} store={store} /></span></button>
          </li>
        ))}
        {!list.length && <li className="empty">Nothing worth telling yet. Everyone is cutting wood for a first roof.</li>}
      </ol>
      <p className="more"><button className="quiet" onClick={() => setAll(!all)}>{all ? "Only the turning points" : "Show every small step"}</button></p>
    </section>
  );
}

export function Moment({ store, names, open, setOpen, eyes, setEyes }: { store: MatchStore; names: string[]; open: NonNullable<Open>; setOpen: (o: Open) => void; eyes: number; setEyes: (p: number) => void }) {
  const events = store.head.w.events;
  const e = events[open.event - 1] as GameEvent | undefined;
  const [player, setPlayer] = useState(open.player >= 0 ? open.player : 0);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { setPlayer(open.player >= 0 ? open.player : 0); top.current?.scrollTo(0, 0); }, [open]);
  const chain = useMemo(() => (e ? chainOf(events, e.id) : []), [e]);
  const verdicts = useMemo(() => (e ? judge(e, events, store.byId) : []), [e]);
  const own = e ? e.decs.map((i) => store.byId.get(i)).filter((d): d is DecisionRecord => !!d && d.player === player).sort((a, b) => b.tick - a.tick)[0] : undefined;
  const d = open.player === player ? store.byId.get(open.decision) ?? own : own ?? store.log.findLast((r) => r.player === player && r.tick <= (e?.tick ?? 1e9) && !!r.intent);
  const seek = (t: number) => { store.seek(t); };

  const steps: ({ k: "e"; e: GameEvent } | { k: "d"; d: DecisionRecord })[] = [];
  const told = new Set<number>();
  for (const x of chain) {
    for (const i of x.decs) { const r = store.byId.get(i); if (r && !told.has(i) && (r.intent || r.commands.length)) { told.add(i); steps.push({ k: "d", d: r }); } }
    steps.push({ k: "e", e: x });
  }
  steps.sort((a, b) => (a.k === "e" ? a.e.tick : a.d.tick) - (b.k === "e" ? b.e.tick : b.d.tick) || (a.k === "d" ? -1 : 1));
  const involved = e ? [...new Set([e.owner, e.other, ...((e.data.sides as number[]) ?? []), ...e.decs.map((i) => store.byId.get(i)?.player ?? -1)])].filter((p) => p >= 0) : [player];

  return (
    <section className="moment" aria-label="Moment" ref={top}>
      <header><button className="quiet" onClick={() => setOpen(null)}><Icon name="back" />Back</button>
        {e && <button className="quiet" onClick={() => seek(Math.max(0, e.tick - 6 * TPS))}><Icon name="play" size={14} />Watch it happen</button>}</header>
      {e && <h2><time>{at(e.tick)}</time><Tell e={e} names={names} store={store} /></h2>}

      {verdicts.length > 0 && !store.playingSeat && <div className="verdicts"><h3>Foresight or luck?</h3>
        {verdicts.map((v, i) => <p key={i} className={`verdict ${v.verdict}`} style={tint(v.player)}><Shield p={v.player} size={18} /><span><b>{VERDICTS[v.verdict]}.</b> {v.text}</span></p>)}
        <p className="fine">Judged from the record: when each order was given and what its player could see.</p></div>}

      {e && steps.length > 1 && !store.playingSeat && <div className="chain"><h3>How it came to this</h3><ol>
        {steps.map((s) => s.k === "d"
          ? <li key={`d${s.d.id}`} className="is-d" style={tint(s.d.player)}><Decision d={s.d} names={names} onSeek={seek} /></li>
          : <li key={`e${s.e.id}`} className={s.e.id === e.id ? "is-e last" : "is-e"} style={tint(s.e.owner)}><button onClick={() => (s.e.id === e.id ? seek(s.e.tick) : setOpen({ event: s.e.id, decision: s.e.decs[0] ?? 0, player: s.e.owner }))}><time>{at(s.e.tick)}</time><Tell e={s.e} names={names} store={store} /></button></li>)}
      </ol></div>}

      {!e && <Empire store={store} names={names} player={player} d={d} setOpen={setOpen} seek={seek} eyes={eyes} setEyes={setEyes} />}
      {store.playingSeat ? <p className="fine">You can question the other side once the match is over.</p> : <Ask key={`${open.event}/${player}/${d?.id ?? 0}`} store={store} names={names} player={player} event={e?.id ?? 0} d={d} others={involved.filter((p) => p !== player)} pick={setPlayer} />}
      {d && !store.playingSeat && <Saw store={store} d={d} names={names} />}
    </section>
  );
}

function Saw({ store, d, names }: { store: MatchStore; d: DecisionRecord; names: string[] }) {
  useMatch(store);
  const [open, setOpen] = useState(false), [text, setText] = useState("");
  // That part of the match may still be on its way, so ask again with every update until it is here.
  useEffect(() => { if (open && !text) { const t = store.report(d); if (t) setText(t); } });
  return (
    <details className="saw" onToggle={(ev) => setOpen((ev.target as HTMLDetailsElement).open)}>
      <summary>What {names[d.player]} could see at {at(d.seen)}</summary>
      {text ? <pre>{text}</pre> : <p className="fine">Fetching that part of the match.</p>}
    </details>
  );
}

interface Line { role: "user" | "assistant"; content: string; by?: string }

function Ask({ store, names, player, event, d, others, pick }: { store: MatchStore; names: string[]; player: number; event: number; d?: DecisionRecord; others: number[]; pick: (p: number) => void }) {
  const seat = store.config!.seats[player];
  const [lines, setLines] = useState<Line[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const it = seat.kind === "model" && !store.world.players[player].guest;
  const ideas = it ? ["Why this, and why then?", "What did you expect to happen?", "Was that skill or luck?"] : ["Why this, and why then?", "What did it expect?", "Was that skill or luck?"];

  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    const history = lines.map(({ role, content }) => ({ role, content }));
    setLines([...lines, { role: "user", content: question }, { role: "assistant", content: "" }]);
    setQ(""); setBusy(true); setError("");
    try {
      const by = await store.feed.ask({ player, decision: d?.id ?? 0, event, question, history }, (t) => setLines((l) => l.map((x, i) => (i === l.length - 1 ? { ...x, content: x.content + t } : x))));
      setLines((l) => l.map((x, i) => (i === l.length - 1 ? { ...x, by } : x)));
    } catch (err) {
      setLines((l) => l.slice(0, -1));
      setError(err instanceof Error ? err.message : "The question did not get through.");
    } finally { setBusy(false); }
  };
  const submit = (ev: FormEvent) => { ev.preventDefault(); void ask(q); };

  return (
    <div className="ask" style={tint(player)}>
      <h3>{it ? <>Ask <Name p={player} names={names} /></> : <>Ask about <Name p={player} names={names} /></>}
        {others.length > 0 && <span className="switch">{others.map((p) => <button key={p} className="quiet" onClick={() => pick(p)}><Shield p={p} size={16} />Ask {names[p]}</button>)}</span>}</h3>
      {lines.map((l, i) => l.role === "user" ? <p key={i} className="q">{l.content}</p> : <div key={i} className="a"><p>{l.content || <span className="dots">Thinking it over<i /></span>}</p>
        {l.by && l.by !== "player" && <small>{l.by === "analyst" ? "Answered by the match analyst from the record." : seat.kind === "bot" && !store.world.players[player].guest ? "Quoted from the record. A house bot cannot be questioned." : "Quoted from the record. No model is connected to answer."}</small>}</div>)}
      {error && <p className="error" role="alert">{error}</p>}
      {!lines.length && <div className="ideas">{ideas.map((x) => <button key={x} onClick={() => void ask(x)}>{x}</button>)}</div>}
      <form onSubmit={submit}><input value={q} onChange={(ev) => setQ(ev.target.value)} maxLength={600} placeholder={it ? "Question its call" : "Ask the match analyst"} aria-label="Your question" /><button aria-label="Ask" disabled={busy || !q.trim()}><Icon name="send" /></button></form>
    </div>
  );
}
