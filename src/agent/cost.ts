// Cost estimates from token usage. Prices are USD per million tokens (checked
// 2026-11; re-check against the pricing page before quoting them).
import type { Usage } from "./types.js";

interface Price {
  input: number;
  output: number;
}

const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

const CACHE_READ_FACTOR = 0.1;
const CACHE_WRITE_FACTOR = 1.25;

/** USD for this usage, or null when the model has no known price (e.g. the free Gemini tier). */
export function estimateCostUsd(usage: Usage, model: string): number | null {
  const price = PRICES[model];
  if (!price) return null;
  const perToken = (usdPerMillion: number) => usdPerMillion / 1_000_000;
  return (
    usage.inputTokens * perToken(price.input) +
    usage.outputTokens * perToken(price.output) +
    usage.cacheReadTokens * perToken(price.input) * CACHE_READ_FACTOR +
    usage.cacheWriteTokens * perToken(price.input) * CACHE_WRITE_FACTOR
  );
}
