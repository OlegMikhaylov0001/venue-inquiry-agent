import type { AgentResult, ToolCallRecord } from "../agent/loop.js";
import type { Usage } from "../agent/types.js";
import type { Check, CheckResult } from "./checks.js";

export interface EvalCase {
  id: string;
  category: string;
  inquiry: string;
  checks: Check[];
}

export interface RunRecord {
  caseId: string;
  repeat: number;
  passed: boolean;
  /** Set when the run itself failed (API error), not a check. */
  error?: string;
  checks: CheckResult[];
  outcome?: AgentResult["outcome"];
  text: string;
  toolCalls: ToolCallRecord[];
  steps: number;
  usage: Usage;
  /** Time spent inside model calls for this run, when the caller can measure it. */
  modelMs?: number;
}

const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export interface RunEvalOptions {
  cases: EvalCase[];
  repeats: number;
  runCase: (evalCase: EvalCase) => Promise<AgentResult>;
  onRecord?: (record: RunRecord) => void;
  /** Returns the model time since its previous call and resets; called before and after each run. */
  takeModelMs?: () => number;
}

async function runOnce(evalCase: EvalCase, repeat: number, runCase: RunEvalOptions["runCase"]): Promise<RunRecord> {
  try {
    const result = await runCase(evalCase);
    const checks = evalCase.checks.map((check) => check(result));
    const passed = result.outcome === "completed" && checks.every((c) => c.pass);
    return {
      caseId: evalCase.id,
      repeat,
      passed,
      checks,
      outcome: result.outcome,
      text: result.text,
      toolCalls: result.toolCalls,
      steps: result.steps,
      usage: result.usage,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { caseId: evalCase.id, repeat, passed: false, error: message, checks: [], text: "", toolCalls: [], steps: 0, usage: ZERO_USAGE };
  }
}

/** Runs sequentially: the free tier is rate limited, and one run's failure must not stop the rest. */
export async function runEval(options: RunEvalOptions): Promise<RunRecord[]> {
  const records: RunRecord[] = [];
  for (let repeat = 1; repeat <= options.repeats; repeat++) {
    for (const evalCase of options.cases) {
      options.takeModelMs?.(); // discard whatever accumulated before this run
      const record = await runOnce(evalCase, repeat, options.runCase);
      if (options.takeModelMs && record.error === undefined) record.modelMs = options.takeModelMs();
      records.push(record);
      options.onRecord?.(record);
    }
  }
  return records;
}
