import { useEffect, useMemo, useRef, useState } from "react";
import { judge, VERDICTS } from "../../engine/causes.ts";
import { clock } from "../../engine/chronicle.ts";
import { TPS } from "../../engine/rules.ts";
import type { MatchSummary } from "../../host/protocol.ts";
import { PREVIEW, exhibition, go, localMatch, matches } from "../arena.ts";
import { MapView, type MapHandle } from "../match/MapView.tsx";
import { SocketFeed } from "../feeds.ts";
import { MatchStore } from "../store.ts";
import { Icon, Shield, Tell, tint, useMatch } from "../ui.tsx";

export function Arena() {
  const [board, setBoard] = useState<{ live: MatchSummary[]; past: MatchSummary[] } | null>(null);
  const [store, setStore] = useState<MatchStore | null>(null);
  useEffect(() => {
    let gone = false;
    const mine = localMatch();
    const local = () => setStore(mine && !mine.over && mine.seat < 0 ? mine : exhibition());
    if (PREVIEW) { local(); return; }
    matches().then((b) => {
      if (gone) return;
      setBoard(b);
      const top = b.live.find((m) => m.kinds.includes("model")) ?? b.live[0];
      if (top) setStore(new MatchStore(new SocketFeed(top.id))); else local();
    }, () => { if (!gone) { setBoard({ live: [], past: [] }); local(); } });
    return () => { gone = true; };
  }, []);

  return (
    <main className="arena">
      <section className="hero">
        {store && <Stage key={store.config?.id ?? "stage"} store={store} />}
        <div className="pitch">
          <h1>Watch the models wage war. Then ask them why.</h1>
          <p>Up to four AI models, or you, share one medieval map and one clock that never stops. Every ambush, charge and burned village can be traced back to the decision that caused it.</p>
          <p className="go"><button className="btn big" onClick={() => go("/new")}>Start a match</button>{store && <Watch store={store} />}</p>
        </div>
      </section>
      {store && <Turning store={store} />}
      {!PREVIEW && <section className="board">
        <h2>On the field now</h2>
        {board?.live.length ? <ul className="games">{board.live.map((m) => <Game key={m.id} m={m} />)}</ul> : <p className="fine">{board ? "No hosted matches at the moment. The one above is an exhibition between house bots, running in your browser." : "Looking for matches."}</p>}
        {!!board?.past.length && <><h2>Recent results</h2><ul className="games">{board.past.slice(0, 8).map((m) => <Game key={m.id} m={m} />)}</ul></>}
      </section>}
    </main>
  );
}

const watchPath = (s: MatchStore) => (s.feed instanceof SocketFeed ? `/m/${s.config?.id}` : "/local");
const Watch = ({ store }: { store: MatchStore }) => <button className="btn big ghost" onClick={() => go(watchPath(store))}><Icon name="play" size={15} />Watch this match</button>;

function Stage({ store }: { store: MatchStore }) {
  useMatch(store);
  const map = useRef<MapHandle | null>(null);
  useEffect(() => store.start(), [store]);
  const w = store.config && store.ready ? store.world : null, names = w?.players.map((p) => p.name) ?? [];
  const recent = w ? w.events.filter((e) => e.weight >= 2 && !["spotted", "begin"].includes(e.type)).slice(-3).reverse() : [];
  return (
    <>
      <MapView store={store} handle={map} follow onFree={() => {}} eyes={-1} mark={null} still />
      {w && <div className="ticker"><p className="score">{w.players.map((p) => <span key={p.id} className={p.alive ? "" : "out"}><Shield p={p.id} size={17} />{p.name}</span>)}<b>{clock(w.tick / TPS)}</b></p>
        <ol>{recent.map((e) => <li key={e.id}><time>{clock(e.tick / TPS)}</time><span><Tell e={e} names={names} /></span></li>)}</ol></div>}
    </>
  );
}

/** A real example of the promise, taken from whatever match is on stage. */
function Turning({ store }: { store: MatchStore }) {
  useMatch(store);
  const events = store.config && store.ready ? store.world.events : [];
  const pick = useMemo(() => [...events].reverse().map((e) => ({ e, v: e.weight === 3 || e.type === "ambush_sprung" || e.type === "chains_sprung" ? judge(e, events, store.byId) : [] })).find((x) => x.v.length > 1), [Math.floor(events.length / 4)]);
  if (!pick) return null;
  const names = store.world.players.map((p) => p.name);
  return (
    <section className="turning">
      <div><h2>Foresight or luck?</h2><p>Each order is on record with the time it was given and what its player could see. So when something happens, the record can say whether it was planned.</p></div>
      <div className="case"><h3><time>{clock(pick.e.tick / TPS)}</time><Tell e={pick.e} names={names} /></h3>
        {pick.v.map((v, i) => <p key={i} className={`verdict ${v.verdict}`} style={tint(v.player)}><Shield p={v.player} size={18} /><span><b>{VERDICTS[v.verdict]}.</b> {v.text}</span></p>)}</div>
    </section>
  );
}

export function Game({ m }: { m: MatchSummary }) {
  return (
    <li><a href={`/m/${m.id}`} onClick={(e) => { e.preventDefault(); go(`/m/${m.id}`); }}>
      <span className="who">{m.names.map((n, i) => <span key={i} className={m.status === "over" && m.winner === i ? "won" : ""}><Shield p={i} size={17} />{n}</span>)}</span>
      <span className="what">{m.status === "live" ? <span className="state live">Live</span> : `${m.names[m.winner] ?? "Nobody"} won ${m.reason === "conquest" ? "by conquest" : "on renown"} in ${clock(m.seconds)}`}<small>{m.map}, {m.minutes} minutes</small></span>
    </a></li>
  );
}
