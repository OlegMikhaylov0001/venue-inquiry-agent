// A tool the model can call: a name, a description (the model's only brief),
// a zod schema (one source of truth for validation AND the JSON schema the model sees),
// and the code that runs.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

/**
 * An error whose message is written for the MODEL: it is returned to it as a
 * tool_result with is_error, so it must say what to do next ("date is in the
 * past, ask the client for another one") and must never quote internal details.
 * Any other error is reported to the model generically.
 */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

export interface AgentTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Anthropic.Tool["input_schema"];
  /** Validates the model's raw input, runs the tool, returns text for the tool_result. */
  execute(rawInput: unknown): Promise<string>;
}

export interface ToolDefinition<S extends z.ZodObject> {
  name: string;
  description: string;
  schema: S;
  run: (input: z.infer<S>) => unknown;
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "input"}: ${issue.message}`)
    .join("; ");
}

/** JSON schema for the model. `additionalProperties: false` is what strict tool use requires. */
function buildInputSchema(schema: z.ZodObject): Anthropic.Tool["input_schema"] {
  const json: Record<string, unknown> = { ...z.toJSONSchema(schema, { io: "input" }) };
  delete json.$schema;
  return { ...json, type: "object", additionalProperties: false };
}

export function defineTool<S extends z.ZodObject>(definition: ToolDefinition<S>): AgentTool {
  if (definition.description.trim() === "") {
    throw new Error(`Tool "${definition.name}" needs a description: it is the model's only brief.`);
  }
  const { schema, run } = definition;
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: buildInputSchema(schema),
    async execute(rawInput) {
      const parsed = schema.safeParse(rawInput);
      if (!parsed.success) throw new ToolError(`Invalid input — ${formatIssues(parsed.error)}`);
      const result = await run(parsed.data);
      return typeof result === "string" ? result : JSON.stringify(result);
    },
  };
}

export function toApiTool(tool: AgentTool): Anthropic.Tool {
  return { name: tool.name, description: tool.description, input_schema: tool.inputSchema };
}
