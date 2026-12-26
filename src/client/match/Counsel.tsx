import { useEffect, useRef, useState, type FormEvent } from "react";
import { mind } from "../../agents/ahead.ts";
import type { GameEvent } from "../../engine/types.ts";
import type { MatchStore } from "../store.ts";
import { Icon, Shield, tint, useMatch } from "../ui.tsx";
import { at } from "./words.tsx";

/** The question everybody asks first. */
export const THINKING = "What are you thinking? What is your next move, and when?";

/**
 * Talk to your own model while it plays. It hears you, answers, and then makes up its own mind. `asked` opens
 * the talk from elsewhere with that question to one empire; `n` tells one asking from the next.
 */
export function Counsel({ store, names, asked = null }: { store: MatchStore; names: string[]; asked?: { p: number; n: number } | null }) {
  useMatch(store);
  const mine = store.mine.filter((p) => p !== store.seat && store.head.w.players[p].alive);
  const [open, setOpen] = useState(false), [who, setWho] = useState(-1), [text, setText] = useState(""), box = useRef<HTMLOListElement>(null), field = useRef<HTMLInputElement>(null);
  const p = mine.includes(who) ? who : mine[0], events = store.head.w.events;
  const talk = p === undefined ? [] : events.filter((e) => e.owner === p && (e.type === "counsel" || e.type === "reply")).slice(-12);
  useEffect(() => { box.current?.scrollTo(0, 1e6); }, [talk.length, open, p]);
  const last = useRef(asked?.n ?? 0), pressed = useRef(false);
  // Ready to type at once, but not when the question came from a button elsewhere: the keys still walk, and a phone keeps its keyboard down.
  useEffect(() => { if (open && !pressed.current) field.current?.focus(); pressed.current = false; }, [open]);
  useEffect(() => {
    if (!asked || asked.n === last.current) return;
    last.current = asked.n; pressed.current = !open; setWho(asked.p); setOpen(true);
    // One question at a time: while it is still weighing the last, another would only make it wait longer.
    if (store.mine.includes(asked.p) && store.head.w.events.findLast((e) => e.owner === asked.p && (e.type === "counsel" || e.type === "reply"))?.type !== "counsel") store.feed.counsel?.(asked.p, THINKING);
  }, [asked, store]);
  if (p === undefined || store.over || !store.live || store.playingSeat) return null;
  const name = names[p], rival = names.find((_, i) => i !== p && store.head.w.players[i].alive), waiting = talk.at(-1)?.type === "counsel", plan = open && waiting ? mind(store.head.w, p, store.log) : null;
  const send = (t: string) => { if (!t.trim()) return; store.feed.counsel?.(p, t.trim()); setText(""); };
  const submit = (e: FormEvent) => { e.preventDefault(); send(text); };
  if (!open) return <button className="pill" onClick={() => setOpen(true)}><Icon name="talk" />{mine.length > 1 ? "Talk to your empires" : `Talk to ${name}`}</button>;
  return (
    <section className="counsel" aria-label={`Talk to ${name}`} style={tint(p)}>
      <header>{mine.length > 1 ? <div className="chips">{mine.map((m) => <button key={m} aria-pressed={m === p} onClick={() => setWho(m)}><Shield p={m} size={16} />{names[m]}</button>)}</div> : <b><Shield p={p} size={18} />{name}</b>}<button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}><Icon name="close" size={17} /></button></header>
      <ol ref={box}>
        {!talk.length && <li className="fine">{name} hears you before its next decision. It weighs what you say, answers, and then decides for itself.</li>}
        {talk.map((e: GameEvent) => <li key={e.id} className={e.type === "counsel" ? "q" : "a"}><p>{String(e.data.text)}</p><time>{at(e.tick)}</time></li>)}
        {waiting && plan?.says && <li className="a plan"><p>{plan.says}{plan.next ? ` ${plan.next}` : ""}</p><time>Its plan as of {at(plan.tick)}</time></li>}
        {waiting && <li className="a wait"><p>{name} is weighing it<span className="dots"><i /></span></p></li>}
      </ol>
      {!text && !waiting && <div className="chips quick">{["What are you thinking?", "Why are you doing this?", ...(rival ? [`Take ${rival}’s gold, whatever it costs`, `Make peace with ${rival}`] : [])].map((t) => <button key={t} onClick={() => send(t === "What are you thinking?" ? THINKING : t)}>{t}</button>)}</div>}
      <form onSubmit={submit}><input ref={field} value={text} maxLength={400} placeholder={`Advise ${name}`} aria-label={`Advise ${name}`} onChange={(e) => setText(e.target.value)} /><button className="go" aria-label="Send" disabled={!text.trim()}><Icon name="send" /></button></form>
    </section>
  );
}
