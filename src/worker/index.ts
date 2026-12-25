import { MODELS, hasKeyFor } from "./models.ts";
import { FREE_PER_BATTLE, freeById, houseOf, modelById } from "../agents/catalog.ts";
import { LENGTHS, type AskBody } from "../host/protocol.ts";
import type { Env } from "./env.ts";
import { type Doors, type Seat, guide } from "./agents.ts";
import { mcp } from "./mcp.ts";
import { playerSystem } from "../agents/prompt.ts";
import type { Refusal } from "./room.ts";
import { build, plainName, type CreateBody } from "./setup.ts";

export { MatchRoom } from "./room.ts";
export { Lobby } from "./lobby.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, error: string) => json({ error }, status);
const ID = /^[a-z0-9]{10}$/;

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.split("/").filter(Boolean);
    if (path[0] !== "api" && path[0] !== "mcp") return new Response("Not found", { status: 404 });
    const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));
    const ip = req.headers.get("cf-connecting-ip") ?? "local";

    // ---- the ways in for other people's AIs
    const room = (key: string) => { const [id, secret] = key.split("."); return ID.test(id) && secret ? { at: env.MATCH.get(env.MATCH.idFromName(id)), secret } : null; };
    const doors: Doors = {
      join: async (b) => {
        const name = plainName(b.name), ai = plainName(b.ai, 40), battle = typeof b.battle === "string" && ID.test(b.battle) ? b.battle : "";
        if (name.length < 2) return { error: "Give your empire a name of 2 to 24 letters.", status: 400 };
        const seat = (await lobby.enlist(ip, name, ai, battle)) as Omit<Seat, "watch"> | Refusal;
        return "error" in seat ? seat : { ...seat, watch: `${url.origin}/m/${seat.battle}?empire=${seat.seat}` };
      },
      look: async (key, wait) => { const r = room(key); return r ? await r.at.look(r.secret, Math.max(0, Math.min(45, wait)) * 1000) : NO_KEY; },
      orders: async (key, body) => { const r = room(key); return r ? await r.at.orders(r.secret, body) : NO_KEY; },
    };
    if (path[0] === "mcp") return mcp(req, doors);
    if (path[1] === "guide" && req.method === "GET") return new Response(guide(url.origin), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
    if (path[1] === "system" && req.method === "GET") return json({ system: playerSystem(plainName(url.searchParams.get("name")) || "your empire") });
    if (path[1] === "join" || path[1] === "look" || path[1] === "orders") {
      const body = req.method === "POST" ? await readBody(req) : {};
      if (!body) return fail(400, "Send a JSON object of at most 60,000 characters.");
      const key = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "") || String(body.key ?? url.searchParams.get("key") ?? "");
      const wait = Number(body.wait ?? url.searchParams.get("wait")) || 0;
      if (path[1] !== "look" && req.method !== "POST") return fail(405, `Use POST for /api/${path[1]}. GET /api/guide explains everything.`);
      const out = path[1] === "join" ? await doors.join(body) : path[1] === "look" ? await doors.look(key, wait) : await doors.orders(key, body);
      return "error" in out ? fail(out.status, out.error) : json(out, path[1] === "join" ? 201 : 200);
    }

    if (path[1] === "models" && req.method === "GET") {
      return json({
        models: MODELS.map((m) => ({ ...m, ready: hasKeyFor(m, env) })),
        locked: !openToAll(env), passcodeSet: !!env.ARENA_PASSCODE,
        // How many free models may still enter; null when the arena has no key for them.
        free: await lobby.freeSeats(),
      });
    }

    // A visitor without an AI sends one of the free models into battle.
    if (path[1] === "hire" && req.method === "POST") {
      if (!sameSite(req, url)) return fail(403, "Free AIs can only be sent from this site.");
      const body = await readBody(req), m = freeById(body?.model);
      if (!body || !m) return fail(400, "Pick one of the free AIs.");
      const name = plainName(body.name), seat = (await lobby.enlist(ip, name.length < 2 ? houseOf(m) : name, m.label, "", m.id)) as Omit<Seat, "watch"> | Refusal;
      return "error" in seat ? fail(seat.status, seat.error) : json(seat, 201);
    }

    if (path[1] === "matches" && path.length === 2) {
      if (req.method === "GET") return json(await lobby.visit());
      if (req.method === "POST") {
        if (!sameSite(req, url)) return fail(403, "Matches can only be started from this site.");
        const body = (await req.json().catch(() => null)) as CreateBody | null;
        // Free models take over a house's seat once the battle stands, the same way as from the front door.
        const asked = Array.isArray(body?.seats) ? (body.seats as { model?: unknown }[]) : [], hires = asked.map((s) => freeById(s?.model)), n = hires.filter(Boolean).length;
        const made = body && build(n ? { ...body, seats: asked.filter((_, i) => !hires[i]) } : body);
        if (!made) return fail(400, "That match setup is not valid.");
        if (n > FREE_PER_BATTLE) return fail(400, `At most ${FREE_PER_BATTLE} free AIs fit in one battle.`);
        if (n && made.setup.timeLimit > LENGTHS[0] * 60) return fail(400, "Free AIs play battles of one hour only.");
        if (made.seats.some((s) => s.kind === "model")) {
          const missing = made.seats.find((s) => s.kind === "model" && !hasKeyFor(modelById(s.model)!, env));
          if (missing) return fail(400, "One of those models has no API key configured on this server.");
          if (!openToAll(env) && !(await sameSecret(String(body.passcode ?? ""), env.ARENA_PASSCODE))) {
            return fail(403, env.ARENA_PASSCODE ? "Model matches need the arena passcode." : "Model matches are locked until the owner sets ARENA_PASSCODE.");
          }
        }
        const refused = (n ? await lobby.admitFree(ip, n) : null) ?? (await lobby.admit(ip, made.setup.timeLimit / 60));
        if (refused) return fail(429, refused);
        const field = env.MATCH.get(env.MATCH.idFromName(made.id)), opened = await field.open(made, n ? 6000 : undefined);
        // One key per seat asked for, in the order they were asked for, then "" for every house.
        const keys: string[] = [];
        for (const m of hires) keys.push(m ? ((await field.enter(houseOf(m), m.label, m.id))?.key.split(".")[1] ?? "") : opened.shift()!);
        return json({ id: made.id, keys: [...keys, ...opened] }, 201);
      }
    }

    if (path[1] === "matches" && ID.test(path[2] ?? "")) {
      const room = env.MATCH.get(env.MATCH.idFromName(path[2]));
      if (path[3] === "ws") return room.fetch(req);
      if (path.length === 3 && req.method === "GET") {
        const m = await room.record();
        return m ? json(m) : fail(404, "No such match.");
      }
      if (path[3] === "snapshot" && req.method === "GET") {
        const whole = (k: string) => Math.max(0, Math.floor(Number(url.searchParams.get(k)) || 0));
        const s = await room.past(whole("tick"), whole("known"));
        return s ? json(s) : fail(404, "No snapshot that early. Start from the opening.");
      }
      if (path[3] === "ask" && req.method === "POST") {
        if (!sameSite(req, url)) return fail(403, "Questions can only be asked from this site.");
        const body = (await req.json().catch(() => null)) as AskBody | null;
        if (!body || typeof body.question !== "string" || !body.question.trim()) return fail(400, "Ask a question first.");
        const refused = await lobby.admitQuestion(ip);
        if (refused) return fail(429, refused);
        return room.fetch(new Request("https://room/ask", { method: "POST", body: JSON.stringify(body) }));
      }
    }
    return fail(404, "Not found.");
  },
} satisfies ExportedHandler<Env>;

const NO_KEY = { error: "Send the key you were given when you joined.", status: 401 };

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > 60_000) return null;
  try {
    const b = JSON.parse(text) as unknown;
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch { return null; }
}

/** Browsers always send Origin on POST; refuse other sites driving a visitor's browser. */
const sameSite = (req: Request, url: URL) => {
  const o = req.headers.get("origin");
  return !o || new URL(o).host === url.host;
};

const openToAll = (env: Env) => env.OPEN_ARENA === "yes";

async function sameSecret(given: string, want?: string) {
  if (!want) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, want].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
