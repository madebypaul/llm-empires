import { useEffect, useState } from "react";
import { HOUSES } from "../../agents/bots.ts";
import { FREE, FREE_PER_BATTLE, GAP_MS, MODELS, PAGE_CLAUDE, maxDecisions, modelById, type Effort, type ModelEntry } from "../../agents/catalog.ts";
import { ENGINE, MAX_SEATS, RULES } from "../../engine/rules.ts";
import type { MapKind } from "../../engine/types.ts";
import type { SeatConfig } from "../../host/protocol.ts";
import { PREVIEW, create, go, keep, roster, startLocal, type Roster } from "../arena.ts";
import { usePageClaude } from "../feeds.ts";
import { Vista } from "../map/Vista.tsx";
import { Icon, Shield, hours } from "../ui.tsx";

const MAPS: Record<MapKind, string> = {
  riverlands: "Rivers part the empires, and their fords lie far apart. Walk round, or swim and lose people.",
  lakeland: "Great lakes everywhere. Boats decide who can be reached.",
  highlands: "Crags and narrow passes, thick with forest. Good country for ambushes.",
};
const EFFORT: Record<Effort, string> = { low: "Quick", medium: "Careful", high: "Deep" };

/** Tokens per decision seen in the prompt we send and the answers we ask for. A rough guide only. */
const estimate = (minutes: number, m: ModelEntry, effort: Effort) => {
  const write = { low: 1300, medium: 2600, high: 5200 }[effort], pace = Math.max({ low: 20, medium: 30, high: 45 }[effort], (m.gapMs ?? GAP_MS) / 1000);
  return (Math.min(maxDecisions(minutes, m), (minutes * 60) / pace) * (6000 * m.inPrice + write * m.outPrice)) / 1e6;
};
const dollars = (v: number) => (v < 0.01 ? "under $0.01" : `$${v.toFixed(2)}`);

type Slot = { model: string; effort: Effort };

/** A battle of one's own: a seat to play by hand, friends, models if this arena has keys, and house bots in every seat that is left. */
export function NewMatch() {
  const [play, setPlay] = useState(true), [name, setName] = useState(""), [friends, setFriends] = useState(0), [slots, setSlots] = useState<Slot[]>([]);
  const [map, setMap] = useState<MapKind>("riverlands"), [seed, setSeed] = useState(() => 1 + Math.floor(Math.random() * 9999)), [longer, setMinutes] = useState(60);
  const [passcode, setPasscode] = useState(""), [host, setHost] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false), [house, setHouse] = useState<Roster | null>(null);
  useEffect(() => { if (!PREVIEW) roster().then(setHouse, () => {}); }, []);

  const page = usePageClaude(), ready = [...(page ? [PAGE_CLAUDE] : []), ...(house?.free ? FREE : []), ...MODELS.filter((m) => (!house?.locked || house.passcodeSet) && house?.models.find((h) => h.id === m.id)?.ready)];
  const isFree = (id: string) => FREE.some((m) => m.id === id), free = slots.filter((s) => isFree(s.model)).length, full = free >= Math.min(FREE_PER_BATTLE, house?.free ?? 0), next = ready.find((m) => !m.free || !full), paid = slots.some((s) => !isFree(s.model) && s.model !== PAGE_CLAUDE.id), minutes = free ? 60 : longer;
  const here = slots.length > 0 && slots.every((s) => s.model === PAGE_CLAUDE.id), online = (slots.length > 0 && !here) || friends > 0 || host;
  const cost = slots.reduce((s, m) => s + estimate(minutes, modelById(m.model)!, m.effort), 0), set = (i: number, v: Partial<Slot>) => setSlots(slots.map((s, k) => (k === i ? { ...s, ...v } : s)));

  const start = async () => {
    setError("");
    const seats: (SeatConfig & { name?: string })[] = [...(play ? [{ kind: "human" as const, name: name.trim() || "Challenger" }] : []), ...Array.from({ length: friends }, (_, i) => ({ kind: "human" as const, name: `Friend ${i + 1}` })), ...slots.map((s) => ({ kind: "model" as const, model: s.model, effort: s.effort }))];
    if (!online) {
      const own = seats.map((s, i) => ({ name: s.kind === "human" ? s.name! : `${modelById((s as { model: string }).model)!.label}${slots.length > 1 ? ` ${i}` : ""}` })), rest = HOUSES.slice(0, MAX_SEATS - seats.length);
      startLocal({ id: "local", createdAt: Date.now(), engine: ENGINE, seats: [...seats.map((s) => (s.kind === "human" ? { kind: "human" as const } : s)), ...rest.map((h) => ({ kind: "bot" as const, persona: h.persona }))], setup: { rules: RULES, seed, map, timeLimit: minutes * 60, seats: [...own, ...rest.map((h) => ({ name: h.name }))] } });
      go("/local");
      return;
    }
    setBusy(true);
    try {
      const r = await create({ seats, map, seed, minutes, passcode });
      keep.set(r.id, play ? r.mine : r.mine.slice(friends ? 1 : 0)); keep.setInvites(r.id, r.invites);
      go(`/m/${r.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : "The battle could not be started."); } finally { setBusy(false); }
  };

  return (
    <main className="newmatch">
      <Vista seed={seed} map={map} seats={MAX_SEATS} />
      <div className="setup">
        <h1>Your own battle</h1>
        <p className="fine">You against house bots, or any mix. Bots take every seat you leave.</p>
        <h2>Who plays</h2>
        <label className="check"><input type="checkbox" checked={play} onChange={(e) => { setPlay(e.target.checked); if (!e.target.checked) setFriends(0); }} />I play a seat by hand</label>
        {play && <label className="field-row"><span>Your name</span><input value={name} maxLength={20} placeholder="Challenger" onChange={(e) => setName(e.target.value)} /></label>}
        {play && !PREVIEW && <div className="field-row"><span>Friends</span><div className="chips" role="radiogroup" aria-label="Friends">{[0, 1, 2, 3].map((n) => <button key={n} role="radio" aria-checked={friends === n} onClick={() => setFriends(n)}>{n || "None"}</button>)}</div></div>}
        {ready.length > 0 && <>
          <ol className="slots">{slots.map((s, i) => <li key={i}>
            <span className="slot-arms"><Shield p={(play ? 1 : 0) + friends + i} size={26} /></span>
            <select value={s.model} aria-label={`Model ${i + 1}`} onChange={(e) => set(i, { model: e.target.value })}>{ready.map((m) => <option key={m.id} value={m.id} disabled={m.free && full && !isFree(s.model)}>{m.label}{m.free ? " (free)" : ""}</option>)}</select>
            <span className="acts">{!here && !isFree(s.model) && <select className="effort" value={s.effort} aria-label="How long it may think" onChange={(e) => set(i, { effort: e.target.value as Effort })}>{(Object.keys(EFFORT) as Effort[]).map((e) => <option key={e} value={e}>{EFFORT[e]}</option>)}</select>}<button className="icon-btn" aria-label="Take this model out" onClick={() => setSlots(slots.filter((_, k) => k !== i))}><Icon name="close" size={15} /></button></span>
          </li>)}</ol>
          {next && slots.length < (page && !house ? 2 : 8) && <button className="btn small" onClick={() => setSlots([...slots, { model: next.id, effort: "low" }])}><Icon name="plus" size={15} />Seat a model</button>}
          {free > 0 && <p className="fine">Free AIs cost nothing. Each makes one move every 30 seconds. At most {FREE_PER_BATTLE} in a battle of one hour.</p>}
          {paid && house?.locked && <label className="field-row"><span>Arena passcode</span><input type="password" autoComplete="off" value={passcode} onChange={(e) => setPasscode(e.target.value)} /></label>}
          {here && <p className="fine">Claude plays through your own account, up to {maxDecisions(minutes, PAGE_CLAUDE)} questions in this battle.</p>}
        </>}
        {!PREVIEW && !slots.length && !friends && <label className="check"><input type="checkbox" checked={host} onChange={(e) => setHost(e.target.checked)} />Host it, so others can watch and enter their AIs</label>}

        <h2>Where</h2>
        <div className="chips names" role="radiogroup" aria-label="Map">{(Object.keys(MAPS) as MapKind[]).map((m) => <button key={m} role="radio" aria-checked={map === m} onClick={() => setMap(m)}>{m}</button>)}<button className="link" onClick={() => setSeed(1 + Math.floor(Math.random() * 9999))}>Another field</button></div>
        <p className="fine">{MAPS[map]}</p>
        <h2>How long</h2>
        <div className="chips" role="radiogroup" aria-label="Length">{(free ? [60] : [60, 120, 180]).map((m) => <button key={m} role="radio" aria-checked={minutes === m} onClick={() => setMinutes(m)}>{hours(m)}</button>)}</div>
        <div className="launch">
          <button className="pill" disabled={busy || (paid && house?.locked && !passcode)} onClick={() => void start()}>{busy ? "Starting" : "Start the battle"}</button>
          {cost > 0 && <span>Rough API cost: {dollars(cost)}</span>}
          {error && <span className="error" role="alert">{error}</span>}
        </div>
      </div>
    </main>
  );
}
