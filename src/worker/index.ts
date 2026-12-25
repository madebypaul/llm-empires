import { MODELS, hasKeyFor } from "./models.ts";
import { modelById } from "../agents/catalog.ts";
import type { AskBody } from "../host/protocol.ts";
import type { Env } from "./env.ts";
import { build, type CreateBody } from "./setup.ts";

export { MatchRoom } from "./room.ts";
export { Lobby } from "./lobby.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, error: string) => json({ error }, status);
const ID = /^[a-z0-9]{10}$/;

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.split("/").filter(Boolean);
    if (path[0] !== "api") return new Response("Not found", { status: 404 });
    const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));
    const ip = req.headers.get("cf-connecting-ip") ?? "local";

    if (path[1] === "models" && req.method === "GET") {
      return json({
        models: MODELS.map((m) => ({ ...m, ready: hasKeyFor(m, env) })),
        locked: !openToAll(env), passcodeSet: !!env.ARENA_PASSCODE,
      });
    }

    if (path[1] === "matches" && path.length === 2) {
      if (req.method === "GET") return json(await lobby.visit());
      if (req.method === "POST") {
        if (!sameSite(req, url)) return fail(403, "Matches can only be started from this site.");
        const body = (await req.json().catch(() => null)) as CreateBody | null;
        const made = body && build(body);
        if (!made) return fail(400, "That match setup is not valid.");
        if (made.seats.some((s) => s.kind === "model")) {
          const missing = made.seats.find((s) => s.kind === "model" && !hasKeyFor(modelById(s.model)!, env));
          if (missing) return fail(400, "One of those models has no API key configured on this server.");
          if (!openToAll(env) && !(await sameSecret(String(body.passcode ?? ""), env.ARENA_PASSCODE))) {
            return fail(403, env.ARENA_PASSCODE ? "Model matches need the arena passcode." : "Model matches are locked until the owner sets ARENA_PASSCODE.");
          }
        }
        const refused = await lobby.admit(ip, made.setup.timeLimit / 60);
        if (refused) return fail(429, refused);
        const keys = await env.MATCH.get(env.MATCH.idFromName(made.id)).open(made);
        return json({ id: made.id, keys }, 201);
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
