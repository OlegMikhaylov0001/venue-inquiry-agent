// Manual check against the real Gemini API (uses your free-tier quota). Not part of `npm test`.
import { z } from "zod";
import { createGeminiClient, resolveGeminiModel } from "../src/agent/gemini-client.js";
import { runAgent } from "../src/agent/loop.js";
import { defineTool } from "../src/agent/tool.js";

const getPrice = defineTool({
  name: "get_price",
  description: "Hire price in pence for a room on a given date. Use it whenever the customer asks about cost.",
  schema: z.object({ room: z.string().describe("Room id, e.g. library"), date: z.string().describe("YYYY-MM-DD") }),
  run: ({ room, date }) => ({ room, date, pricePence: 45000 }),
});

const result = await runAgent({
  client: createGeminiClient({ apiKey: process.env.GEMINI_API_KEY ?? "" }),
  model: resolveGeminiModel(process.env),
  system: "You answer venue hire questions. Use tools for prices; never guess.",
  tools: [getPrice],
  userMessage: "How much is the library on 2027-03-06?",
  maxSteps: 5,
});

console.log(JSON.stringify({ outcome: result.outcome, steps: result.steps, usage: result.usage, text: result.text,
  toolCalls: result.toolCalls.map((c) => ({ name: c.name, input: c.input, isError: c.isError })) }, null, 2));
