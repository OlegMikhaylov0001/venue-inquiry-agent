// Gemini adapter for ModelClient: a free-tier backend for debugging the agent.
// Final evals and the demo run on the Anthropic adapter. Plain fetch against the
// REST API, so there is no extra dependency and tests inject a fake fetch.
import type Anthropic from "@anthropic-ai/sdk";
import type { ModelClient, ModelReply, ModelRequest, Usage } from "./types.js";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export function resolveGeminiModel(env: Record<string, string | undefined>): string {
  const override = env.GEMINI_MODEL?.trim();
  return override ? override : DEFAULT_GEMINI_MODEL;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: unknown };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

export interface GeminiRequestBody {
  systemInstruction: { parts: { text: string }[] };
  contents: GeminiContent[];
  tools?: { functionDeclarations: { name: string; description: string | undefined; parametersJsonSchema: unknown }[] }[];
  generationConfig: { maxOutputTokens: number; thinkingConfig?: { includeThoughts: boolean; thinkingBudget: number } };
}

export interface GeminiResponse {
  candidates?: { content?: { role?: string; parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  };
}

/** Gemini has no tool-call ids; results are matched by function name, so remember id -> name. */
function toolNamesById(messages: Anthropic.MessageParam[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const message of messages) {
    if (typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type === "tool_use") names.set(block.id, block.name);
    }
  }
  return names;
}

function resultText(content: Anthropic.ToolResultBlockParam["content"]): string {
  if (typeof content === "string") return content;
  return (content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("");
}

function readSignature(block: Anthropic.ToolUseBlockParam): { thoughtSignature?: string } {
  const signature = (block as { thoughtSignature?: unknown }).thoughtSignature;
  return typeof signature === "string" ? { thoughtSignature: signature } : {};
}

function toParts(message: Anthropic.MessageParam, names: Map<string, string>): GeminiPart[] {
  if (typeof message.content === "string") return [{ text: message.content }];
  const parts: GeminiPart[] = [];
  for (const block of message.content) {
    if (block.type === "text") {
      parts.push({ text: block.text });
    } else if (block.type === "tool_use") {
      parts.push({ functionCall: { name: block.name, args: block.input }, ...readSignature(block) });
    } else if (block.type === "tool_result") {
      const name = names.get(block.tool_use_id);
      if (!name) throw new Error(`tool_result refers to unknown tool call ${block.tool_use_id}`);
      const text = resultText(block.content);
      parts.push({ functionResponse: { name, response: block.is_error ? { error: text } : { result: text } } });
    }
  }
  return parts;
}

export interface GeminiRequestOptions {
  /** Ask for thought summaries, returned as thinking blocks (for eval debugging). */
  includeThoughts?: boolean;
}

export function toGeminiRequest(request: ModelRequest, options: GeminiRequestOptions = {}): GeminiRequestBody {
  const names = toolNamesById(request.messages);
  const body: GeminiRequestBody = {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: request.messages.map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: toParts(message, names),
    })),
    generationConfig: {
      maxOutputTokens: request.maxTokens,
      ...(options.includeThoughts ? { thinkingConfig: { includeThoughts: true, thinkingBudget: THOUGHT_BUDGET } } : {}),
    },
  };
  if (request.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parametersJsonSchema: tool.input_schema,
        })),
      },
    ];
  }
  return body;
}

const REFUSAL_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"]);

function mapFinishReason(finishReason: string | undefined, hasToolCalls: boolean): Anthropic.StopReason | null {
  if (hasToolCalls) return "tool_use";
  if (finishReason === "STOP") return "end_turn";
  if (finishReason === "MAX_TOKENS") return "max_tokens";
  if (finishReason && REFUSAL_REASONS.has(finishReason)) return "refusal";
  return null;
}

function toUsage(metadata: GeminiResponse["usageMetadata"]): Usage {
  const cached = metadata?.cachedContentTokenCount ?? 0;
  return {
    inputTokens: Math.max(0, (metadata?.promptTokenCount ?? 0) - cached),
    outputTokens: (metadata?.candidatesTokenCount ?? 0) + (metadata?.thoughtsTokenCount ?? 0),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

function toBlock(part: GeminiPart): Anthropic.ContentBlock | null {
  if (part.functionCall) {
    return {
      type: "tool_use",
      id: `gemini-${crypto.randomUUID()}`,
      name: part.functionCall.name,
      input: part.functionCall.args ?? {},
      caller: { type: "direct" },
      // Not an Anthropic field: Gemini requires its thought signature echoed back with the call.
      ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
    };
  }
  if (part.text && part.thought) return { type: "thinking", thinking: part.text, signature: "" };
  if (part.text) return { type: "text", text: part.text, citations: null };
  return null;
}

export function fromGeminiResponse(response: GeminiResponse): ModelReply {
  const usage = toUsage(response.usageMetadata);
  const candidate = response.candidates?.[0];
  if (!candidate) {
    return { content: [], stopReason: response.promptFeedback?.blockReason ? "refusal" : null, usage };
  }
  const content = (candidate.content?.parts ?? []).map(toBlock).filter((block) => block !== null);
  const hasToolCalls = content.some((block) => block.type === "tool_use");
  return { content, stopReason: mapFinishReason(candidate.finishReason, hasToolCalls), usage };
}

function errorMessage(body: unknown): string {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" ? message : "no error message";
}

export interface GeminiClientOptions extends GeminiRequestOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  /** Extra attempts after a transient failure (429, 500, 503). Default 4. */
  maxRetries?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** Without an explicit budget Gemini skips thinking on simple prompts, so there is nothing to show. */
const THOUGHT_BUDGET = 1024;
const RETRYABLE = new Set([429, 500, 503]);
const BASE_DELAY_MS = 2000;

export function createGeminiClient(options: GeminiClientOptions): ModelClient {
  const apiKey = options.apiKey.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is empty. Put your Google AI Studio key in .env.");
  const doFetch = options.fetchImpl ?? fetch;
  const maxRetries = options.maxRetries ?? 4;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  return {
    async createMessage(request) {
      const init = {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(toGeminiRequest(request, { includeThoughts: options.includeThoughts === true })),
      };
      for (let attempt = 0; ; attempt++) {
        const response = await doFetch(`${BASE_URL}/models/${request.model}:generateContent`, init);
        const body: unknown = await response.json().catch(() => null);
        if (response.ok) return fromGeminiResponse(body as GeminiResponse);
        if (!RETRYABLE.has(response.status) || attempt >= maxRetries) {
          throw new Error(`Gemini API ${String(response.status)}: ${errorMessage(body)}`);
        }
        await sleep(BASE_DELAY_MS * 2 ** attempt);
      }
    },
  };
}
