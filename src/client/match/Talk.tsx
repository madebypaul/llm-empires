import { useMemo, useState, type FormEvent } from "react";
import { RES, TPS } from "../../engine/rules.ts";
import type { BasicCommand, GameEvent, OfferKind, Res, Stock } from "../../engine/types.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Name, Shield, Tell, hms, tint, useMatch } from "../ui.tsx";
import { Cost } from "./goods.tsx";
import { at, type Open } from "./words.tsx";

const TALK = new Set(["say", "offer", "declined", "pact", "pact_broken", "pact_over", "trade", "tribute"]);
export const isTalk = (e: GameEvent) => TALK.has(e.type);

/** Every word between the empires, as it is spoken. */
export function Talk({ store, names, open }: { store: MatchStore; names: string[]; open: (o: Open) => void }) {
  useMatch(store);
  const w = store.world, me = store.playingSeat ? store.seat : -1;
  const list = useMemo(() => w.events.filter((e) => isTalk(e) && (me < 0 || e.owner === me || e.other === me || (e.type === "say" && e.other < 0) || e.type === "pact" || e.type === "pact_broken")).slice(-120).reverse(), [w.events, w.events.length, me]);
  return (
    <section className="talk" aria-label="Talk between empires">
      {me >= 0 && store.live && <Desk store={store} names={names} me={me} />}
      <ol aria-live="off">
        {list.map((e) => {
          const spoken = e.type === "say" || (e.type === "offer" && !!e.data.text), go = () => open({ event: e.id, decision: e.decs[0] ?? 0, player: e.owner });
          return spoken
            ? <li key={e.id} className="msg" style={tint(e.owner)}><Shield p={e.owner} size={24} /><button onClick={go}><span className="route"><Name p={e.owner} names={names} /> to {e.other >= 0 ? <Name p={e.other} names={names} /> : "everyone"}<time>{at(e.tick)}</time></span><span className="words">{String(e.data.text)}</span>
              {e.type === "offer" && <span className="terms">{e.data.kind === "trade" ? <>Gives <Cost cost={e.data.give} /> for <Cost cost={e.data.want} /></> : <>{e.data.kind === "peace" ? "Peace" : "An alliance"} for {e.data.minutes} minutes{RES.some((r) => e.data.give[r]) && <>, with <Cost cost={e.data.give} /></>}{RES.some((r) => e.data.want[r]) && <>, against <Cost cost={e.data.want} /></>}</>}</span>}</button></li>
            : <li key={e.id} className={`deed ${e.type}`}><button onClick={go}><Icon name={e.type === "trade" || e.type === "tribute" ? "wealth" : e.type === "pact_broken" ? "power" : "peace"} size={17} /><span><Tell e={e} names={names} store={store} /></span><time>{at(e.tick)}</time></button></li>;
        })}
        {!list.length && <li className="empty">No words yet. Empires start talking once there is something to gain or fear.</li>}
      </ol>
    </section>
  );
}

const EMPTY: Stock = { food: 0, wood: 0, stone: 0, iron: 0, gold: 0 };
const Goods = ({ label, v, set }: { label: string; v: Stock; set: (v: Stock) => void }) => <fieldset className="goods"><legend>{label}</legend>{RES.map((r) => <label key={r}><span>{r}</span><input type="number" min={0} max={5000} step={10} value={v[r] || ""} placeholder="0" onChange={(e) => set({ ...v, [r]: Math.max(0, Math.floor(Number(e.target.value) || 0)) } as Record<Res, number>)} /></label>)}</fieldset>;

/** Where a person holding a seat writes to rivals and answers them. */
function Desk({ store, names, me }: { store: MatchStore; names: string[]; me: number }) {
  const w = store.head.w, rivals = w.players.filter((p) => p.id !== me && p.alive), waiting = w.offers.filter((o) => o.to === me);
  const [to, setTo] = useState(""), [text, setText] = useState(""), [deal, setDeal] = useState<OfferKind | "">(""), [give, setGive] = useState(EMPTY), [want, setWant] = useState(EMPTY);
  const send = (...c: BasicCommand[]) => store.feed.send(c), rival = rivals.find((p) => p.name === to), pact = rival && w.pacts.find((t) => (t.a === me && t.b === rival.id) || (t.b === me && t.a === rival.id));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (deal && rival) send({ do: "offer", to, kind: deal, give, want, ...(text.trim() ? { text: text.trim() } : {}) });
    else if (text.trim()) send({ do: "say", text: text.trim(), ...(rival ? { to } : {}) }); else return;
    setText(""); setDeal(""); setGive(EMPTY); setWant(EMPTY);
  };
  return (
    <div className="desk">
      {waiting.map((o) => <div key={o.id} className="offer" style={tint(o.from)}><p><Name p={o.from} names={names} /> offers {o.kind === "trade" ? "a trade" : o.kind === "peace" ? `peace for ${o.minutes} minutes` : `an alliance for ${o.minutes} minutes`}. <Cost cost={o.give} />{RES.some((r) => o.want[r]) && <> for <Cost cost={o.want} have={w.players[me].res} /></>}</p>
        <p className="acts"><button className="btn small gold" onClick={() => send({ do: "answer", offer: o.id, accept: true })}>Accept</button><button className="btn small" onClick={() => send({ do: "answer", offer: o.id, accept: false })}>Decline</button><time>{hms(Math.max(0, 240 - (w.tick - o.tick) / TPS))} left</time></p></div>)}
      <form onSubmit={submit}>
        <div className="line"><select value={to} aria-label="Write to" onChange={(e) => { setTo(e.target.value); if (!e.target.value) setDeal(""); }}><option value="">Everyone</option>{rivals.map((p) => <option key={p.id}>{p.name}</option>)}</select><input value={text} maxLength={240} placeholder={deal ? "Add a few words" : "Write a message"} aria-label="Message" onChange={(e) => setText(e.target.value)} /><button className="go" aria-label="Send" disabled={!deal && !text.trim()}><Icon name="send" /></button></div>
        {rival && <div className="acts">{(["peace", "alliance", "trade"] as const).filter((k) => k === "trade" || (pact?.kind !== k && !(pact && k === "peace"))).map((k) => <button key={k} type="button" className="btn small" aria-pressed={deal === k} onClick={() => setDeal(deal === k ? "" : k)}>Offer {k === "alliance" ? "an alliance" : k === "trade" ? "a trade" : "peace"}</button>)}
          {pact && <button type="button" className="btn small" onClick={() => send({ do: "break", with: to })}>Break the {pact.kind}</button>}</div>}
        {deal && <><Goods label="You give" v={give} set={setGive} /><Goods label="You get" v={want} set={setWant} /></>}
      </form>
    </div>
  );
}
