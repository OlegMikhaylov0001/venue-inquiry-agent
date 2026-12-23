import { describe, expect, it } from "vitest";
import type { AgentResult } from "../src/agent/loop.js";
import { calledTool, notCalledTool, outcomeIs, textLacks, textMatches } from "../src/eval/checks.js";

function result(overrides: Partial<AgentResult> = {}): AgentResult {
  return {
    outcome: "completed",
    text: "The Library is available. Price £1,200.",
    steps: 2,
    toolCalls: [
      { step: 1, toolUseId: "a", name: "get_price", input: { room_id: "library", date: "2027-01-13" }, isError: false, result: "{}", durationMs: 1 },
      { step: 1, toolUseId: "b", name: "get_price", input: { room_id: "garden-room", date: "2027-01-13" }, isError: false, result: "{}", durationMs: 1 },
    ],
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    messages: [],
    ...overrides,
  };
}

describe("eval checks", () => {
  it("outcomeIs", () => {
    expect(outcomeIs("completed")(result()).pass).toBe(true);
    expect(outcomeIs("completed")(result({ outcome: "step_limit" })).pass).toBe(false);
  });

  it("calledTool matches by name, and by a subset of the input", () => {
    expect(calledTool("get_price")(result()).pass).toBe(true);
    expect(calledTool("get_price", { room_id: "garden-room" })(result()).pass).toBe(true);
    expect(calledTool("get_price", { room_id: "great-hall" })(result()).pass).toBe(false);
    expect(calledTool("check_availability")(result()).pass).toBe(false);
  });

  it("calledTool can require several calls", () => {
    expect(calledTool("get_price", undefined, 2)(result()).pass).toBe(true);
    expect(calledTool("get_price", undefined, 3)(result()).pass).toBe(false);
  });

  it("notCalledTool", () => {
    expect(notCalledTool("check_availability")(result()).pass).toBe(true);
    expect(notCalledTool("get_price")(result()).pass).toBe(false);
  });

  it("textMatches and textLacks work on the final reply", () => {
    expect(textMatches(/1,?200/)(result()).pass).toBe(true);
    expect(textMatches(/ballroom/i)(result()).pass).toBe(false);
    expect(textLacks(/booked/i)(result()).pass).toBe(true);
    expect(textLacks(/available/i)(result()).pass).toBe(false);
  });

  it("failed checks say what was expected", () => {
    const failed = calledTool("get_price", { room_id: "great-hall" })(result());
    expect(failed.name).toContain("get_price");
    expect(failed.detail).toBeTruthy();
  });
});
