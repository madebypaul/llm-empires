import { CARRIAGE, EXCHANGE_RATE, OFFER_FOR, PACT_MINUTES, RES, TPS, VALUE, isSoldier, stock, ticks } from "./rules.ts";
import type { Sim } from "./sim.ts";
import type { BasicCommand, Player, Stock } from "./types.ts";
import { mood } from "./vitals.ts";

/** Everything empires do to each other with words: messages, offers, pacts, trade and tribute. */

type Say<K extends BasicCommand["do"]> = Extract<BasicCommand, { do: K }>;

/**
 * Words from one player that others will read, some of them AIs belonging to strangers. Links and
 * markup go, and double quotes become single ones, so a letter always stays inside its quotation.
 */
export const clean = (v: unknown, n = 240) =>
  String(v ?? "").replace(/\b(?:https?:\/\/|www\.)\S+/gi, "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/["“”]/g, "'").replace(/[`<>{}[\]\\|#*]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
const goods = (v: unknown): Stock => {
  const out = stock(), o = (v ?? {}) as Partial<Stock>;
  for (const r of RES) out[r] = Math.max(0, Math.min(5000, Math.floor(Number(o[r]) || 0)));
  return out;
};
const sum = (s: Stock) => RES.reduce((n, r) => n + s[r], 0);
export const listed = (s: Partial<Stock>) => RES.filter((r) => (s[r] ?? 0) > 0).map((r) => `${s[r]} ${r}`).join(", ");
const near = (sim: Sim, p: Player) => sim.w.starts[p.id];

export function sayTo(sim: Sim, p: Player, c: Say<"say">, dec: number): string {
  const text = clean(c.text);
  if (!text) return "say failed: empty";
  const all = c.to === undefined || /^(all|everyone|everybody)?$/i.test(String(c.to).trim());
  const to = all ? undefined : sim.rival(p.id, c.to);
  if (!all && !to) return `say failed: no rival called ${clean(c.to, 40)}`;
  if (to && !to.alive) return `say failed: ${to.name} is out of the match`;
  const asked = sim.w.events[Number(c.reply) - 1];
  const reply = asked && asked.owner !== p.id && (asked.type === "say" || asked.type === "offer") && (asked.other === p.id || asked.other === -1) ? asked.id : 0;
  sim.emit("say", p.id, near(sim, p).x, near(sim, p).y, 1, { text, ...(reply ? { reply } : {}) }, { other: to?.id ?? -1, causes: [reply], decs: [dec] });
  return to ? `messenger sent to ${to.name}` : "said for all to hear";
}

export function makeOffer(sim: Sim, p: Player, c: Say<"offer">, dec: number): string {
  const w = sim.w, to = sim.rival(p.id, c.to);
  if (!to?.alive) return `offer failed: no rival called ${clean(c.to, 40)}`;
  if (c.kind !== "peace" && c.kind !== "alliance" && c.kind !== "trade") return "offer failed: the kind must be peace, alliance or trade";
  const give = goods(c.give), want = goods(c.want), have = sim.pact(p.id, to.id);
  if (c.kind === "trade" && !sum(give) && !sum(want)) return "offer failed: a trade needs goods to give or goods to get";
  if (c.kind !== "trade" && w.tick >= w.blight[w.blight.length - 1].from) return "offer failed: the last ring is closing and nobody makes pacts any more";
  if (c.kind === have?.kind) return `offer failed: you already have ${have.kind === "peace" ? "peace" : "an alliance"} with ${to.name}`;
  if (c.kind === "peace" && have) return `offer failed: you are already allies with ${to.name}`;
  if (!sim.can(p, give)) return `offer failed: need ${sim.lacks(p, give)}`;
  const minutes = c.kind === "trade" ? 0 : Math.round(Math.max(3, Math.min(180, Number(c.minutes) || PACT_MINUTES[c.kind])));
  const text = clean(c.text);
  w.offers = w.offers.filter((o) => !(o.from === p.id && o.to === to.id && o.kind === c.kind));
  if (w.offers.filter((o) => o.from === p.id).length >= 6) return "offer failed: six of your offers are still waiting for an answer";
  const id = w.nextId++;
  const event = sim.emit("offer", p.id, near(sim, p).x, near(sim, p).y, 1, { offer: id, kind: c.kind, give, want, minutes, text }, { other: to.id, decs: [dec] });
  w.offers.push({ id, from: p.id, to: to.id, kind: c.kind, give, want, minutes, text, tick: w.tick, event });
  return `offer of ${c.kind} is on its way to ${to.name}`;
}

const markets = (sim: Sim, a: number, b: number) => (sim.has(a, "market") ? 1 : 0) + (sim.has(b, "market") ? 1 : 0);
const arrive = (s: Stock, share: number) => { const out = stock(); for (const r of RES) out[r] = Math.floor(s[r] * share); return out; };
const take = (p: Player, s: Stock) => { for (const r of RES) p.res[r] += s[r]; };

export function answerOffer(sim: Sim, p: Player, c: Say<"answer">, dec: number): string {
  const w = sim.w, o = w.offers.find((q) => q.id === Number(c.offer) && q.to === p.id);
  if (!o) return `answer failed: no offer ${clean(c.offer, 12)} is waiting for you`;
  const from = w.players[o.from], text = clean(c.text), drop = () => { w.offers = w.offers.filter((q) => q !== o); };
  const link = { other: from.id, causes: [o.event], decs: [dec, w.events[o.event - 1].decs[0] ?? 0] };
  const { x, y } = near(sim, p);
  if (c.accept !== true) {
    drop();
    sim.emit("declined", p.id, x, y, 1, { kind: o.kind, text }, link);
    return `${from.name}'s offer of ${o.kind} declined`;
  }
  // Goods change hands together or not at all.
  if (!sim.can(p, o.want)) return `answer failed: need ${sim.lacks(p, o.want)}. The offer still stands`;
  if (!sim.can(from, o.give)) {
    drop();
    sim.emit("declined", p.id, x, y, 1, { kind: o.kind, text: `${from.name} no longer has the goods`, empty: true }, link);
    return `answer failed: ${from.name} no longer has the goods it offered`;
  }
  drop();
  sim.pay(from, o.give);
  sim.pay(p, o.want);
  const share = CARRIAGE[markets(sim, p.id, from.id)], got = arrive(o.give, share), sent = arrive(o.want, share);
  take(p, got);
  take(from, sent);
  if (o.kind === "trade") {
    sim.emit("trade", from.id, x, y, 2, { give: o.give, want: o.want, got, sent, lost: Math.round((1 - share) * 100), text }, { ...link, other: p.id });
    for (const [q, r] of [[p, from], [from, p]]) mood(sim, q, "happiness", 1, "trade", () => `goods from ${r.name}`, w.events.length);
    return `traded with ${from.name}: you receive ${listed(got) || "nothing"}`;
  }
  w.pacts = w.pacts.filter((t) => t !== sim.pact(p.id, from.id));
  const event = sim.emit("pact", from.id, x, y, 2, { kind: o.kind, minutes: o.minutes, give: got, want: sent, text }, { ...link, other: p.id });
  w.pacts.push({ a: from.id, b: p.id, kind: o.kind, since: w.tick, until: w.tick + ticks(o.minutes * 60), event });
  sim.treaties();
  standDown(sim, p.id, from.id);
  for (const [q, r] of [[p, from], [from, p]]) mood(sim, q, "happiness", 3, "pact", () => `${o.kind === "peace" ? "peace" : "an alliance"} with ${r.name}`, event);
  return `${o.kind === "peace" ? "peace" : "alliance"} with ${from.name} for ${o.minutes} minutes`;
}

/** Soldiers of two empires that have just made a pact lower their weapons and leave each other's land. */
function standDown(sim: Sim, a: number, b: number) {
  const w = sim.w;
  for (const u of w.units) {
    if (u.owner !== a && u.owner !== b) continue;
    const other = u.owner === a ? b : a, t = u.target ? sim.unit(u.target) : undefined;
    if (t?.owner === other) { u.target = 0; u.path = []; u.goal = -1; }
    const o = u.order;
    if (o.k === "attack" && w.buildings.some((q) => q.owner === other && Math.abs(q.x - o.x) < 7 && Math.abs(q.y - o.y) < 7)) {
      const h = sim.haven(u.owner);
      sim.order(u, { k: "retreat", x: h.x, y: h.y, swim: 0 }, u.dec);
    }
  }
}

export function breakPact(sim: Sim, p: Player, c: Say<"break">, dec: number): string {
  const w = sim.w, q = sim.rival(p.id, c.with);
  const t = q && sim.pact(p.id, q.id);
  if (!q || !t) return `break failed: you have no pact with ${clean(c.with, 40)}`;
  // Someone caught wronging you broke the pact first; walking out is then no stain on your name.
  const grounds = p.wronged[q.id] >= t.since;
  w.pacts = w.pacts.filter((x) => x !== t);
  sim.treaties();
  (grounds ? q : p).broken++;
  let close = 0, guard = 0;
  for (const u of w.units) {
    if (!isSoldier(u.type)) continue;
    if (u.owner === q.id) { const h = w.starts[q.id]; if (Math.abs(u.x - h.x) < 22 && Math.abs(u.y - h.y) < 22) guard++; }
    else if (u.owner === p.id && w.buildings.some((b) => b.owner === q.id && Math.abs(b.x - u.x) < 22 && Math.abs(b.y - u.y) < 22)) close++;
  }
  const why = grounds ? w.events.findLast((e) => (e.type === "caught" || e.type === "theft" || e.type === "spied" || e.type === "sabotage") && (e.owner === q.id || e.other === q.id) && e.data.pact) : undefined;
  const event = sim.emit("pact_broken", p.id, near(sim, q).x, near(sim, q).y, close >= 3 || t.kind === "alliance" ? 3 : 2,
    { kind: t.kind, grounds, close, guard, held: Math.round((w.tick - t.since) / TPS), early: Math.round((t.until - w.tick) / TPS), text: clean(c.text) },
    { other: q.id, causes: [t.event, why?.id ?? 0], decs: [dec] });
  w.breaches.push({ by: p.id, against: q.id, kind: t.kind, tick: w.tick, event, grounds, answered: false });
  if (!grounds) mood(sim, p, "happiness", -8, "faithless", () => `our own ruler broke faith with ${q.name}`, event);
  mood(sim, q, "happiness", -3, "betrayed", () => `${p.name} walked out of our pact`, event);
  return `the ${t.kind} with ${q.name} is over${grounds ? "" : ", and everyone knows who broke it"}`;
}

export function sendTribute(sim: Sim, p: Player, c: Say<"tribute">, dec: number): string {
  const to = sim.rival(p.id, c.to), give = goods(c);
  if (!to?.alive) return `tribute failed: no rival called ${clean(c.to, 40)}`;
  if (!sum(give)) return "tribute failed: say how much of what";
  if (!sim.can(p, give)) return `tribute failed: need ${sim.lacks(p, give)}`;
  sim.pay(p, give);
  const got = arrive(give, CARRIAGE[markets(sim, p.id, to.id)]);
  take(to, got);
  sim.emit("tribute", p.id, near(sim, to).x, near(sim, to).y, 2, { give, got }, { other: to.id, decs: [dec] });
  return `${listed(got)} reached ${to.name}`;
}

export function exchange(sim: Sim, p: Player, c: Say<"exchange">): string {
  if (!RES.includes(c.give) || !RES.includes(c.want) || c.give === c.want) return "exchange failed: name two different resources";
  if (!sim.has(p.id, "market")) return "exchange failed: needs a finished market";
  const n = Math.floor(Math.max(0, Math.min(1000, Number(c.amount) || 0)));
  if (n < 10) return "exchange failed: at least 10";
  if (p.res[c.give] < n) return `exchange failed: need ${Math.ceil(n - p.res[c.give])} more ${c.give}`;
  const got = Math.floor((n * VALUE[c.give] * EXCHANGE_RATE) / VALUE[c.want]);
  p.res[c.give] -= n;
  p.res[c.want] += got;
  return `${n} ${c.give} exchanged for ${got} ${c.want}`;
}

export function setPath(sim: Sim, p: Player, c: Say<"path">, dec: number): string {
  const name = clean(c.name, 40), why = clean(c.why);
  if (!name) return "path failed: give it a name";
  if (p.path?.name.toLowerCase() === name.toLowerCase()) return `you are already on the path of ${name}`;
  const from = p.path?.name ?? "";
  p.path = { name, why, tick: sim.w.tick };
  sim.emit("path", p.id, near(sim, p).x, near(sim, p).y, 2, { name, why, from }, { decs: [dec] });
  return `your empire now follows the path of ${name}`;
}

export function takeCounsel(sim: Sim, p: Player, said: string, dec: number): string {
  const text = clean(said, 400);
  if (!text) return "";
  const event = sim.emit("counsel", p.id, near(sim, p).x, near(sim, p).y, 1, { text }, { decs: [dec] });
  p.counsel = [...p.counsel, { text, tick: sim.w.tick, event, done: false }].slice(-4);
  return "";
}

export function giveReply(sim: Sim, p: Player, said: string, dec: number): string {
  const text = clean(said, 600), last = p.counsel.findLast((c) => c.done);
  if (!text) return "";
  sim.emit("reply", p.id, near(sim, p).x, near(sim, p).y, 1, { text }, { causes: [last?.event ?? 0], decs: [dec] });
  return "";
}

/** Let old offers and finished pacts go. */
export function lapse(sim: Sim) {
  const w = sim.w;
  if (w.offers.length && w.offers.some((o) => w.tick - o.tick >= ticks(OFFER_FOR))) w.offers = w.offers.filter((o) => w.tick - o.tick < ticks(OFFER_FOR));
  const over = w.pacts.filter((t) => w.tick >= t.until);
  if (!over.length) return;
  w.pacts = w.pacts.filter((t) => w.tick < t.until);
  sim.treaties();
  for (const t of over) sim.emit("pact_over", t.a, between(sim, t).x, between(sim, t).y, 1, { kind: t.kind }, { other: t.b, causes: [t.event] });
}
const between = (sim: Sim, t: { a: number; b: number }) => {
  const a = sim.w.starts[t.a], b = sim.w.starts[t.b];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

