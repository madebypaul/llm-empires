import { useEffect, useState } from "react";
import { PERSONAS, type Persona } from "../../agents/bots.ts";
import { GAP_MS, MODELS, PAGE_CLAUDE, maxDecisions, modelById, type Effort, type ModelEntry } from "../../agents/catalog.ts";
import type { MapKind } from "../../engine/types.ts";
import type { SeatConfig } from "../../host/protocol.ts";
import { PREVIEW, create, go, keep, roster, startLocal, type Roster } from "../arena.ts";
import { usePageClaude } from "../feeds.ts";
import { Vista } from "../map/Vista.tsx";
import { Shield, hours } from "../ui.tsx";

const MAPS: Record<MapKind, string> = {
  riverlands: "Two rivers part every pair of empires, and their fords lie far apart. Walk round for ten minutes, or swim and lose people.",
  lakeland: "A great lake in the middle. Boats decide who can be reached.",
  highlands: "Crags and narrow passes, thick with forest. Good country for ambushes.",
};
const EFFORT: Record<Effort, string> = { low: "Quick", medium: "Careful", high: "Deep" };

/** Tokens per decision seen in the prompt we send and the answers we ask for. A rough guide only. */
const estimate = (minutes: number, m: ModelEntry, effort: Effort) => {
  const write = { low: 1300, medium: 2600, high: 5200 }[effort], pace = Math.max({ low: 20, medium: 30, high: 45 }[effort], (m.gapMs ?? GAP_MS) / 1000);
  return (Math.min(maxDecisions(minutes, m), (minutes * 60) / pace) * (6000 * m.inPrice + write * m.outPrice)) / 1e6;
};
const dollars = (v: number) => (v < 0.01 ? "under $0.01" : `$${v.toFixed(2)}`);

type Slot = { who: string; effort: Effort };

export function NewMatch() {
  const [slots, setSlots] = useState<Slot[]>([{ who: "human", effort: "low" }, { who: "bot:warden", effort: "low" }, { who: "bot:lancer", effort: "low" }, { who: "bot:steward", effort: "low" }]);
  const [map, setMap] = useState<MapKind>("riverlands"), [seed, setSeed] = useState(() => 1 + Math.floor(Math.random() * 9999)), [minutes, setMinutes] = useState(60);
  const [name, setName] = useState(""), [passcode, setPasscode] = useState(""), [host, setHost] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [house, setHouse] = useState<Roster | null>(null);
  useEffect(() => { if (!PREVIEW) roster().then(setHouse, () => {}); }, []);

  const filled = slots.filter((s) => s.who), models = filled.filter((s) => s.who.startsWith("model:")), humans = filled.filter((s) => s.who === "human");
  const page = usePageClaude(), here = models.length > 0 && models.every((m) => m.who === `model:${PAGE_CLAUDE.id}`);
  const online = (models.length > 0 && !here) || humans.length > 1 || host;
  const cost = models.reduce((s, m) => { const e = modelById(m.who.slice(6))!; return s + estimate(minutes, e, m.effort); }, 0);
  const ready = (id: string) => (id === PAGE_CLAUDE.id ? page : house?.models.find((m) => m.id === id)?.ready ?? false);
  const set = (i: number, v: Partial<Slot>) => setSlots(slots.map((s, k) => (k === i ? { ...s, ...v } : s)));

  const start = async () => {
    setError("");
    const seats = filled.map((s): SeatConfig & { name?: string } => s.who === "human" ? { kind: "human", name: name.trim() || "Challenger" } : s.who.startsWith("bot:") ? { kind: "bot", persona: s.who.slice(4) as Persona } : { kind: "model", model: s.who.slice(6), effort: s.effort });
    if (!online) {
      const used: string[] = [];
      const names = seats.map((s) => { const base = s.kind === "human" ? s.name! : s.kind === "bot" ? PERSONAS[s.persona].name : modelById(s.model)!.label; let n = base; for (let k = 2; used.includes(n); k++) n = `${base} ${["", "", "II", "III", "IV"][k]}`; used.push(n); return { name: n }; });
      startLocal({ id: "local", createdAt: Date.now(), seats: seats.map((s) => (s.kind === "human" ? { kind: "human" } : s)), setup: { seed, map, timeLimit: minutes * 60, seats: names } });
      go("/local");
      return;
    }
    setBusy(true);
    try {
      const r = await create({ seats, map, seed, minutes, passcode });
      keep.set(r.id, r.mine); keep.setInvites(r.id, r.invites);
      go(`/m/${r.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : "The match could not be started."); } finally { setBusy(false); }
  };

  return (
    <main className="newmatch">
      <Vista seed={seed} map={map} seats={Math.max(2, filled.length)} />
      <div className="setup">
        <h1>New match</h1>
        <h2>Who takes the field</h2>
        <ol className="slots">{slots.map((s, i) => {
          const p = filled.indexOf(s), model = s.who.startsWith("model:");
          return <li key={i}>
            <span className="slot-arms">{p >= 0 ? <Shield p={p} size={28} /> : <i />}</span>
            <select value={s.who} aria-label={`Seat ${i + 1}`} onChange={(e) => set(i, { who: e.target.value })}>
              <option value="">Empty</option>
              <option value="human">{humans.length > 1 && s.who === "human" && humans.indexOf(s) > 0 ? "A friend" : "You"}</option>
              <optgroup label="AI models">{[...(page ? [PAGE_CLAUDE] : []), ...MODELS].map((m) => <option key={m.id} value={`model:${m.id}`} disabled={!ready(m.id)}>{m.label}{ready(m.id) ? "" : PREVIEW ? " (hosted arena only)" : " (no key)"}</option>)}</optgroup>
              <optgroup label="Scripted house bots">{(Object.keys(PERSONAS) as Persona[]).map((b) => <option key={b} value={`bot:${b}`}>{PERSONAS[b].name}</option>)}</optgroup>
            </select>
            {model && !here && <select className="effort" value={s.effort} aria-label="How long it may think" onChange={(e) => set(i, { effort: e.target.value as Effort })}>{(Object.keys(EFFORT) as Effort[]).map((e) => <option key={e} value={e}>{EFFORT[e]}</option>)}</select>}
            <small>{s.who.startsWith("bot:") ? PERSONAS[s.who.slice(4) as Persona].line.replace("Scripted. ", "") : here && model ? `Plays through your own Claude account, up to ${maxDecisions(minutes, PAGE_CLAUDE)} questions this match. You can advise it as it plays.` : model ? `${modelById(s.who.slice(6))?.maker}. You can advise it as it plays. Longer thought means fewer decisions: the clock keeps running.` : s.who === "human" ? "Mouse and keyboard, or touch." : ""}</small>
          </li>;
        })}</ol>
        {PREVIEW ? <p className="fine">{page ? "Seat Claude to watch a real model play. Other makers’ models need the hosted arena." : "Model seats need the hosted arena and an API key. This preview runs house bots and you, all inside the page."}</p>
          : house && !house.models.some((m) => m.ready) && <p className="fine">No model keys are set on this server yet, so models cannot be seated. The README explains how to add one.</p>}
        {humans.length > 0 && <label className="field-row"><span>Your name</span><input value={name} maxLength={20} placeholder="Challenger" onChange={(e) => setName(e.target.value)} /></label>}
        {models.length > 0 && !here && house?.locked && <label className="field-row"><span>Arena passcode</span><input type="password" autoComplete="off" value={passcode} onChange={(e) => setPasscode(e.target.value)} /></label>}
        {!PREVIEW && !models.length && humans.length < 2 && <label className="check"><input type="checkbox" checked={host} onChange={(e) => setHost(e.target.checked)} />Host it in the arena, so others can watch</label>}

        <h2>Where</h2>
        <div className="chips names" role="radiogroup" aria-label="Map">{(Object.keys(MAPS) as MapKind[]).map((m) => <button key={m} role="radio" aria-checked={map === m} onClick={() => setMap(m)}>{m}</button>)}<button className="link" onClick={() => setSeed(1 + Math.floor(Math.random() * 9999))}>Raise another field</button></div>
        <p className="fine">{MAPS[map]} Every seat gets the same ground, turned a quarter.</p>
        <h2>How long</h2>
        <div className="chips" role="radiogroup" aria-label="Length">{[60, 120, 180].map((m) => <button key={m} role="radio" aria-checked={minutes === m} onClick={() => setMinutes(m)}>{hours(m)}</button>)}</div>
        <p className="fine">Ten minutes is a month on the field, so {hours(minutes)} is {minutes === 60 ? "half a year" : minutes === 120 ? "a full year" : "a year and a half"}. The match plays on whether or not anyone is watching. Take every rival’s last home to win outright; otherwise the most renown wins.</p>
        <div className="launch">
          <button className="pill" disabled={filled.length < 2 || busy || (models.length > 0 && !here && house?.locked && !passcode)} onClick={() => void start()}>{busy ? "Starting" : "Start the match"}</button>
          {filled.length < 2 && <span>Fill at least two seats.</span>}
          {cost > 0 && <span>Rough API cost for this match: {dollars(cost)}</span>}
          {error && <span className="error" role="alert">{error}</span>}
        </div>
      </div>
    </main>
  );
}
