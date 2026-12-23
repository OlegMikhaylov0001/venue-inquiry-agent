import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { asc, sql } from "drizzle-orm";
import { z } from "zod";
import { defineTool, ToolError } from "../src/agent/tool.js";
import { auditedRun } from "../src/audit/audit.js";
import { assertTestDatabaseUrl, createDb } from "../src/db/client.js";
import { runs, toolCalls } from "../src/db/schema.js";
import { callTools, FakeModel, say } from "./helpers/fake-model.js";
import type { ModelClient } from "../src/agent/types.js";

const { db, close } = createDb(assertTestDatabaseUrl(process.env.TEST_DATABASE_URL));
beforeEach(async () => {
  await db.execute(sql`TRUNCATE ${toolCalls}, ${runs} RESTART IDENTITY`);
});
afterAll(close);

const lookup = defineTool({
  name: "find_contact",
  description: "Test tool.",
  schema: z.object({ email: z.string() }),
  run: ({ email }) => {
    if (email.startsWith("nobody")) throw new ToolError(`No contact for ${email}.`);
    return { email, phone: "+44 20 7946 0958" };
  },
});

function agent(client: ModelClient, model = "claude-sonnet-5-5") {
  return auditedRun(db, { client, model, system: "s", tools: [lookup], userMessage: "Hi", maxSteps: 8 });
}
const call = (id: string, email: string) => ({ id, name: "find_contact", input: { email } });
const callRows = () => db.select().from(toolCalls).orderBy(asc(toolCalls.id));

describe("auditedRun", () => {
  it("records the run with its outcome, tokens and cost", async () => {
    const model = new FakeModel([callTools([call("t1", "anna@example.com")]), say("Done.")]);

    const result = await agent(model);

    const rows = await db.select().from(runs);
    expect(rows).toMatchObject([
      {
        id: result.runId,
        model: "claude-sonnet-5-5",
        outcome: "completed",
        steps: 2,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        errorName: null,
      },
    ]);
    expect(result.costUsd).toBeGreaterThan(0);
    expect(rows[0]?.costUsd).toBeCloseTo(result.costUsd ?? 0, 10);
    expect(rows[0]?.finishedAt).toBeInstanceOf(Date);
  });

  it("records each tool call with PII masked, errors included", async () => {
    const model = new FakeModel([
      callTools([call("t1", "anna@example.com")]),
      callTools([call("t2", "nobody@example.com")]),
      say("Done."),
    ]);

    await agent(model);

    const rows = await callRows();
    expect(rows).toMatchObject([
      { step: 1, toolUseId: "t1", name: "find_contact", isError: false, input: { email: "[email]" } },
      { step: 2, toolUseId: "t2", isError: true, result: "No contact for [email]." },
    ]);
    expect(rows[0]?.result).toBe('{"email":"[email]","phone":"[phone]"}');
    expect(rows[0]?.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("leaves a trail when the model call fails mid-run", async () => {
    const scripted = new FakeModel([callTools([call("t1", "anna@example.com")])]);
    let calls = 0;
    const flaky: ModelClient = {
      createMessage: (request) => {
        calls += 1;
        if (calls > 1) return Promise.reject(new TypeError("key sk-secret rejected"));
        return scripted.createMessage(request);
      },
    };

    await expect(agent(flaky)).rejects.toThrow(TypeError);

    const [row] = await db.select().from(runs);
    expect(row).toMatchObject({ outcome: "failed", errorName: "TypeError", steps: 1 });
    expect(row?.inputTokens).toBeGreaterThan(0);
    expect(await callRows()).toHaveLength(1);
  });

  it("stores no cost for a model without a known price", async () => {
    const result = await agent(new FakeModel([say("Hi.")]), "gemini-3.5-flash-lite");

    expect(result.costUsd).toBeNull();
    expect((await db.select().from(runs))[0]?.costUsd).toBeNull();
  });

  it("fails the run when a tool call cannot be recorded", async () => {
    // Postgres text cannot hold a NUL byte, so this row is refused by the database.
    const model = new FakeModel([callTools([call("t1", "a\u0000@example.com")]), say("Done.")]);

    await expect(agent(model)).rejects.toThrow();

    expect((await db.select().from(runs))[0]?.outcome).toBe("failed");
    expect(model.requests).toHaveLength(1);
  });
});
