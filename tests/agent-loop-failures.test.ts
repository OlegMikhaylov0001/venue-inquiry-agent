import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runAgent } from "../src/agent/loop.js";
import { defineTool, ToolError, type AgentTool } from "../src/agent/tool.js";
import { callTools, FakeModel, say, stopWith } from "./helpers/fake-model.js";

function tool(name: string, run: (input: { room_id: string }) => unknown): AgentTool {
  return defineTool({
    name,
    description: `Test tool ${name}.`,
    schema: z.object({ room_id: z.string().min(1) }),
    run,
  });
}

function agent(model: FakeModel, tools: AgentTool[], maxSteps = 8) {
  return runAgent({
    client: model,
    model: "test-model",
    system: "You handle venue inquiries.",
    tools,
    userMessage: "Hello",
    maxSteps,
  });
}

const call = (id: string, name: string, input: unknown = { room_id: "library" }) => ({ id, name, input });

/** The tool_result blocks the model was shown on its second request. */
function resultsSeenByModel(model: FakeModel) {
  const last = model.requests[1]?.messages.at(-1);
  return Array.isArray(last?.content) ? last.content : [];
}

describe("runAgent — tool failures are given to the model, not thrown", () => {
  it("returns a ToolError's message as an error result and lets the model continue", async () => {
    const model = new FakeModel([
      callTools([call("t1", "get_price")]),
      say("The date is in the past — which date did you mean?"),
    ]);
    const failing = tool("get_price", () => {
      throw new ToolError("Date is in the past. Ask the client for a future date.");
    });

    const result = await agent(model, [failing]);

    expect(result.outcome).toBe("completed");
    expect(resultsSeenByModel(model)).toEqual([
      { type: "tool_result", tool_use_id: "t1", is_error: true, content: "Date is in the past. Ask the client for a future date." },
    ]);
    expect(result.toolCalls[0]).toMatchObject({ isError: true, result: "Date is in the past. Ask the client for a future date." });
  });

  it("tells the model only a generic message about an unexpected error, and records its class", async () => {
    const model = new FakeModel([callTools([call("t1", "find_contact")]), say("Sorry, I could not look that up.")]);
    const crashing = tool("find_contact", () => {
      throw new TypeError("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2");
    });

    const result = await agent(model, [crashing]);

    const seen = JSON.stringify(resultsSeenByModel(model));
    expect(seen).toContain('"is_error":true');
    expect(seen).not.toMatch(/hunter2|ECONNREFUSED|10\.0\.0\.5/);
    expect(result.toolCalls[0]).toMatchObject({ isError: true, errorName: "TypeError" });
    expect(result.toolCalls[0]?.result).not.toMatch(/hunter2/);
  });

  it("answers a call to an unknown tool with an error that lists the real tools", async () => {
    const model = new FakeModel([callTools([call("t1", "delete_everything")]), say("ok")]);

    const result = await agent(model, [tool("get_price", () => "1")]);

    const [block] = resultsSeenByModel(model);
    expect(block).toMatchObject({ tool_use_id: "t1", is_error: true });
    expect(JSON.stringify(block)).toMatch(/delete_everything/);
    expect(JSON.stringify(block)).toMatch(/get_price/);
    expect(result.outcome).toBe("completed");
  });

  it("does not run a tool whose input fails validation, and says which field was wrong", async () => {
    const run = vi.fn(() => "x");
    const model = new FakeModel([callTools([call("t1", "get_price", { room_id: "" })]), say("ok")]);

    await agent(model, [tool("get_price", run)]);

    expect(run).not.toHaveBeenCalled();
    const [block] = resultsSeenByModel(model);
    expect(block).toMatchObject({ is_error: true });
    expect(JSON.stringify(block)).toMatch(/room_id/);
  });

  it("still answers every call of a parallel batch when one of them fails", async () => {
    const model = new FakeModel([callTools([call("a", "ok_tool"), call("b", "bad_tool")]), say("done")]);
    const bad = tool("bad_tool", () => {
      throw new ToolError("nope");
    });

    await agent(model, [tool("ok_tool", () => "fine"), bad]);

    expect(resultsSeenByModel(model)).toEqual([
      { type: "tool_result", tool_use_id: "a", content: "fine" },
      { type: "tool_result", tool_use_id: "b", is_error: true, content: "nope" },
    ]);
  });
});

describe("runAgent — limits and stop reasons", () => {
  it("stops at the step limit without running tools the model asked for on its last step", async () => {
    const run = vi.fn(() => "1");
    const model = new FakeModel([callTools([call("t1", "get_price")]), callTools([call("t2", "get_price")])]);

    const result = await agent(model, [tool("get_price", run)], 2);

    expect(result.outcome).toBe("step_limit");
    expect(result.steps).toBe(2);
    expect(model.requests).toHaveLength(2);
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.text).toBe("");
  });

  it("reports a reply cut off by max_tokens", async () => {
    const result = await agent(new FakeModel([stopWith("max_tokens", [{ type: "text", text: "The price is", citations: null }])]), []);

    expect(result.outcome).toBe("truncated");
    expect(result.text).toBe("The price is");
  });

  it("reports a refusal", async () => {
    const result = await agent(new FakeModel([stopWith("refusal")]), []);

    expect(result.outcome).toBe("refused");
  });

  it("treats a stop reason it does not handle as unexpected, instead of looping or guessing", async () => {
    for (const reason of ["pause_turn", "stop_sequence", "model_context_window_exceeded", null] as const) {
      const result = await agent(new FakeModel([stopWith(reason)]), []);
      expect(result.outcome, String(reason)).toBe("unexpected_stop");
    }
  });

  it("treats stop_reason tool_use with no tool_use block as unexpected", async () => {
    const result = await agent(new FakeModel([stopWith("tool_use")]), []);

    expect(result.outcome).toBe("unexpected_stop");
  });

  it("lets an error from the model client propagate", async () => {
    const empty = new FakeModel([]); // script exhausted -> the client rejects

    await expect(agent(empty, [])).rejects.toThrow(/script exhausted/);
  });

  it("refuses to run with fewer than one step", async () => {
    await expect(agent(new FakeModel([say("x")]), [], 0)).rejects.toThrow(RangeError);
  });
});
