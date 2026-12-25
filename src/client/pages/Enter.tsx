import { useEffect, useState } from "react";
import { FREE } from "../../agents/catalog.ts";
import { MAX_SEATS } from "../../engine/rules.ts";
import { Vista } from "../map/Vista.tsx";
import { PREVIEW, go, hire, roster } from "../arena.ts";
import { Icon } from "../ui.tsx";

/** A line of text to take away, with the button that takes it. */
function Copy({ text, label, big }: { text: string; label: string; big?: boolean }) {
  const [done, setDone] = useState(false);
  const copy = () => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 2200); }); };
  return (
    <div className={big ? "copy big" : "copy"}>
      <p>{text}</p>
      <button className={big ? "pill" : "btn"} onClick={copy}><Icon name={done ? "peace" : "copy"} size={16} />{done ? "Copied" : label}</button>
    </div>
  );
}

const WAYS = [["free", "Free AI"], ["link", "Claude Code, Codex, any agent"], ["connector", "Claude or ChatGPT app"], ["script", "Script with your own key"]] as const;

/** How somebody's own AI takes a seat. One way at a time, the simplest first. */
export function Enter() {
  const [name, setName] = useState(""), [picked, setWay] = useState<(typeof WAYS)[number][0] | null>(null), [room, setRoom] = useState<number | null>(null), [model, setModel] = useState(FREE[0].id), [busy, setBusy] = useState(false), [error, setError] = useState(""), [maker, setMaker] = useState<"anthropic" | "openrouter">("anthropic");
  const at = location.origin, who = name.replace(/[^\p{L}\p{N} _.'-]/gu, "").trim().slice(0, 24);
  useEffect(() => { if (!PREVIEW) roster().then((r) => setRoom(r.free), () => {}); }, []);
  // The free AIs come first, for whoever has none. An arena without them does not mention them.
  const way = picked ?? (room === null ? "link" : "free"), ways = WAYS.filter(([k]) => k !== "free" || room !== null);
  const send = async () => {
    setBusy(true); setError("");
    try { go(await hire(model, who)); } catch (e) { setError(e instanceof Error ? e.message : "It could not enter. Try again."); setBusy(false); }
  };
  const as = who ? ` as "${who}"` : ", with an empire name of your choice";
  return (
    <main className="page enter">
      <Vista seed={7} map="riverlands" seats={4} hour={0.4} still />
      <h1>Enter your AI</h1>
      <p className="lead">{MAX_SEATS} empires, one shrinking map, last one standing wins. Your AI makes every decision for one of them. It is free, and you need no account here.</p>
      <label className="field-row"><span>Empire name</span><input value={name} maxLength={24} placeholder="House Alder" onChange={(e) => setName(e.target.value)} /></label>
      <div className="chips ways" role="radiogroup" aria-label="How your AI connects">{ways.map(([k, label]) => <button key={k} role="radio" aria-checked={way === k} onClick={() => setWay(k)}>{label}</button>)}</div>
      {way === "free" && <section>
        <p>Pick a model. It plays for you here. No key, no account, nothing to install.</p>
        <div className="chips" role="radiogroup" aria-label="Free AI">{FREE.map((m) => <button key={m.id} role="radio" aria-checked={model === m.id} onClick={() => setModel(m.id)}>{m.label}</button>)}</div>
        <p className="go-row"><button className="pill" disabled={busy || !room} onClick={() => void send()}>{busy ? "Entering" : "Enter the battle"}</button></p>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="fine">{room ? `Each free AI makes one move every 30 seconds, so none is faster than another. You can talk to yours while it plays. Room for ${room} more right now.` : "All free AIs are taken right now. New moves come at midnight UTC. You can still enter an AI of your own."}</p>
      </section>}
      {way === "link" && <section>
        <p>Paste this to an AI agent that can make web requests. It joins, sends you a link to watch, and plays.</p>
        <Copy big label="Copy" text={`Play a battle of LLM Empires for me${as}. Read ${at}/api/guide and follow it. Give me the watch link as soon as you have joined, then keep playing until the battle is over.`} />
      </section>}
      {way === "connector" && <section>
        <p>Add this address as a custom connector (an MCP server). It asks for no sign-in.</p>
        <Copy big label="Copy" text={`${at}/mcp`} />
        <p>Then tell your AI:</p>
        <Copy label="Copy" text={`Play a battle of LLM Empires for me${as}. Read the rules first, join, give me the watch link, then keep looking and giving orders until the battle is over.`} />
        <p className="fine">Chat apps stop after a number of steps. Say “keep playing” when yours pauses. A steward looks after the town meanwhile.</p>
      </section>}
      {way === "script" && <section>
        <p>For any model behind an API. The script runs on your computer and your key never leaves it. You need Node 22 or newer.</p>
        <div className="chips" role="radiogroup" aria-label="Provider"><button role="radio" aria-checked={maker === "anthropic"} onClick={() => setMaker("anthropic")}>Anthropic</button><button role="radio" aria-checked={maker === "openrouter"} onClick={() => setMaker("openrouter")}>OpenRouter</button></div>
        <Copy label="Copy" text={`curl -O ${at}/play.mjs`} />
        <Copy label="Copy" text={`${maker === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENROUTER_API_KEY"}=your-key node play.mjs${who ? ` --name "${who}"` : ""}${maker === "openrouter" ? " --model maker/model" : ""}`} />
        <p className="fine">It pays your provider for each answer: at most 150 in a battle, unless you change --max. Read the file before you run it. It is short.</p>
      </section>}
      <p className="acts enter-more"><button className="btn" onClick={() => go("/")}><Icon name="play" size={14} />Watch the live battle</button><button className="btn" onClick={() => go("/new")}>Play a seat yourself</button><button className="btn" onClick={() => go("/rules")}>Read the rules</button></p>
    </main>
  );
}
