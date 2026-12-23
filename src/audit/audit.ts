// The audit trail: one `runs` row per inquiry and one `tool_calls` row per call,
// written while the run goes on, so a crash still leaves what already happened.
// If the trail cannot be written, the run fails.
import { eq } from "drizzle-orm";
import { estimateCostUsd } from "../agent/cost.js";
import { runAgent, type AgentResult, type AgentRun, type RunObserver } from "../agent/loop.js";
import type { Db } from "../db/client.js";
import { runs, toolCalls } from "../db/schema.js";
import { maskPii } from "./mask.js";

export interface AuditedResult extends AgentResult {
  runId: number;
  /** Null when the model has no known price. */
  costUsd: number | null;
}

function recorder(db: Db, runId: number, model: string): RunObserver {
  return {
    async onReply(step, usage) {
      await db
        .update(runs)
        .set({ steps: step, ...usage, costUsd: estimateCostUsd(usage, model) })
        .where(eq(runs.id, runId));
    },
    async onToolCall(record) {
      await db.insert(toolCalls).values({
        runId,
        step: record.step,
        toolUseId: record.toolUseId,
        name: record.name,
        input: maskPii(record.input),
        result: String(maskPii(record.result)),
        isError: record.isError,
        errorName: record.errorName ?? null,
        durationMs: record.durationMs,
      });
    },
  };
}

async function finish(db: Db, runId: number, outcome: string, errorName: string | null): Promise<void> {
  await db.update(runs).set({ outcome, errorName, finishedAt: new Date() }).where(eq(runs.id, runId));
}

export async function auditedRun(db: Db, run: Omit<AgentRun, "observer">): Promise<AuditedResult> {
  const [row] = await db.insert(runs).values({ model: run.model }).returning({ id: runs.id });
  if (!row) throw new Error("The audit run row was not created");
  let result: AgentResult;
  try {
    result = await runAgent({ ...run, observer: recorder(db, row.id, run.model) });
  } catch (error) {
    // The original failure matters more than a second one while recording it.
    await finish(db, row.id, "failed", error instanceof Error ? error.name : "UnknownError").catch(() => undefined);
    throw error;
  }
  await finish(db, row.id, result.outcome, null);
  return { ...result, runId: row.id, costUsd: estimateCostUsd(result.usage, run.model) };
}
