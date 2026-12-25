import Anthropic from "@anthropic-ai/sdk";
import { SeatError, type Effort, type ModelEntry } from "./catalog.ts";

export interface Turn { role: "user" | "assistant"; content: string }
export interface Request { system: string; turns: Turn[]; effort: Effort; maxTokens: number; signal?: AbortSignal; onText?: (delta: string) => void }
export interface Reply { text: string; thinking: string; tokensIn: number; tokensOut: number }
export type Driver = (req: Request) => Promise<Reply>;

export interface Keys { ANTHROPIC_API_KEY?: string; OPENROUTER_API_KEY?: string; ANTHROPIC_BASE_URL?: string; OPENROUTER_BASE_URL?: string }

export const hasKey = (m: ModelEntry, k: Keys) => m.via !== "page" && !!(m.via === "anthropic" ? k.ANTHROPIC_API_KEY : k.OPENROUTER_API_KEY);


export function driverFor(m: ModelEntry, keys: Keys): Driver {
  if (!hasKey(m, keys)) throw new SeatError(`No API key is configured for ${m.maker}`);
  return m.via === "anthropic" ? anthropic(m, keys) : openrouter(m, keys);
}

function anthropic(m: ModelEntry, keys: Keys): Driver {
  const client = new Anthropic({ apiKey: keys.ANTHROPIC_API_KEY, baseURL: keys.ANTHROPIC_BASE_URL || undefined, maxRetries: 1 });
  return async ({ system, turns, effort, maxTokens, signal, onText }) => {
    try {
      // No server-side `fallbacks` here on purpose: a seat must be played by the model whose name is on it.
      const stream = client.messages.stream({
        model: m.id,
        max_tokens: maxTokens,
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort },
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: turns,
      }, { signal });
      if (onText) stream.on("text", onText);
      const msg = await stream.finalMessage();
      if (msg.stop_reason === "refusal") throw new SeatError("The model declined to answer");
      if (msg.stop_reason === "max_tokens") throw new SeatError("The answer ran past its length limit");
      let text = "", thinking = "";
      for (const b of msg.content) {
        if (b.type === "text") text += b.text;
        else if (b.type === "thinking") thinking += `${b.thinking}\n`;
      }
      const u = msg.usage;
      return { text, thinking: thinking.trim(), tokensIn: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), tokensOut: u.output_tokens };
    } catch (e) {
      if (e instanceof SeatError) throw e;
      if (e instanceof Anthropic.APIUserAbortError) throw new SeatError("Took too long and was cut off");
      if (e instanceof Anthropic.AuthenticationError) throw new SeatError("The Anthropic API key was rejected");
      if (e instanceof Anthropic.RateLimitError) throw new SeatError("Rate limited by the Anthropic API");
      if (e instanceof Anthropic.APIConnectionError) throw new SeatError("Could not reach the Anthropic API");
      if (e instanceof Anthropic.APIError) throw new SeatError(`The Anthropic API returned an error (${e.status ?? "unknown"})`);
      throw e;
    }
  };
}

interface ChatReply {
  choices?: { message?: { content?: string | null; reasoning?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function openrouter(m: ModelEntry, keys: Keys): Driver {
  const base = keys.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
  return async ({ system, turns, effort, maxTokens, signal, onText }) => {
    let res: Response;
    try {
      res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${keys.OPENROUTER_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ model: m.id, max_tokens: maxTokens, reasoning: { effort }, messages: [{ role: "system", content: system }, ...turns] }),
        signal,
      });
    } catch {
      throw new SeatError(signal?.aborted ? "Took too long and was cut off" : "Could not reach OpenRouter");
    }
    if (!res.ok) {
      await res.body?.cancel();
      // A free model has a limit by the minute and one by the day. Only the second is worth giving up over.
      if (m.free && res.status === 429 && Number(res.headers.get("x-ratelimit-reset")) - Date.now() > 5 * 60_000) throw new SeatError("Today's free moves are used up", true);
      if (m.free && res.status === 404) throw new SeatError("This free model is not offered right now", true);
      throw new SeatError(res.status === 401 ? "The OpenRouter key was rejected" : res.status === 429 ? "Rate limited by OpenRouter" : `OpenRouter returned an error (${res.status})`);
    }
    const j = (await res.json()) as ChatReply;
    const c = j.choices?.[0];
    if (!c?.message?.content) throw new SeatError("The model returned an empty answer");
    if (c.finish_reason === "length") throw new SeatError("The answer ran past its length limit");
    onText?.(c.message.content);
    return { text: c.message.content, thinking: c.message.reasoning ?? "", tokensIn: j.usage?.prompt_tokens ?? 0, tokensOut: j.usage?.completion_tokens ?? 0 };
  };
}
