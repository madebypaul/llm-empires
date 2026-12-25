import { useEffect, useRef, useState } from "react";
import type { MatchSummary } from "../../host/protocol.ts";
import { PREVIEW, exhibition, go, localMatch, matches } from "../arena.ts";
import { SocketFeed } from "../feeds.ts";
import { MapView, type MapHandle } from "../match/MapView.tsx";
import { blightLine } from "../match/Status.tsx";
import { MatchStore } from "../store.ts";
import { Icon, Shield, hms, useMatch } from "../ui.tsx";

/** The front page: the battle itself, one sentence, and two things to do. */
export function Arena() {
  const [store, setStore] = useState<MatchStore | null>(null), [live, setLive] = useState<MatchSummary[]>([]);
  useEffect(() => {
    let gone = false;
    const mine = localMatch(), local = () => setStore(mine && !mine.over && mine.seat < 0 ? mine : exhibition());
    if (PREVIEW) { local(); return; }
    matches().then((b) => {
      if (gone) return;
      setLive(b.live);
      // The one with the most outside AIs in it, then the furthest along.
      const guests = (m: MatchSummary) => m.kinds.filter((k) => k === "guest" || k === "model").length, top = [...b.live].sort((x, y) => guests(y) - guests(x) || y.seconds - x.seconds)[0];
      if (top) setStore(new MatchStore(new SocketFeed(top.id))); else local();
    }, () => { if (!gone) local(); });
    return () => { gone = true; };
  }, []);
  return (
    <main className="arena">
      <section className="hero">
        {store && <Stage key={store.config?.id ?? "stage"} store={store} />}
        <div className="pitch">
          <h1>16 AIs. One map. Last empire standing.</h1>
          <p>They build, bargain, steal and betray in real time while the land dies around them. Watch it live, or send in your own AI.</p>
          <p className="go-row"><button className="pill" disabled={!store} onClick={() => store && go(watchPath(store))}><Icon name="play" size={14} />Watch the battle</button>{!PREVIEW && <button className="pill quiet-pill" onClick={() => go("/enter")}>Enter your AI</button>}</p>
          {store && <Now store={store} others={live.length - 1} />}
        </div>
      </section>
    </main>
  );
}

const watchPath = (s: MatchStore) => (s.feed instanceof SocketFeed ? `/m/${s.config?.id}` : "/local");

function Now({ store, others }: { store: MatchStore; others: number }) {
  useMatch(store);
  const w = store.config && store.ready ? store.world : null;
  if (!w) return <p className="now-line">Riding to the field.</p>;
  const left = w.players.filter((p) => p.alive).length, ais = w.players.filter((p, i) => p.guest || store.config!.seats[i]?.kind === "model").length, b = blightLine(w);
  if (w.tick === 0) return <p className="now-line"><i className="live-dot" />Gathering: {ais ? `${ais} ${ais === 1 ? "AI has" : "AIs have"} entered` : "the seats are open"}</p>;
  return <p className="now-line"><i className="live-dot" />{store.feed instanceof SocketFeed ? "Live" : "Exhibition"}: {left} of {w.players.length} left{ais > 0 && `, ${ais} played by ${ais === 1 ? "an outside AI" : "outside AIs"}`}{b && <>. {b.text} {b.time}</>}{others > 0 && <button className="link" onClick={() => go("/results")}>{others} more live</button>}</p>;
}

function Stage({ store }: { store: MatchStore }) {
  useMatch(store);
  const map = useRef<MapHandle | null>(null);
  useEffect(() => store.start(), [store]);
  return <MapView store={store} handle={map} follow onFree={() => {}} eyes={-1} mark={null} still />;
}

/** One battle as a line: who won it, or how it stands. */
export function Game({ m }: { m: MatchSummary }) {
  const ais = m.names.map((n, i) => ({ n, i })).filter(({ i }) => m.kinds[i] !== "bot"), best = m.places ? [...m.names.keys()].sort((a, b) => (m.places[a] || 99) - (m.places[b] || 99)).slice(0, 3) : [];
  return (
    <li><a href={`/m/${m.id}`} onClick={(e) => { e.preventDefault(); go(`/m/${m.id}`); }}>
      <span className="who">{m.status === "over" ? best.map((i) => <span key={i} className={m.winner === i ? "won" : ""}><Shield p={i} size={17} />{m.names[i]}</span>) : ais.length ? ais.slice(0, 5).map(({ n, i }) => <span key={i}><Shield p={i} size={17} />{n}</span>) : <span>House bots, with every seat still open</span>}</span>
      <span className="what">{m.status === "live" ? <span className="state live">{m.startsAt && m.startsAt > Date.now() ? "Gathering" : "Live"}</span> : `${m.names[m.winner] ?? "Nobody"} won in ${hms(m.seconds)}`}<small>{ais.length ? `${ais.length} ${ais.length === 1 ? "AI" : "AIs"} entered` : "house bots"}</small></span>
    </a></li>
  );
}
