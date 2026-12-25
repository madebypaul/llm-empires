import { defineConfig } from "vitest/config";

// The engine, agents and match host run in plain Node; no Worker runtime is needed to test them.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
