import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineTool, ToolError, toApiTool } from "../src/agent/tool.js";

const priceTool = () =>
  defineTool({
    name: "get_price",
    description: "Prices an event for one room on one date. Call only after check_availability says the room is free.",
    schema: z.object({
      room_id: z.string().describe("Room slug, e.g. 'great-hall'"),
      guests: z.number().int().positive(),
    }),
    run: ({ room_id, guests }) => ({ room_id, guests, total_pence: 123_400 }),
  });

describe("toApiTool", () => {
  it("describes the tool to the model with a JSON schema generated from the zod schema", () => {
    const api = toApiTool(priceTool());

    expect(api.name).toBe("get_price");
    expect(api.description).toMatch(/after check_availability/);
    expect(api.input_schema.type).toBe("object");
    expect(api.input_schema.required).toEqual(["room_id", "guests"]);
    expect(api.input_schema.additionalProperties).toBe(false);
    expect(Object.keys(api.input_schema.properties ?? {})).toEqual(["room_id", "guests"]);
  });
});

describe("defineTool", () => {
  it("runs with parsed input and returns an object result as JSON text", async () => {
    const result = await priceTool().execute({ room_id: "library", guests: 80 });

    expect(JSON.parse(result)).toEqual({ room_id: "library", guests: 80, total_pence: 123_400 });
  });

  it("returns a string result as it is", async () => {
    const tool = defineTool({
      name: "draft_reply",
      description: "Saves a draft reply to the client.",
      schema: z.object({ text: z.string() }),
      run: () => "Draft saved.",
    });

    expect(await tool.execute({ text: "Hello" })).toBe("Draft saved.");
  });

  it("refuses invalid input with a message the model can act on, and does not run the tool", async () => {
    const run = vi.fn();
    const tool = defineTool({
      name: "get_price",
      description: "Prices an event.",
      schema: z.object({ guests: z.number().int().positive() }),
      run,
    });

    const failure = await tool.execute({ guests: "eighty" }).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(ToolError);
    expect((failure as ToolError).message).toMatch(/guests/);
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a tool without a description: the description is the model's only brief", () => {
    expect(() =>
      defineTool({ name: "x", description: "   ", schema: z.object({}), run: () => "" }),
    ).toThrow(/description/);
  });
});
