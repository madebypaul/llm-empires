/**
 * Models that can take a seat. Claude is called through the Anthropic API; everyone else goes
 * through OpenRouter, so one key covers all of them. Prices are dollars per million tokens.
 */
export interface ModelEntry {
  id: string;
  label: string;
  maker: string;
  via: "anthropic" | "openrouter" | "page";
  inPrice: number;
  outPrice: number;
  /** Usual time between two decisions, when it differs from GAP_MS. */
  gapMs?: number;
  /** Costs nothing to call. Anybody may send it into battle, within what the provider gives away in a day. */
  free?: boolean;
}

export const MODELS: ModelEntry[] = [
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", maker: "Anthropic", via: "anthropic", inPrice: 4, outPrice: 20 },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", maker: "Anthropic", via: "anthropic", inPrice: 8, outPrice: 40 },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", maker: "Anthropic", via: "anthropic", inPrice: 2, outPrice: 10 },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", maker: "Anthropic", via: "anthropic", inPrice: 0.1, outPrice: 0.5 },
  { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", maker: "OpenAI", via: "openrouter", inPrice: 8, outPrice: 40 },
  { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol", maker: "OpenAI", via: "openrouter", inPrice: 2, outPrice: 10 },
  { id: "google/gemini-4-carbon", label: "Gemini 4 Carbon", maker: "Google", via: "openrouter", inPrice: 4, outPrice: 20 },
  { id: "google/gemini-helium", label: "Gemini Helium", maker: "Google", via: "openrouter", inPrice: 1.5, outPrice: 7.5 },
  { id: "x-ai/grok-4.7", label: "Grok 4.7", maker: "SpaceXSI", via: "openrouter", inPrice: 2, outPrice: 6 },
  { id: "deepseek/deepseek-v4.1-flash-1214", label: "DeepSeek V4.1 Flash", maker: "DeepSeek", via: "openrouter", inPrice: 0.013, outPrice: 0.21 },
  { id: "moonshotai/kimi-k3.1-pro", label: "Kimi K3.1 Pro", maker: "Moonshot AI", via: "openrouter", inPrice: 0.3, outPrice: 8 },
  { id: "qwen/qwen4-max", label: "Qwen4 Max", maker: "Qwen", via: "openrouter", inPrice: 1.43, outPrice: 4.28 },
  { id: "z-ai/glm-5.4", label: "GLM 5.4", maker: "Z.ai", via: "openrouter", inPrice: 1.4, outPrice: 4.4 },
];

/** Time between two moves of a free model: always this, whatever happens, so that no seat gets more moves than another. */
export const FREE_GAP_MS = 30_000;
/**
 * Open models that cost nothing, for people who bring none of their own. Their ids end in ":free";
 * the plain id is the same model at a price, and must never stand here.
 */
export const FREE: ModelEntry[] = [
  { id: "z-ai/glm-5.3:free", label: "GLM 5.3", maker: "Z.ai" },
  { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra", maker: "NVIDIA" },
  { id: "nvidia/nemotron-3.5-lightning:free", label: "Nemotron 3.5 Lightning", maker: "NVIDIA" },
  { id: "google/gemma-4-26b-a4b-it:free", label: "Gemma 4 26B", maker: "Google" },
].map((m) => ({ ...m, via: "openrouter", inPrice: 0, outPrice: 0, gapMs: FREE_GAP_MS, free: true }));
/** What a free model calls its empire when nobody named it. */
export const houseOf = (m: ModelEntry) => `House ${m.label.split(" ")[0]}`;
export const freeById = (id: unknown) => FREE.find((m) => m.id === id);
/** Free models in one battle, and in all battles at once. The second keeps clear of the provider's 20 calls a minute. */
export const FREE_PER_BATTLE = 4, FREE_AT_ONCE = 8;

/**
 * Claude, called by the page itself through the viewer's own account, where the page is hosted
 * somewhere that offers it. The host picks the exact model, so the seat claims no version. It
 * thinks half as often as a server seat to go easy on the viewer's usage.
 */
export const PAGE_CLAUDE: ModelEntry = { id: "claude", label: "Claude", maker: "Anthropic", via: "page", inPrice: 0, outPrice: 0, gapMs: 30_000 };

export const modelById = (id: string) => [...MODELS, ...FREE, PAGE_CLAUDE].find((m) => m.id === id);

export type Effort = "low" | "medium" | "high";

/** Usual time from one report to the next. */
export const GAP_MS = 15_000;
/** The same when something needs an answer: an attack, counsel, a letter, an offer, a plan that fired. */
export const ALERT_GAP_MS = 5000;
/** Hard ceiling on decisions per seat, so a match can never run up an open-ended bill. */
export const maxDecisions = (minutes: number, entry?: Pick<ModelEntry, "gapMs">) => Math.ceil((minutes * 60_000) / (entry?.gapMs ?? GAP_MS));
export const DECISION_TIMEOUT_MS = 90_000;

/** A reason a seat could not answer, in words fit for spectators. `final` means asking again is no use. */
export class SeatError extends Error {
  constructor(message: string, readonly final = false) { super(message); }
}
