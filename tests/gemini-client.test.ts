import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import {
  createGeminiClient,
  fromGeminiResponse,
  resolveGeminiModel,
  toGeminiRequest,
} from "../src/agent/gemini-client.js";
import type { ModelRequest } from "../src/agent/types.js";

const tool: Anthropic.Tool = {
  name: "get_price",
  description: "Price for a room on a date.",
  input_schema: { type: "object", properties: { room: { type: "string" } }, required: ["room"], additionalProperties: false },
};

function request(messages: Anthropic.MessageParam[]): ModelRequest {
  return { model: "gemini-test", maxTokens: 500, system: "You are a venue assistant.", tools: [tool], messages };
}

describe("toGeminiRequest", () => {
  it("maps system, tools and token limit", () => {
    const body = toGeminiRequest(request([{ role: "user", content: "Is the library free?" }]));
    expect(body.systemInstruction).toEqual({ parts: [{ text: "You are a venue assistant." }] });
    expect(body.generationConfig).toEqual({ maxOutputTokens: 500 });
    expect(body.tools).toEqual([
      { functionDeclarations: [{ name: "get_price", description: tool.description, parametersJsonSchema: tool.input_schema }] },
    ]);
    expect(body.contents).toEqual([{ role: "user", parts: [{ text: "Is the library free?" }] }]);
  });

  it("asks for thought summaries only when requested", () => {
    const plain = toGeminiRequest(request([{ role: "user", content: "hi" }]));
    expect(plain.generationConfig).toEqual({ maxOutputTokens: 500 });
    const withThoughts = toGeminiRequest(request([{ role: "user", content: "hi" }]), { includeThoughts: true });
    expect(withThoughts.generationConfig).toEqual({ maxOutputTokens: 500, thinkingConfig: { includeThoughts: true, thinkingBudget: 1024 } });
  });

  it("omits tools when there are none", () => {
    const body = toGeminiRequest({ ...request([{ role: "user", content: "hi" }]), tools: [] });
    expect(body.tools).toBeUndefined();
  });

  it("maps a tool round trip: assistant call becomes model functionCall, result becomes functionResponse by name", () => {
    const body = toGeminiRequest(
      request([
        { role: "user", content: "price?" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Checking." },
            { type: "tool_use", id: "t1", name: "get_price", input: { room: "library" } },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "t1", content: '{"pence":5000}' },
          ],
        },
      ]),
    );
    expect(body.contents[1]).toEqual({
      role: "model",
      parts: [{ text: "Checking." }, { functionCall: { name: "get_price", args: { room: "library" } } }],
    });
    expect(body.contents[2]).toEqual({
      role: "user",
      parts: [{ functionResponse: { name: "get_price", response: { result: '{"pence":5000}' } } }],
    });
  });

  it("marks failed tool results as errors", () => {
    const body = toGeminiRequest(
      request([
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "get_price", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "Unknown room", is_error: true }] },
      ]),
    );
    expect(body.contents[1]?.parts).toEqual([{ functionResponse: { name: "get_price", response: { error: "Unknown room" } } }]);
  });

  it("keeps parallel results together in one user message", () => {
    const body = toGeminiRequest(
      request([
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "a", name: "get_price", input: { room: "x" } },
            { type: "tool_use", id: "b", name: "get_price", input: { room: "y" } },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "a", content: "1" },
            { type: "tool_result", tool_use_id: "b", content: "2" },
          ],
        },
      ]),
    );
    expect(body.contents).toHaveLength(2);
    expect(body.contents[1]?.parts).toHaveLength(2);
  });

  it("throws on a tool result whose call is unknown", () => {
    expect(() =>
      toGeminiRequest(request([{ role: "user", content: [{ type: "tool_result", tool_use_id: "ghost", content: "x" }] }])),
    ).toThrow(/ghost/);
  });
});

describe("fromGeminiResponse", () => {
  it("reads a text answer and usage (cached tokens are not double counted)", () => {
    const reply = fromGeminiResponse({
      candidates: [{ content: { role: "model", parts: [{ text: "Yes, free." }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 5, cachedContentTokenCount: 40 },
    });
    expect(reply.stopReason).toBe("end_turn");
    expect(reply.content).toMatchObject([{ type: "text", text: "Yes, free." }]);
    expect(reply.usage).toEqual({ inputTokens: 60, outputTokens: 15, cacheReadTokens: 40, cacheWriteTokens: 0 });
  });

  it("turns function calls into tool_use blocks with unique ids and stop_reason tool_use", () => {
    const reply = fromGeminiResponse({
      candidates: [
        {
          content: {
            role: "model",
            parts: [
              { functionCall: { name: "get_price", args: { room: "a" } }, thoughtSignature: "sig" },
              { functionCall: { name: "get_price", args: { room: "b" } } },
            ],
          },
          finishReason: "STOP",
        },
      ],
    });
    expect(reply.stopReason).toBe("tool_use");
    const [first, second] = reply.content as Anthropic.ToolUseBlock[];
    expect(first).toMatchObject({ type: "tool_use", name: "get_price", input: { room: "a" } });
    expect(first?.id).not.toBe(second?.id);
  });

  it("round-trips the thought signature so Gemini accepts the next request", () => {
    const reply = fromGeminiResponse({
      candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "get_price", args: {} }, thoughtSignature: "sig" }] }, finishReason: "STOP" }],
    });
    const body = toGeminiRequest(request([{ role: "assistant", content: reply.content }]));
    expect(body.contents[0]?.parts[0]).toMatchObject({ functionCall: { name: "get_price" }, thoughtSignature: "sig" });
  });

  it("keeps thought summaries as thinking blocks, separate from the visible text", () => {
    const reply = fromGeminiResponse({
      candidates: [{ content: { role: "model", parts: [{ text: "hmm", thought: true }, { text: "Answer" }] }, finishReason: "STOP" }],
    });
    expect(reply.content).toMatchObject([{ type: "thinking", thinking: "hmm" }, { type: "text", text: "Answer" }]);
  });

  it("does not send thinking blocks back to Gemini", () => {
    const body = toGeminiRequest(
      request([{ role: "assistant", content: [{ type: "thinking", thinking: "hmm", signature: "" }, { type: "text", text: "Answer" }] }]),
    );
    expect(body.contents[0]?.parts).toEqual([{ text: "Answer" }]);
  });

  it("maps finish reasons", () => {
    const withReason = (finishReason: string) =>
      fromGeminiResponse({ candidates: [{ content: { role: "model", parts: [{ text: "x" }] }, finishReason }] }).stopReason;
    expect(withReason("MAX_TOKENS")).toBe("max_tokens");
    expect(withReason("SAFETY")).toBe("refusal");
    expect(withReason("PROHIBITED_CONTENT")).toBe("refusal");
    expect(withReason("MALFORMED_FUNCTION_CALL")).toBeNull();
  });

  it("treats a blocked prompt (no candidates) as a refusal", () => {
    const reply = fromGeminiResponse({ promptFeedback: { blockReason: "SAFETY" } });
    expect(reply.stopReason).toBe("refusal");
    expect(reply.content).toEqual([]);
  });
});

describe("createGeminiClient", () => {
  const ok = { candidates: [{ content: { role: "model", parts: [{ text: "hi" }] }, finishReason: "STOP" }] };

  it("posts to the model endpoint with the key in a header, not the URL", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createGeminiClient({
      apiKey: "secret-key",
      fetchImpl: (url, init) => {
        calls.push({ url: url instanceof Request ? url.url : url.toString(), init: init ?? {} });
        return Promise.resolve(new Response(JSON.stringify(ok), { status: 200 }));
      },
    });
    const reply = await client.createMessage(request([{ role: "user", content: "hi" }]));
    expect(reply.stopReason).toBe("end_turn");
    expect(calls[0]?.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
    expect(calls[0]?.url).not.toContain("secret-key");
    expect((calls[0]?.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
  });

  it("reports API errors with status and message, without the key", async () => {
    const client = createGeminiClient({
      apiKey: "secret-key",
      maxRetries: 0,
      fetchImpl: () =>
        Promise.resolve(new Response(JSON.stringify({ error: { code: 429, message: "Quota exceeded" } }), { status: 429 })),
    });
    const failure = client.createMessage(request([{ role: "user", content: "hi" }]));
    await expect(failure).rejects.toThrow(/429.*Quota exceeded/);
    await expect(failure).rejects.not.toThrow(/secret-key/);
  });

  it("retries transient 503 and 429 with backoff, then succeeds", async () => {
    const statuses = [503, 429, 200];
    const waits: number[] = [];
    const client = createGeminiClient({
      apiKey: "k",
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      fetchImpl: () => {
        const status = statuses.shift() ?? 200;
        const body = status === 200 ? ok : { error: { message: "busy" } };
        return Promise.resolve(new Response(JSON.stringify(body), { status }));
      },
    });
    const reply = await client.createMessage(request([{ role: "user", content: "hi" }]));
    expect(reply.stopReason).toBe("end_turn");
    expect(waits).toHaveLength(2);
    expect(waits[1]).toBeGreaterThan(waits[0] ?? 0);
  });

  it("gives up after the retry budget and reports the last error", async () => {
    let calls = 0;
    const client = createGeminiClient({
      apiKey: "k",
      maxRetries: 2,
      sleep: () => Promise.resolve(),
      fetchImpl: () => {
        calls++;
        return Promise.resolve(new Response(JSON.stringify({ error: { message: "busy" } }), { status: 503 }));
      },
    });
    await expect(client.createMessage(request([{ role: "user", content: "hi" }]))).rejects.toThrow(/503.*busy/);
    expect(calls).toBe(3);
  });

  it("does not retry client errors such as 400", async () => {
    let calls = 0;
    const client = createGeminiClient({
      apiKey: "k",
      sleep: () => Promise.resolve(),
      fetchImpl: () => {
        calls++;
        return Promise.resolve(new Response(JSON.stringify({ error: { message: "bad schema" } }), { status: 400 }));
      },
    });
    await expect(client.createMessage(request([{ role: "user", content: "hi" }]))).rejects.toThrow(/400/);
    expect(calls).toBe(1);
  });

  it("refuses to build without a key", () => {
    expect(() => createGeminiClient({ apiKey: "  " })).toThrow(/GEMINI_API_KEY/);
  });
});

describe("resolveGeminiModel", () => {
  it("uses GEMINI_MODEL, ignoring blanks", () => {
    expect(resolveGeminiModel({ GEMINI_MODEL: "gemini-x" })).toBe("gemini-x");
    expect(resolveGeminiModel({ GEMINI_MODEL: " " })).toBe("gemini-3.5-flash-lite");
  });
});
