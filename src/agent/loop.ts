// The tool-use loop, written by hand: ask the model, run the tools it requests,
// give the results back, repeat until it answers or a limit is hit. No framework,
// so that limits, error handling, approval and auditing stay explicit.
import type Anthropic from "@anthropic-ai/sdk";
import type { AgentTool } from "./tool.js";
import { ToolError, toApiTool } from "./tool.js";
import type { ModelClient, ModelReply, Usage } from "./types.js";

export const DEFAULT_MAX_TOKENS = 16_000;

/**
 * How a run ended. Anything but "completed" means there is no trustworthy
 * answer to send: the caller hands the inquiry to a human.
 */
export type Outcome = "completed" | "step_limit" | "truncated" | "refused" | "unexpected_stop";

export interface AgentRun {
  client: ModelClient;
  model: string;
  system: string;
  tools: AgentTool[];
  userMessage: string;
  /** Upper bound on model calls for one inquiry. */
  maxSteps: number;
  maxTokens?: number;
  observer?: RunObserver;
}

/** Told about the run as it happens. If it throws, the run fails. */
export interface RunObserver {
  /** After every model reply, with the usage so far. */
  onReply(step: number, usage: Usage): Promise<void>;
  onToolCall(record: ToolCallRecord): Promise<void>;
}

export interface ToolCallRecord {
  step: number;
  toolUseId: string;
  name: string;
  input: unknown;
  isError: boolean;
  /** Exactly what the model was shown. */
  result: string;
  /** Class name of an unexpected error (its message is never recorded: it may quote data). */
  errorName?: string;
  durationMs: number;
}

export interface AgentResult {
  outcome: Outcome;
  /** Text of the final model reply. */
  text: string;
  /** Number of model calls made. */
  steps: number;
  toolCalls: ToolCallRecord[];
  usage: Usage;
  messages: Anthropic.MessageParam[];
}

const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const UNEXPECTED_TOOL_FAILURE =
  "The tool failed unexpectedly. Do not repeat the same call; tell the user you could not complete this step.";

function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

function textOf(reply: ModelReply): string {
  return reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

function toolUsesOf(reply: ModelReply): Anthropic.ToolUseBlock[] {
  return reply.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
}

/** The final outcome of a reply, or null when the model wants tools run and the loop goes on. */
function finalOutcome(reply: ModelReply, toolUseCount: number): Outcome | null {
  switch (reply.stopReason) {
    case "end_turn":
      return "completed";
    case "max_tokens":
      return "truncated";
    case "refusal":
      return "refused";
    case "tool_use":
      return toolUseCount > 0 ? null : "unexpected_stop";
    default:
      return "unexpected_stop";
  }
}

interface Executed {
  block: Anthropic.ToolResultBlockParam;
  record: Omit<ToolCallRecord, "durationMs">;
}

function failed(use: Anthropic.ToolUseBlock, step: number, message: string, errorName?: string): Executed {
  return {
    block: { type: "tool_result", tool_use_id: use.id, is_error: true, content: message },
    record: {
      step,
      toolUseId: use.id,
      name: use.name,
      input: use.input,
      isError: true,
      result: message,
      ...(errorName ? { errorName } : {}),
    },
  };
}

async function executeTool(tools: Map<string, AgentTool>, use: Anthropic.ToolUseBlock, step: number): Promise<Executed> {
  const tool = tools.get(use.name);
  if (!tool) {
    return failed(use, step, `Unknown tool "${use.name}". Available tools: ${[...tools.keys()].join(", ")}.`);
  }
  try {
    const result = await tool.execute(use.input);
    return {
      block: { type: "tool_result", tool_use_id: use.id, content: result },
      record: { step, toolUseId: use.id, name: use.name, input: use.input, isError: false, result },
    };
  } catch (error) {
    if (error instanceof ToolError) return failed(use, step, error.message);
    return failed(use, step, UNEXPECTED_TOOL_FAILURE, error instanceof Error ? error.name : "UnknownError");
  }
}

async function executeAndReport(
  run: AgentRun,
  tools: Map<string, AgentTool>,
  use: Anthropic.ToolUseBlock,
  step: number,
) {
  const startedAt = performance.now();
  const executed = await executeTool(tools, use, step);
  const record = { ...executed.record, durationMs: Math.round(performance.now() - startedAt) };
  await run.observer?.onToolCall(record);
  return { block: executed.block, record };
}

export async function runAgent(run: AgentRun): Promise<AgentResult> {
  if (run.maxSteps < 1) throw new RangeError("maxSteps must be at least 1");
  const toolsByName = new Map(run.tools.map((tool) => [tool.name, tool]));
  const apiTools = run.tools.map(toApiTool);
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: run.userMessage }];
  const toolCalls: ToolCallRecord[] = [];
  let usage = ZERO_USAGE;

  for (let step = 1; ; step++) {
    const reply = await run.client.createMessage({
      model: run.model,
      maxTokens: run.maxTokens ?? DEFAULT_MAX_TOKENS,
      system: run.system,
      tools: apiTools,
      messages,
    });
    usage = addUsage(usage, reply.usage);
    messages.push({ role: "assistant", content: reply.content });
    await run.observer?.onReply(step, usage);

    const uses = toolUsesOf(reply);
    let outcome = finalOutcome(reply, uses.length);
    // The model wants tools but may not get another turn to use their results: stop without running them.
    if (outcome === null && step >= run.maxSteps) outcome = "step_limit";
    if (outcome !== null) {
      const text = outcome === "step_limit" ? "" : textOf(reply);
      return { outcome, text, steps: step, toolCalls, usage, messages };
    }

    const executed = await Promise.all(uses.map((use) => executeAndReport(run, toolsByName, use, step)));
    toolCalls.push(...executed.map((e) => e.record));
    messages.push({ role: "user", content: executed.map((e) => e.block) });
  }
}
