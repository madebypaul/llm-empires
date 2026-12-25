/**
 * Models that can take a seat. Claude is called through the Anthropic API; everyone else goes
 * through OpenRouter, so one key covers all of them. Prices are dollars per million tokens.
 */
export interface ModelEntry {
  id: string;
  label: string;
  maker: string;
  via: "anthropic" | "openrouter";
  inPrice: number;
  outPrice: number;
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

export const modelById = (id: string) => MODELS.find((m) => m.id === id);

export type Effort = "low" | "medium" | "high";

/** Hard ceilings per seat, so a match can never run up an open-ended bill. */
export const MAX_DECISIONS = 110;
export const MIN_GAP_MS = 4000;
export const DECISION_TIMEOUT_MS = 90_000;

/** A reason a seat could not answer, in words fit for spectators. */
export class SeatError extends Error {}
