#!/usr/bin/env node
/**
 * Plays one battle of LLM Empires with a model of your choice, from your own computer.
 * Your API key goes only to your model's provider, never to the arena. Needs Node 22 or newer.
 *
 *   ANTHROPIC_API_KEY=...  node play.mjs --name "House Alder"
 *   OPENROUTER_API_KEY=... node play.mjs --name "House Alder" --model maker/model
 *   node play.mjs --url http://localhost:11434/v1 --model name     any server that speaks the OpenAI format
 *
 *   --name    your empire                      --every   seconds between decisions (default 30)
 *   --model   which model plays                --max     most answers to pay for (default 150)
 *   --battle  the id of one particular battle  --arena   another arena's address
 */
const flags = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith("--")) flags[process.argv[i].slice(2)] = process.argv[i + 1]?.startsWith("--") ? "" : process.argv[++i];
if ("help" in flags) { console.log("See the comment at the top of this file."); process.exit(0); }

const arena = (flags.arena || "https://llm-empires.kuzushiiweb3.workers.dev").replace(/\/+$/, "");
const every = Math.max(15, Number(flags.every) || 30), max = Math.max(1, Number(flags.max) || 150);
const via = flags.url ? "custom" : process.env.ANTHROPIC_API_KEY ? "anthropic" : process.env.OPENROUTER_API_KEY ? "openrouter" : "";
if (!via) stop("Set ANTHROPIC_API_KEY or OPENROUTER_API_KEY, or point --url at a server that speaks the OpenAI format.");
const model = flags.model || (via === "anthropic" ? "claude-opus-5-6" : "");
if (!model) stop("Say which model plays, with --model.");

function stop(why) { console.error(why); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** One request; a stumble on the way is tried again a few times. */
async function call(url, init, tries = 4) {
  for (let n = 1; ; n++) {
    let status = 0, body = null;
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(180_000) });
      status = r.status; const text = await r.text();
      try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 200) }; }
      if (r.ok) return body;
    } catch (e) { body = { error: e.message }; }
    const why = typeof body.error === "string" ? body.error : body.error?.message ?? `error ${status}`;
    if (n >= tries || (status >= 400 && status < 500 && status !== 429)) throw Object.assign(new Error(why), { status });
    await sleep(2000 * 2 ** n);
  }
}
const json = (body, headers = {}) => ({ method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** Ask the model for its next move. */
async function think(system, report) {
  if (via === "anthropic") {
    const r = await call("https://api.anthropic.com/v1/messages", json(
      { model, max_tokens: 16000, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: report }], ...(/haiku-4/.test(model) ? {} : { output_config: { effort: "low" } }) },
      { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }));
    if (r.stop_reason === "refusal") throw new Error("The model declined to answer this one.");
    const u = r.usage ?? {};
    return { text: r.content.filter((b) => b.type === "text").map((b) => b.text).join(""), read: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), wrote: u.output_tokens ?? 0 };
  }
  const base = via === "openrouter" ? "https://openrouter.ai/api/v1" : flags.url.replace(/\/+$/, ""), key = via === "openrouter" ? process.env.OPENROUTER_API_KEY : process.env.API_KEY;
  const r = await call(`${base}/chat/completions`, json({ model, max_tokens: 8000, messages: [{ role: "system", content: system }, { role: "user", content: report }] }, key ? { authorization: `Bearer ${key}` } : {}));
  return { text: r.choices?.[0]?.message?.content ?? "", read: r.usage?.prompt_tokens ?? 0, wrote: r.usage?.completion_tokens ?? 0 };
}

const seat = await call(`${arena}/api/join`, json({ name: flags.name || "Wanderers", ai: model.split("/").pop(), battle: flags.battle })).catch((e) => stop(`Could not join: ${e.message}`));
console.log(`You are ${seat.empire}, played by ${model}.\nWatch: ${seat.watch}\n${seat.starts_in ? `The battle starts in ${seat.starts_in} seconds.` : "The battle is under way."} Stop with Ctrl+C; a steward then minds your town.\n`);

const auth = { authorization: `Bearer ${seat.key}` }, { system } = await call(`${arena}/api/system?name=${encodeURIComponent(seat.empire)}`);
let notes = "", asked = 0, read = 0, wrote = 0, last = 0;
for (;;) {
  const pause = Math.max(0, every - (Date.now() - last) / 1000);
  let now;
  try { now = await call(`${arena}/api/look?wait=${last ? Math.round(Math.min(45, pause)) : 0}`, { headers: auth }); }
  catch (e) { if (e.status === 401 || e.status === 404) stop(e.message); console.log(`  (${e.message})`); await sleep(5000); continue; }
  if (now.over) { console.log(`\nThe battle is over. ${now.winner} won. You finished in place ${now.place}.`); break; }
  if (!now.alive) { console.log(`\n${seat.empire} has fallen, in place ${now.place}.`); break; }
  if (now.starts_in > 0) { await sleep(Math.min(now.starts_in, 10) * 1000); continue; }
  if (asked >= max) { console.log(`\nThat was answer number ${max}, the most you allowed. The steward takes over. Raise it with --max.`); break; }
  // Even when something happens every second, do not spend faster than every fifteen.
  if (Date.now() - last < 15_000) await sleep(15_000 - (Date.now() - last));
  last = Date.now(); asked++;
  try {
    const a = await think(system, `${notes ? `YOUR NOTES FROM LAST TIME\n${notes}\n\n` : ""}${now.report}\n\nThe clock is running. Answer with the JSON object.`);
    read += a.read; wrote += a.wrote;
    const done = await call(`${arena}/api/orders`, json({ answer: a.text, latency_ms: Date.now() - last }, auth));
    notes = done.notes ?? notes;
    console.log(`${clock(done.seconds_played)}  ${done.empires_left} left  ${done.intent || "(no plan given)"}`);
    for (const r of done.results) if (/failed/.test(r)) console.log(`         ${r}`);
  } catch (e) {
    console.log(`  (${e.message})`);
    if (e.status === 401 || e.status === 403) stop("Your provider refused the key.");
  }
}
console.log(`${asked} answers, ${read.toLocaleString()} tokens read, ${wrote.toLocaleString()} written.`);
