import type { ModelEntry } from "../agents/catalog.ts";
import { hasKey } from "../agents/drivers.ts";
import type { Env } from "./env.ts";

export { MODELS } from "../agents/catalog.ts";
export const hasKeyFor = (m: ModelEntry, env: Env) => hasKey(m, env);
