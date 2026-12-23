import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runAgent } from "../src/agent/loop.js";
import { defineTool, type AgentTool } from "../src/agent/tool.js";
import { callTools, FakeModel, say, usage } from "./helpers/fake-model.js";

const SYSTEM = "You handle venue inquiries.";

function tool(name: string, run: (input: { room_id: string }) => unknown): AgentTool {
  return defineTool({
    name,
    description: `Test tool ${name}.`,
    schema: z.object({ room_id: z.string() }),
    run,
  });
}

function agent(model: FakeModel, tools: AgentTool[], extra: { maxSteps?: number } = {}) {
  return runAgent({
    client: model,
    model: "test-model",
    system: SYSTEM,
    tools,
    userMessage: "80 guests on 14 March, how much?",
    maxSteps: extra.maxSteps ?? 8,
  });
}

describe("runAgent — answering", () => {
  it("returns the model's text when it answers without any tool", async () => {
    const model = new FakeModel([say("Hello!")]);

    const result = await agent(model, []);

    expect(result.outcome).toBe("completed");
    expect(result.text).toBe("Hello!");
    expect(result.steps).toBe(1);
    expect(result.toolCalls).toEqual([]);
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]).toMatchObject({
      model: "test-model",
      system: SYSTEM,
      tools: [],
      messages: [{ role: "user", content: "80 guests on 14 March, how much?" }],
    });
  });

  it("sends the model the tools it may call", async () => {
    const model = new FakeModel([say("ok")]);

    await agent(model, [tool("get_price", () => "x")]);

    expect(model.requests[0]?.tools.map((t) => t.name)).toEqual(["get_price"]);
  });
});

describe("runAgent — tool use", () => {
  it("runs the requested tool and gives its result back to the model", async () => {
    const run = vi.fn(() => ({ total_pence: 120_000 }));
    const model = new FakeModel([
      callTools([{ id: "t1", name: "get_price", input: { room_id: "library" } }]),
      say("The Library costs £1,200."),
    ]);

    const result = await agent(model, [tool("get_price", run)]);

    expect(run).toHaveBeenCalledWith({ room_id: "library" });
    expect(result.outcome).toBe("completed");
    expect(result.text).toBe("The Library costs £1,200.");
    expect(result.steps).toBe(2);
    expect(model.requests[1]?.messages.slice(1)).toEqual([
      {
        role: "assistant",
        content: [{ type: "tool_use", id: "t1", name: "get_price", input: { room_id: "library" }, caller: { type: "direct" } }],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: '{"total_pence":120000}' }] },
    ]);
    expect(result.toolCalls).toEqual([
      { step: 1, toolUseId: "t1", name: "get_price", input: { room_id: "library" }, isError: false, result: '{"total_pence":120000}', durationMs: expect.any(Number) as number },
    ]);
  });

  it("answers parallel tool calls in ONE user message, in the order the model asked", async () => {
    const model = new FakeModel([
      callTools([
        { id: "a", name: "check_availability", input: { room_id: "library" } },
        { id: "b", name: "get_price", input: { room_id: "library" } },
      ]),
      say("done"),
    ]);

    await agent(model, [tool("check_availability", () => "free"), tool("get_price", () => "1200")]);

    const last = model.requests[1]?.messages.at(-1);
    expect(last?.role).toBe("user");
    expect(last?.content).toEqual([
      { type: "tool_result", tool_use_id: "a", content: "free" },
      { type: "tool_result", tool_use_id: "b", content: "1200" },
    ]);
  });

  it("runs the tools of one reply concurrently", async () => {
    let arrived = 0;
    let open!: () => void;
    const bothArrived = new Promise<void>((resolve) => {
      open = resolve;
    });
    // Each tool waits for the other: a sequential loop would hang here.
    const meet = async () => {
      arrived += 1;
      if (arrived === 2) open();
      await bothArrived;
      return "ok";
    };
    const model = new FakeModel([
      callTools([
        { id: "a", name: "one", input: { room_id: "x" } },
        { id: "b", name: "two", input: { room_id: "x" } },
      ]),
      say("done"),
    ]);

    const result = await agent(model, [tool("one", meet), tool("two", meet)]);

    expect(result.outcome).toBe("completed");
  }, 1000);

  it("returns only the text of the final reply, not what the model said before a tool call", async () => {
    const model = new FakeModel([
      callTools([{ id: "t1", name: "get_price", input: { room_id: "library" } }], { text: "Let me check." }),
      say("It costs £1,200."),
    ]);

    const result = await agent(model, [tool("get_price", () => "1200")]);

    expect(result.text).toBe("It costs £1,200.");
  });

  it("adds up token usage over all model calls", async () => {
    const model = new FakeModel([
      callTools([{ id: "t1", name: "get_price", input: { room_id: "library" } }], { usage: usage(1000, 50) }),
      say("done", usage(1500, 80)),
    ]);

    const result = await agent(model, [tool("get_price", () => "1200")]);

    expect(result.usage).toEqual({ inputTokens: 2500, outputTokens: 130, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });
});
