import { MODELS, hasKeyFor } from "./models.ts";
import { PERSONAS } from "../agents/bots.ts";
import { modelById } from "../agents/catalog.ts";
import type { AskBody, MatchConfig, SeatConfig } from "../host/protocol.ts";
import type { MapKind } from "../engine/types.ts";
import type { Env } from "./env.ts";

export { MatchRoom } from "./room.ts";
export { Lobby } from "./lobby.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, error: string) => json({ error }, status);
const MAPS: MapKind[] = ["riverlands", "lakeland", "highlands"];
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
      if (req.method === "GET") return json(await lobby.list());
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
        const refused = await lobby.admit(ip);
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

interface CreateBody { seats?: unknown; map?: unknown; seed?: unknown; minutes?: unknown; passcode?: unknown }

function build(b: CreateBody): MatchConfig | null {
  if (!Array.isArray(b.seats) || b.seats.length < 2 || b.seats.length > 4) return null;
  const seats: SeatConfig[] = [];
  const names: string[] = [];
  for (const s of b.seats as Record<string, unknown>[]) {
    let base: string;
    if (s?.kind === "bot" && typeof s.persona === "string" && Object.hasOwn(PERSONAS, s.persona)) {
      const persona = s.persona as keyof typeof PERSONAS;
      seats.push({ kind: "bot", persona });
      base = PERSONAS[persona].name;
    } else if (s?.kind === "model" && typeof s.model === "string" && modelById(s.model)) {
      const effort = s.effort === "medium" || s.effort === "high" ? s.effort : "low";
      seats.push({ kind: "model", model: s.model, effort });
      base = modelById(s.model)!.label;
    } else if (s?.kind === "human") {
      seats.push({ kind: "human" });
      base = (typeof s.name === "string" && s.name.replace(/[^\p{L}\p{N} _.'-]/gu, "").trim().slice(0, 20)) || "Challenger";
    } else return null;
    let name = base;
    for (let n = 2; names.includes(name); n++) name = `${base} ${["", "", "II", "III", "IV"][n]}`;
    names.push(name);
  }
  const minutes = Math.max(4, Math.min(25, Number(b.minutes) || 12));
  const seed = Number.isFinite(Number(b.seed)) && b.seed !== "" && b.seed !== undefined ? Math.abs(Math.floor(Number(b.seed))) % 1_000_000 : crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const map = MAPS.includes(b.map as MapKind) ? (b.map as MapKind) : MAPS[seed % 3];
  const id = [...crypto.getRandomValues(new Uint8Array(10))].map((v) => "abcdefghijkmnpqrstuvwxyz23456789"[v % 32]).join("");
  return { id, createdAt: Date.now(), setup: { seed, map, timeLimit: minutes * 60, seats: names.map((name) => ({ name })) }, seats };
}
