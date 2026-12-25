import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { PERSONAS } from "../../agents/bots.ts";
import { modelById } from "../../agents/catalog.ts";
import { aftermath, chainOf, judge, VERDICTS } from "../../engine/causes.ts";
import { clock, describeCondition, force } from "../../engine/chronicle.ts";
import { TPS, UNITS, isMilitary } from "../../engine/rules.ts";
import type { DecisionRecord, GameEvent } from "../../engine/types.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Name, Shield, Tell, tint, useMatch } from "../ui.tsx";

/** What the right-hand panel is showing. */
export type Open = { event: number; decision: number; player: number } | null;

export const at = (tick: number) => clock(tick / TPS);
const maker = (store: MatchStore, p: number) => {
  const s = store.config!.seats[p];
  return s.kind === "bot" ? "Scripted" : s.kind === "human" ? (p === store.seat ? "You" : "Human") : modelById(s.model)?.maker ?? "";
};
const lower = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const stop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

export function Contestants({ store, names, eyes, setEyes, open }: { store: MatchStore; names: string[]; eyes: number; setEyes: (p: number) => void; open: (o: Open) => void }) {
  useMatch(store);
  const w = store.world, sim = store.view;
  const renown = w.players.map((p) => sim.renown(p.id)), top = Math.max(...renown, 1);
  const order = w.players.map((p) => p.id).sort((a, b) => renown[b] - renown[a]);
  return (
    <section className="contestants" aria-label="Contestants">
      {order.map((p) => {
        const pl = w.players[p];
        const latest = store.log.findLast((d) => d.player === p && d.tick <= w.tick && (d.intent || d.error));
        const army = w.units.filter((u) => u.owner === p && isMilitary(u.type)).length, folk = w.units.filter((u) => u.owner === p && (u.type === "villager" || u.type === "fisher")).length;
        const secret = store.playingSeat && p !== store.seat;
        const thinking = store.live && store.thinking.includes(p) && !store.over;
        return (
          <article key={p} className={`seat${pl.alive ? "" : " out"}`} style={tint(p)}>
            <button className="seat-main" disabled={secret} onClick={() => open({ event: 0, decision: latest?.id ?? 0, player: p })}>
              <Shield p={p} size={30} />
              <span className="seat-id"><b>{names[p]}</b><small>{maker(store, p)}{thinking ? <em className="thinking"> thinking<i /></em> : null}</small></span>
              <span className="renown"><b>{renown[p].toLocaleString("en-US")}</b><small>renown</small></span>
            </button>
            <div className="meter"><i style={{ width: `${(renown[p] / top) * 100}%` }} /></div>
            {secret && pl.alive ? <p className="intent fine">Its plans stay hidden until the match ends.</p> : pl.alive ? (
              <>
                <p className="intent">{latest?.error ? latest.error : latest?.intent ? stop(lower(latest.intent)) : p === store.seat ? "Under your command." : "No orders yet."}</p>
                <div className="tally"><span><b>{army}</b> soldiers</span><span><b>{folk}</b> workers</span><span><b>{pl.kills}</b> kills</span>
                  {!store.playingSeat && <button className={`eye${eyes === p ? " on" : ""}`} aria-pressed={eyes === p} onClick={() => setEyes(eyes === p ? -1 : p)} title={`See only what ${names[p]} sees`}><Icon name="eye" size={16} /><span className="sr">See only what {names[p]} sees</span></button>}
                </div>
              </>
            ) : <p className="intent">Out of the match.</p>}
          </article>
        );
      })}
    </section>
  );
}

const QUIET = new Set(["muster", "road", "plan_set"]);

export function Chronicle({ store, names, open, current }: { store: MatchStore; names: string[]; open: (o: Open) => void; current: number }) {
  useMatch(store);
  const [all, setAll] = useState(false);
  const w = store.world;
  const list = useMemo(() => {
    const known = w.events.filter((e) => store.mayKnow(e)), big = known.filter((e) => e.weight >= 2 && !QUIET.has(e.type));
    // A young match has few turning points, so the small steps fill in until it does.
    return (all || big.length < 6 ? known : big).slice(-140).reverse();
  }, [w.events, w.events.length, all, store.playingSeat]);
  return (
    <section className="chronicle" aria-label="Chronicle">
      <header><h2>Chronicle</h2>
        <div className="seg" role="group" aria-label="How much to show">
          <button aria-pressed={!all} onClick={() => setAll(false)}>Turning points</button><button aria-pressed={all} onClick={() => setAll(true)}>Everything</button>
        </div>
      </header>
      <ol>
        {list.map((e) => (
          <li key={e.id} className={`w${e.weight}${current === e.id ? " on" : ""}`}>
            <button onClick={() => open({ event: e.id, decision: e.decs[0] ?? 0, player: e.owner })}>
              <time>{at(e.tick)}</time><span><Tell e={e} names={names} /></span>
            </button>
          </li>
        ))}
        {!list.length && <li className="empty">Nothing worth telling yet. The first villages take about a minute.</li>}
      </ol>
    </section>
  );
}

function orders(d: DecisionRecord): string[] {
  // Selectors read "idle:villager:3", "villager:3", "army" or a squad's name.
  const one = (sel: string) => {
    const bits = String(sel).split(":"), idle = bits[0] === "idle" && bits.length > 1;
    if (idle) bits.shift();
    const t = UNITS[bits[0] as keyof typeof UNITS], n = Number(bits[1]);
    return `${n ? `${n} ` : idle ? "the " : ""}${idle ? "idle " : ""}${bits[0] === "army" ? "the army" : t ? (n === 1 ? t.label : t.plural) : bits[0]}`.toLowerCase();
  };
  const units = (u?: string[]) => (u?.length ? u.map(one).join(", ") : "someone");
  return d.commands.map((c) => {
    switch (c.do) {
      case "gather": return `Send ${units(c.units)} to gather ${c.resource}`;
      case "build": return `Build a ${c.building} at ${c.x},${c.y}`;
      case "road": return `Pave a road from ${c.x},${c.y} to ${c.x2},${c.y2}`;
      case "repair": return "Repair or finish a building";
      case "train": return `Train ${c.count ?? 1} ${(c.count ?? 1) === 1 ? UNITS[c.unit]?.label ?? c.unit : UNITS[c.unit]?.plural ?? c.unit}`;
      case "research": return `Forge ${c.tech}`;
      case "move": return `Move ${units(c.units)} to ${c.x},${c.y}`;
      case "attack": return `Attack toward ${c.x},${c.y} with ${units(c.units)}`;
      case "guard": return `Guard ${c.x},${c.y} with ${units(c.units)}`;
      case "ambush": return `Hide ${units(c.units)} at ${c.x},${c.y}`;
      case "retreat": return `Pull back ${units(c.units)}`;
      case "chains": return `Lay chains at ${c.x},${c.y}`;
      case "ferry": return `Ferry ${units(c.units)} to ${c.x},${c.y}`;
      case "squad": return `Name ${units(c.units)} “${c.name}”`;
      case "say": return `Say “${c.text}”`;
      case "plan": return `Standing order “${c.name}”: act ${describeCondition(c.when)}`;
      case "cancel_plan": return `Drop the standing order “${c.name}”`;
    }
  });
}

function Decision({ d, names, onSeek }: { d: DecisionRecord; names: string[]; onSeek: (t: number) => void }) {
  return (
    <div className="decision" style={tint(d.player)}>
      <p className="who"><Shield p={d.player} size={16} /><Name p={d.player} names={names} /> <span>decided at <button className="link" onClick={() => onSeek(d.tick)}>{at(d.tick)}</button>{d.latencyMs > 900 ? `, after thinking for ${Math.round(d.latencyMs / 1000)} seconds` : ""}</span></p>
      {d.error ? <p>{d.error}</p> : d.intent || d.thoughts ? <blockquote>{stop(lower(d.intent))}{d.thoughts ? <span> {stop(lower(d.thoughts))}</span> : null}</blockquote> : <p className="plain">{orders(d).slice(0, 3).join(". ")}.</p>}
      {d.expect && <p className="expect"><b>Predicted:</b> {stop(lower(d.expect))}</p>}
    </div>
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
      <header><button className="quiet" onClick={() => setOpen(null)}><Icon name="back" />Chronicle</button>
        {e && <button className="quiet" onClick={() => seek(Math.max(0, e.tick - 6 * TPS))}><Icon name="play" size={14} />Watch it happen</button>}</header>
      {e ? <h2><time>{at(e.tick)}</time><Tell e={e} names={names} /></h2> : <h2 className="mind"><Shield p={player} size={34} /><span>{names[player]}<small>{maker(store, player)}</small></span></h2>}

      {verdicts.length > 0 && !store.playingSeat && <div className="verdicts"><h3>Foresight or luck?</h3>
        {verdicts.map((v, i) => <p key={i} className={`verdict ${v.verdict}`} style={tint(v.player)}><Shield p={v.player} size={18} /><span><b>{VERDICTS[v.verdict]}.</b> {v.text}</span></p>)}
        <p className="fine">Judged from the record: when each order was given and what its player could see.</p></div>}

      {e && steps.length > 1 && !store.playingSeat && <div className="chain"><h3>How it came to this</h3><ol>
        {steps.map((s) => s.k === "d"
          ? <li key={`d${s.d.id}`} className="is-d" style={tint(s.d.player)}><Decision d={s.d} names={names} onSeek={seek} /></li>
          : <li key={`e${s.e.id}`} className={s.e.id === e.id ? "is-e last" : "is-e"} style={tint(s.e.owner)}><button onClick={() => (s.e.id === e.id ? seek(s.e.tick) : setOpen({ event: s.e.id, decision: s.e.decs[0] ?? 0, player: s.e.owner }))}><time>{at(s.e.tick)}</time><Tell e={s.e} names={names} /></button></li>)}
      </ol></div>}

      {!e && <Mind store={store} names={names} player={player} d={d} setOpen={setOpen} seek={seek} eyes={eyes} setEyes={setEyes} />}
      {store.playingSeat ? <p className="fine">You can question the other side once the match is over.</p> : <Ask key={`${open.event}/${player}/${d?.id ?? 0}`} store={store} names={names} player={player} event={e?.id ?? 0} d={d} others={involved.filter((p) => p !== player)} pick={setPlayer} />}
      {d && !store.playingSeat && <Saw store={store} d={d} names={names} />}
    </section>
  );
}

function Mind({ store, names, player, d, setOpen, seek, eyes, setEyes }: { store: MatchStore; names: string[]; player: number; d?: DecisionRecord; setOpen: (o: Open) => void; seek: (t: number) => void; eyes: number; setEyes: (p: number) => void }) {
  useMatch(store);
  const w = store.world, plans = w.players[player].plans, seat = store.config!.seats[player];
  const past = store.log.filter((r) => r.player === player && r.tick <= w.tick && r.intent).slice(-40).reverse();
  const units: Record<string, number> = {};
  for (const u of w.units) if (u.owner === player) units[u.type] = (units[u.type] ?? 0) + 1;
  const after = d ? aftermath(store.head.w.events, d.id).filter((x) => x.tick <= w.tick).slice(0, 6) : [];
  const used = store.log.filter((r) => r.player === player && r.tokensOut);
  return (
    <>
      <p className="plain">{seat.kind === "bot" ? `${PERSONAS[seat.persona].line} ` : ""}Fields {force(units)}.</p>
      <p><button className="btn" aria-pressed={eyes === player} onClick={() => setEyes(eyes === player ? -1 : player)}><Icon name="eye" />{eyes === player ? "Show the whole field again" : "See through its eyes"}</button></p>
      {d && <div className="now"><h3>{d.tick >= (past[0]?.tick ?? 0) ? "Latest decision" : "Decision"}</h3><Decision d={d} names={names} onSeek={seek} />
        <ul className="orders">{orders(d).slice(0, 10).map((o, i) => <li key={i}>{o}</li>)}</ul>
        {d.thinking && <details><summary>Private reasoning, as summarized by its provider</summary><p className="plain pre">{d.thinking}</p></details>}
        {d.notes && <details><summary>Memo it wrote to itself</summary><p className="plain pre">{d.notes}</p></details>}
        {after.length > 0 && <><h3>What came of it</h3><ol className="mini">{after.map((x) => <li key={x.id}><button onClick={() => setOpen({ event: x.id, decision: d.id, player })}><time>{at(x.tick)}</time><span><Tell e={x} names={names} /></span></button></li>)}</ol></>}</div>}
      {plans.length > 0 && <div><h3>Standing orders</h3><ul className="orders">{plans.map((p) => <li key={p.name}>“{p.name}”: act {describeCondition(p.when)}</li>)}</ul></div>}
      {past.length > 1 && <div><h3>Every decision so far</h3><ol className="mini">{past.map((r) => <li key={r.id} className={r.id === d?.id ? "on" : ""}><button onClick={() => setOpen({ event: 0, decision: r.id, player })}><time>{at(r.tick)}</time><span>{stop(lower(r.intent))}</span></button></li>)}</ol></div>}
      {used.length > 0 && <p className="fine">{used.length} answers, {used.reduce((s, r) => s + (r.tokensOut ?? 0), 0).toLocaleString("en-US")} tokens written.</p>}
    </>
  );
}

function Saw({ store, d, names }: { store: MatchStore; d: DecisionRecord; names: string[] }) {
  const [text, setText] = useState("");
  return (
    <details className="saw" onToggle={(ev) => { if ((ev.target as HTMLDetailsElement).open && !text) setText(store.report(d)); }}>
      <summary>What {names[d.player]} could see at {at(d.seen)}</summary>
      <pre>{text}</pre>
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
  const it = seat.kind === "model";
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
        {l.by && l.by !== "player" && <small>{l.by === "analyst" ? "Answered by the match analyst from the record." : seat.kind === "bot" ? "Quoted from the record. A scripted bot cannot be questioned." : "Quoted from the record. No model is connected to answer."}</small>}</div>)}
      {error && <p className="error" role="alert">{error}</p>}
      {!lines.length && <div className="ideas">{ideas.map((x) => <button key={x} onClick={() => void ask(x)}>{x}</button>)}</div>}
      <form onSubmit={submit}><input value={q} onChange={(ev) => setQ(ev.target.value)} maxLength={600} placeholder={it ? "Question its call" : "Ask the match analyst"} aria-label="Your question" /><button aria-label="Ask" disabled={busy || !q.trim()}><Icon name="send" /></button></form>
    </div>
  );
}
