// Test-only: a scripted stand-in for the model. No network, no cost.
import type Anthropic from "@anthropic-ai/sdk";
import type { ModelClient, ModelReply, ModelRequest, Usage } from "../../src/agent/types.js";

export function usage(inputTokens = 100, outputTokens = 20): Usage {
  return { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

/** The model answers in text and stops. */
export function say(text: string, u: Usage = usage()): ModelReply {
  return { content: [{ type: "text", text, citations: null }], stopReason: "end_turn", usage: u };
}

export interface PlannedCall {
  id: string;
  name: string;
  input: unknown;
}

/** The model asks for one or more tools, optionally with some text before them. */
export function callTools(calls: PlannedCall[], options: { text?: string; usage?: Usage } = {}): ModelReply {
  const content: Anthropic.ContentBlock[] = [];
  if (options.text) content.push({ type: "text", text: options.text, citations: null });
  for (const call of calls) {
    content.push({ type: "tool_use", id: call.id, name: call.name, input: call.input, caller: { type: "direct" } });
  }
  return { content, stopReason: "tool_use", usage: options.usage ?? usage() };
}

/** A reply that ended for some other reason (max_tokens, refusal, ...). */
export function stopWith(stopReason: Anthropic.StopReason | null, content: Anthropic.ContentBlock[] = []): ModelReply {
  return { content, stopReason, usage: usage() };
}

/** Replies come back in order; asking for more than the script holds is a test bug, so it throws. */
export class FakeModel implements ModelClient {
  /** Snapshots of every request, taken at call time (the loop keeps mutating its history). */
  readonly requests: ModelRequest[] = [];
  private readonly script: ModelReply[];

  constructor(script: ModelReply[]) {
    this.script = [...script];
  }

  createMessage(request: ModelRequest): Promise<ModelReply> {
    this.requests.push(structuredClone(request));
    const next = this.script.shift();
    if (!next) return Promise.reject(new Error("FakeModel: script exhausted"));
    return Promise.resolve(next);
  }
}
