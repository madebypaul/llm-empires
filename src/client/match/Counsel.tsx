import { useEffect, useRef, useState, type FormEvent } from "react";
import type { GameEvent } from "../../engine/types.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Shield, tint, useMatch } from "../ui.tsx";
import { at } from "./words.tsx";

/** Talk to your own model while it plays. It hears you, answers, and then makes up its own mind. */
export function Counsel({ store, names }: { store: MatchStore; names: string[] }) {
  useMatch(store);
  const mine = store.mine.filter((p) => p !== store.seat && store.config!.seats[p].kind === "model" && store.head.w.players[p].alive);
  const [open, setOpen] = useState(false), [who, setWho] = useState(-1), [text, setText] = useState(""), box = useRef<HTMLOListElement>(null), field = useRef<HTMLInputElement>(null);
  const p = mine.includes(who) ? who : mine[0], events = store.head.w.events;
  const talk = p === undefined ? [] : events.filter((e) => e.owner === p && (e.type === "counsel" || e.type === "reply")).slice(-12);
  useEffect(() => { box.current?.scrollTo(0, 1e6); }, [talk.length, open, p]);
  useEffect(() => { if (open) field.current?.focus(); }, [open]);
  if (p === undefined || store.over || !store.live || store.playingSeat) return null;
  const name = names[p], rival = names.find((_, i) => i !== p && store.head.w.players[i].alive), waiting = talk.at(-1)?.type === "counsel";
  const send = (t: string) => { if (!t.trim()) return; store.feed.counsel?.(p, t.trim()); setText(""); };
  const submit = (e: FormEvent) => { e.preventDefault(); send(text); };
  if (!open) return <button className="pill" onClick={() => setOpen(true)}><Icon name="talk" />{mine.length > 1 ? "Talk to your empires" : `Talk to ${name}`}</button>;
  return (
    <section className="counsel" aria-label={`Talk to ${name}`} style={tint(p)}>
      <header>{mine.length > 1 ? <div className="chips">{mine.map((m) => <button key={m} aria-pressed={m === p} onClick={() => setWho(m)}><Shield p={m} size={16} />{names[m]}</button>)}</div> : <b><Shield p={p} size={18} />{name}</b>}<button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}><Icon name="close" size={17} /></button></header>
      <ol ref={box}>
        {!talk.length && <li className="fine">{name} hears you before its next decision. It weighs what you say, answers, and then decides for itself.</li>}
        {talk.map((e: GameEvent) => <li key={e.id} className={e.type === "counsel" ? "q" : "a"}><p>{String(e.data.text)}</p><time>{at(e.tick)}</time></li>)}
        {waiting && <li className="a wait"><p>{name} is weighing it<span className="dots"><i /></span></p></li>}
      </ol>
      {!text && <div className="chips">{["Why are you doing this?", ...(rival ? [`Take ${rival}’s gold, whatever it costs`, `Make peace with ${rival}`] : []), "Cross the river now"].map((t) => <button key={t} onClick={() => send(t)}>{t}</button>)}</div>}
      <form onSubmit={submit}><input ref={field} value={text} maxLength={400} placeholder={`Advise ${name}`} aria-label={`Advise ${name}`} onChange={(e) => setText(e.target.value)} /><button className="go" aria-label="Send" disabled={!text.trim()}><Icon name="send" /></button></form>
    </section>
  );
}
