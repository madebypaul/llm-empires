import { PERSONAS } from "../../agents/bots.ts";
import { aftermath } from "../../engine/causes.ts";
import { describeCondition, force } from "../../engine/chronicle.ts";
import { RES, TPS, UNITS, isMilitary } from "../../engine/rules.ts";
import type { DecisionRecord, World } from "../../engine/types.ts";
import { impression } from "../../engine/vitals.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Level, Name, Shield, Tell, hms, tint, useMatch, whole } from "../ui.tsx";
import { Ore } from "./goods.tsx";
import { Decision, at, cap, maker, orders, stop, type Open } from "./words.tsx";

const pactsOf = (w: World, p: number) => w.pacts.filter((t) => t.a === p || t.b === p).map((t) => ({ ...t, with: t.a === p ? t.b : t.a }));

/** The four empires down the left side, always in the same order, with everything that is measured about them. */
export function Seats({ store, names, chosen, open }: { store: MatchStore; names: string[]; chosen: number; open: (p: number) => void }) {
  useMatch(store);
  const w = store.world, renown = w.players.map((p) => store.view.renown(p.id)), top = Math.max(...renown), sole = renown.filter((v) => v === top).length === 1;
  return (
    <section className="seats" aria-label="Empires">
      {w.players.map((pl) => {
        const p = pl.id, latest = store.log.findLast((d) => d.player === p && d.tick <= w.tick && (d.intent || d.error));
        const secret = store.playingSeat && p !== store.seat, thinking = store.live && store.thinking.includes(p) && !store.over;
        const people = w.units.filter((u) => u.owner === p).length;
        return (
          <button key={p} className={`seat${pl.alive ? "" : " out"}`} style={tint(p)} aria-pressed={chosen === p} disabled={secret} onClick={() => open(p)}>
            <span className="seat-top"><Shield p={p} size={26} /><b>{names[p]}</b>{renown[p] === top && sole && <span className="who-leads" title="In the lead"><Icon name="renown" size={17} /></span>}<strong>{whole(renown[p])}<small> renown</small></strong></span>
            {!pl.alive ? <span className="seat-say">Out of the match.</span> : secret ? <span className="seat-say">{w.players[store.seat].met[p] > 0 ? `Seems ${impression(w.players[store.seat], pl)}.` : "You have not met its people yet."}</span> : <>
              <span className="seat-levels"><Level stat="health" value={pl.vitals.health} /><Level stat="happiness" value={pl.vitals.happiness} /></span>
              <span className="seat-facts"><span title="Wealth: everything in its stores, counted in gold"><Icon name="wealth" size={15} />{whole(pl.vitals.wealth)}</span><span title="Power: soldiers, walls and forged gear"><Icon name="power" size={15} />{whole(pl.vitals.power)}</span><span title="People"><Icon name="people" size={15} />{people}</span>
                {pactsOf(w, p).map((t) => <span key={t.with} className="pact" title={`${t.kind === "peace" ? "At peace" : "Allied"} with ${names[t.with]}`}><Icon name="peace" size={15} /><Shield p={t.with} size={12} /></span>)}</span>
              <span className="seat-say">{thinking && !latest ? "Thinking" : latest?.error ? latest.error : latest?.intent ? stop(cap(latest.intent)) : p === store.seat ? "Under your command." : "No orders yet."}{thinking && <i className="dots" aria-label="thinking"><i /></i>}</span>
            </>}
          </button>
        );
      })}
    </section>
  );
}

/** A thin line of one measure over the whole match so far. */
function Spark({ values }: { values: number[] }) {
  const n = 60, step = Math.max(1, values.length / n), pts = Array.from({ length: Math.min(n, values.length) }, (_, i) => values[Math.min(values.length - 1, Math.floor((i + 1) * step) - 1)]);
  const lo = Math.min(...pts), hi = Math.max(...pts, lo + 1), y = (v: number) => 21 - ((v - lo) / (hi - lo)) * 18;
  if (pts.length < 2) return <svg className="spark" viewBox="0 0 96 24" aria-hidden="true" />;
  return <svg className="spark" viewBox="0 0 96 24" aria-hidden="true"><path d={`M${pts.map((v, i) => `${((i / (pts.length - 1)) * 90 + 1).toFixed(1)} ${y(v).toFixed(1)}`).join("L")}`} /><circle cx="91" cy={y(pts.at(-1)!)} r="2.6" /></svg>;
}

export function Empire({ store, names, player, d, setOpen, seek, eyes, setEyes }: { store: MatchStore; names: string[]; player: number; d?: DecisionRecord; setOpen: (o: Open) => void; seek: (t: number) => void; eyes: number; setEyes: (p: number) => void }) {
  useMatch(store);
  const w = store.world, pl = w.players[player], seat = store.config!.seats[player], v = pl.vitals, tr = pl.track;
  const past = store.log.filter((r) => r.player === player && r.tick <= w.tick && r.intent).slice(-40).reverse();
  const units: Record<string, number> = {};
  for (const u of w.units) if (u.owner === player) units[u.type] = (units[u.type] ?? 0) + 1;
  const people = Object.values(units).reduce((s, n) => s + n, 0), army = Object.entries(units).filter(([t]) => isMilitary(t as keyof typeof UNITS)).reduce((s, [, n]) => s + n, 0);
  const after = d ? aftermath(store.head.w.events, d.id).filter((x) => x.tick <= w.tick).slice(0, 6) : [];
  const used = store.log.filter((r) => r.player === player && r.tokensOut);
  const rows: [string, string, string, number[]][] = [
    ["health", "Health", `${Math.round(v.health)}`, tr.health], ["happiness", "Happiness", `${Math.round(v.happiness)}`, tr.happiness], ["wealth", "Wealth", whole(v.wealth), tr.wealth],
    ["power", "Power", whole(v.power), tr.power], ["people", "People", `${people}${army ? `, ${army} under arms` : ""}`, tr.people], ["renown", "Renown", whole(store.view.renown(player)), tr.renown],
  ];
  const pacts = pactsOf(w, player);
  return (
    <div className="empire" style={tint(player)}>
      <h2><Shield p={player} size={32} /><span>{names[player]}<small>{maker(store, player)}{seat.kind === "bot" ? `. ${PERSONAS[seat.persona].line.replace("Scripted. ", "")}` : ""}</small></span></h2>
      {pl.path && <p className="path"><b>The path of {pl.path.name}.</b> {pl.path.why ? stop(cap(pl.path.why)) : ""}</p>}
      <ul className="vitals">{rows.map(([icon, label, value, line]) => <li key={icon}><Icon name={icon} size={17} /><span>{label}</span><Spark values={line} /><b>{value}</b></li>)}</ul>
      <p className="stores">{RES.map((r) => <span key={r} title={cap(r)}><Ore r={r} /><b>{whole(Math.floor(pl.res[r]))}</b><span className="sr"> {r}</span></span>)}</p>
      <p className="acts"><button className="btn" aria-pressed={eyes === player} onClick={() => setEyes(eyes === player ? -1 : player)}><Icon name="eye" />{eyes === player ? "Show the whole field again" : "See through its eyes"}</button></p>

      {pacts.length > 0 && <div><h3>Pacts</h3><ul className="lines">{pacts.map((t) => <li key={t.with}><Icon name="peace" size={16} /><span>{t.kind === "peace" ? "Peace" : "Alliance"} with <Name p={t.with} names={names} />, {hms(Math.max(0, t.until - w.tick) / TPS)} left</span></li>)}</ul></div>}
      {pl.broken > 0 && <p className="fine">Has broken {pl.broken === 1 ? "one pact" : `${pl.broken} pacts`} without cause. Every rival knows.</p>}
      {pl.moods.length > 0 && <div><h3>What moves its people</h3><ul className="lines">{[...pl.moods].reverse().slice(0, 5).map((m) => <li key={`${m.tick}${m.stat}${m.key}`}><Icon name={m.stat} size={16} /><span><b className={m.delta < 0 ? "down" : "up"}>{m.delta > 0 ? "+" : "−"}{Math.abs(Math.round(m.delta)) || "less than 1"}</b> {m.why}</span><time>{at(m.tick)}</time></li>)}</ul></div>}

      {d && <div className="now"><h3>{d.tick >= (past[0]?.tick ?? 0) ? "Latest decision" : "Decision"}</h3><Decision d={d} names={names} onSeek={seek} />
        <ul className="orders">{orders(d).slice(0, 10).map((o, i) => <li key={i}>{o}</li>)}</ul>
        {d.thinking && <details><summary>Private reasoning, as summarized by its provider</summary><p className="plain pre">{d.thinking}</p></details>}
        {d.notes && <details><summary>Memo it wrote to itself</summary><p className="plain pre">{d.notes}</p></details>}
        {after.length > 0 && <><h3>What came of it</h3><ol className="mini">{after.map((x) => <li key={x.id}><button onClick={() => setOpen({ event: x.id, decision: d.id, player })}><time>{at(x.tick)}</time><span><Tell e={x} names={names} store={store} /></span></button></li>)}</ol></>}</div>}
      <p className="fine">Fields {force(units)}.</p>
      {pl.plans.length > 0 && <div><h3>Standing orders</h3><ul className="orders">{pl.plans.map((p) => <li key={p.name}>“{p.name}”: act {describeCondition(p.when)}</li>)}</ul></div>}
      {past.length > 1 && <details><summary>Every decision so far</summary><ol className="mini">{past.map((r) => <li key={r.id} className={r.id === d?.id ? "on" : ""}><button onClick={() => setOpen({ event: 0, decision: r.id, player })}><time>{at(r.tick)}</time><span>{stop(cap(r.intent))}</span></button></li>)}</ol></details>}
      {used.length > 0 && <p className="fine">{used.length} answers, {used.reduce((s, r) => s + (r.tokensOut ?? 0), 0).toLocaleString("en-US")} tokens written.</p>}
    </div>
  );
}
