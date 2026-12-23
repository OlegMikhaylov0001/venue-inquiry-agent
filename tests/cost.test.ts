import { describe, expect, it } from "vitest";
import { estimateCostUsd } from "../src/agent/cost.js";

const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe("estimateCostUsd", () => {
  it("prices a known Claude model per million tokens", () => {
    expect(estimateCostUsd(usage, "claude-sonnet-5-5")).toBeCloseTo(12, 5); // 2 + 10
    expect(estimateCostUsd(usage, "claude-opus-5-5")).toBeCloseTo(24, 5); // 4 + 20
  });

  it("charges cache reads at a tenth and cache writes at 1.25x of the input price", () => {
    const cached = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 };
    expect(estimateCostUsd(cached, "claude-sonnet-5-5")).toBeCloseTo(0.2 + 2.5, 5);
  });

  it("returns null for a model without a known price (e.g. the free Gemini tier)", () => {
    expect(estimateCostUsd(usage, "gemini-3.5-flash-lite")).toBeNull();
  });
});
