import { useEffect, useState, type RefObject } from "react";
import { mind } from "../../agents/ahead.ts";
import { TPS, UNITS } from "../../engine/rules.ts";
import type { Unit } from "../../engine/types.ts";
import { Actors } from "../map/actors.ts";
import { CLOSE } from "../map/people.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Shield, tint, useMatch } from "../ui.tsx";
import { doing, nameOf, seen } from "./doing.ts";
import type { MapHandle } from "./MapView.tsx";
import { cap } from "./words.tsx";

/** "Wat · Felling a tree", for whoever the pointer rests on. `sight` is the empire whose eyes the viewer has, or -1. */
export function tagOf(store: MatchStore, names: string[], id: number, sight: number): string {
  const u = store.world.units.find((o) => o.id === id);
  return u ? `${nameOf(u.id, Actors.looks(u).woman)} · ${sight >= 0 && u.owner !== sight ? seen(u) : doing(store.world, u, names)}` : "";
}

/** The next one along among those of the same empire who can be walked up to. */
function along(store: MatchStore, u: Unit, by: 1 | -1): number {
  const all = store.world.units.filter((o) => o.owner === u.owner && !o.aboard && CLOSE.has(o.type)).map((o) => o.id).sort((a, b) => a - b), i = all.indexOf(u.id);
  return all.length ? all[(Math.max(0, i) + by + all.length) % all.length] : u.id;
}

/**
 * Who the eye has stopped beside, what they are doing, and what the mind that sent them is up to. Asking
 * your own AI also puts the question to it, and `ask` opens the talk where its answer arrives.
 */
export function Person({ store, names, id, sight, map, ask }: { store: MatchStore; names: string[]; id: number; sight: number; map: RefObject<MapHandle | null>; ask: ((p: number) => void) | null }) {
  useMatch(store);
  const w = store.world, u = w.units.find((o) => o.id === id), [asked, setAsked] = useState(-1);
  const p = u?.owner ?? -1;
  useEffect(() => { setAsked((a) => (a === p ? a : -1)); }, [p]);
  if (!u) return null;
  const foreign = sight >= 0 && p !== sight, name = nameOf(u.id, Actors.looks(u).woman), whole = UNITS[u.type].hp, hurt = u.hp < whole * 0.95, mine = store.mine.includes(p) && store.live && !store.over && !!ask, open = asked === p && !foreign;
  // Your own answers in the talk beside this card.
  const m = open && !mine ? mind(w, p, store.log) : null, ago = m ? Math.round((w.tick - m.tick) / TPS) : 0;
  return (
    <section className="person" style={tint(p)} aria-label={`${name}, ${UNITS[u.type].label} of ${names[p]}`}>
      <header>
        <Shield p={p} size={26} />
        <div><b>{name}</b><small>{cap(UNITS[u.type].label)} of {names[p]}</small></div>
        <button className="icon-btn" aria-label="Previous person" onClick={() => map.current?.walk(along(store, u, -1))}><Icon name="back" size={17} /></button>
        <button className="icon-btn flip" aria-label="Next person" onClick={() => map.current?.walk(along(store, u, 1))}><Icon name="back" size={17} /></button>
      </header>
      <p className="now" aria-live="polite">{foreign ? seen(u) : doing(w, u, names)}{hurt && <small>Wounded, {Math.max(1, Math.round((u.hp / whole) * 100))} of 100 health left</small>}</p>
      {m && <blockquote><p>{m.says || "I am still looking around. Ask me again in a moment."}</p>{m.next && <p className="on-its-way">{m.next}</p>}<footer>{names[p]}{ago > 45 ? `, ${ago < 100 ? "a minute" : `${Math.round(ago / 60)} minutes`} ago` : ""}</footer></blockquote>}
      {!foreign && !store.playingSeat && w.players[p].alive && (mine ? <button className="btn" onClick={() => { setAsked(p); ask!(p); }}><Icon name="talk" size={16} />What are you thinking, {names[p]}?</button>
        : !open && <button className="btn" onClick={() => setAsked(p)}><Icon name="talk" size={16} />What is {names[p]} thinking?</button>)}
    </section>
  );
}
