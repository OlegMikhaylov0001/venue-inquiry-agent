import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL, resolveModel } from "../src/agent/config.js";

describe("resolveModel", () => {
  it("defaults to the most capable current model", () => {
    expect(DEFAULT_MODEL).toBe("claude-opus-5-5");
    expect(resolveModel({})).toBe("claude-opus-5-5");
  });

  it("lets AGENT_MODEL pick a cheaper model for day-to-day runs", () => {
    expect(resolveModel({ AGENT_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
  });

  it("ignores a blank AGENT_MODEL", () => {
    expect(resolveModel({ AGENT_MODEL: "  " })).toBe(DEFAULT_MODEL);
  });
});
