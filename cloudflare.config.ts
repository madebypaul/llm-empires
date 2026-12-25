import { bindings, defineConfig, exports } from "cf/config";

/**
 * All optional: a missing key only means that maker's models cannot be seated. Declared secrets are
 * demanded at deploy, so they are declared for local development alone, where .dev.vars supplies them.
 */
const OPTIONAL = ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "ARENA_PASSCODE", "OPEN_ARENA", "DAILY_QUESTIONS", "AUTOPLAY", "MATCH_HOURS", "ANTHROPIC_BASE_URL", "OPENROUTER_BASE_URL"];

export default defineConfig((ctx) => ({
  worker: {
    name: "llm-empires",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/worker/index.ts",
    observability: { enabled: true },
    assets: { notFoundHandling: "single-page-application", runWorkerFirst: ["/api/*", "/mcp"] },
    env: {
      MATCH: bindings.durableObject({ worker: "llm-empires", exportName: "MatchRoom" }),
      LOBBY: bindings.durableObject({ worker: "llm-empires", exportName: "Lobby" }),
      ...(ctx.mode === "development" ? Object.fromEntries(OPTIONAL.map((name) => [name, bindings.secret()])) : {}),
    },
    // One object per match, and one that keeps the notice board.
    exports: { MatchRoom: exports.durableObject({ storage: "sqlite" }), Lobby: exports.durableObject({ storage: "sqlite" }) },
  },
}));
