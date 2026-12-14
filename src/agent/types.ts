// The seam between the agent loop and a model provider.
// The loop only knows this interface: tests plug in a scripted fake, evals and
// production plug in the Anthropic SDK adapter.
import type Anthropic from "@anthropic-ai/sdk";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ModelRequest {
  model: string;
  maxTokens: number;
  system: string;
  tools: Anthropic.Tool[];
  messages: Anthropic.MessageParam[];
}

export interface ModelReply {
  content: Anthropic.ContentBlock[];
  stopReason: Anthropic.StopReason | null;
  usage: Usage;
}

export interface ModelClient {
  createMessage(request: ModelRequest): Promise<ModelReply>;
}
