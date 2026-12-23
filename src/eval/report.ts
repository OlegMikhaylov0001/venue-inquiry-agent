import { estimateCostUsd } from "../agent/cost.js";
import type { Usage } from "../agent/types.js";
import type { EvalCase, RunRecord } from "./runner.js";

export interface CaseSummary {
  id: string;
  category: string;
  runs: number;
  passes: number;
  errors: number;
  /** Failed check name -> how many runs failed it. */
  failedChecks: Map<string, number>;
}

export interface Summary {
  cases: CaseSummary[];
  totalRuns: number;
  passRate: number;
  /** Cases where every repeat passed (pass^k: the agent must be right every time). */
  reliableCases: number;
  /** Model time per inquiry; null when nothing was measured. */
  latency: { meanMs: number; p95Ms: number } | null;
  totalUsage: Usage;
}

function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

function summarizeCase(evalCase: EvalCase, records: RunRecord[]): CaseSummary {
  const own = records.filter((r) => r.caseId === evalCase.id);
  const failedChecks = new Map<string, number>();
  for (const record of own) {
    for (const check of record.checks.filter((c) => !c.pass)) failedChecks.set(check.name, (failedChecks.get(check.name) ?? 0) + 1);
    if (record.outcome !== undefined && record.outcome !== "completed") {
      const name = `outcome ${record.outcome}`;
      failedChecks.set(name, (failedChecks.get(name) ?? 0) + 1);
    }
  }
  return {
    id: evalCase.id,
    category: evalCase.category,
    runs: own.length,
    passes: own.filter((r) => r.passed).length,
    errors: own.filter((r) => r.error !== undefined).length,
    failedChecks,
  };
}

function latencyOf(records: RunRecord[]): Summary["latency"] {
  const times = records.flatMap((r) => (r.modelMs === undefined ? [] : [r.modelMs])).sort((a, b) => a - b);
  if (times.length === 0) return null;
  const p95Index = Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1);
  return { meanMs: times.reduce((a, b) => a + b, 0) / times.length, p95Ms: times[p95Index] ?? 0 };
}

export function summarize(records: RunRecord[], cases: EvalCase[]): Summary {
  const zero: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const passed = records.filter((r) => r.passed).length;
  const caseSummaries = cases.map((c) => summarizeCase(c, records));
  return {
    cases: caseSummaries,
    totalRuns: records.length,
    passRate: records.length === 0 ? 0 : passed / records.length,
    reliableCases: caseSummaries.filter((c) => c.runs > 0 && c.passes === c.runs).length,
    latency: latencyOf(records),
    totalUsage: records.reduce((sum, r) => addUsage(sum, r.usage), zero),
  };
}

const PROJECTED_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"];

function usd(value: number): string {
  return `$${value.toFixed(4)}`;
}

function caseLines(summary: Summary): string[] {
  const idWidth = Math.max(...summary.cases.map((c) => c.id.length), 4);
  const lines: string[] = [];
  for (const c of summary.cases) {
    const mark = c.passes === c.runs ? "ok  " : c.passes === 0 ? "FAIL" : "FLAKY";
    lines.push(`${mark.padEnd(5)} ${c.id.padEnd(idWidth)}  ${String(c.passes)}/${String(c.runs)}  ${c.category}${c.errors > 0 ? `  (${String(c.errors)} API errors)` : ""}`);
    for (const [name, count] of c.failedChecks) lines.push(`        x${String(count)} ${name}`);
  }
  return lines;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function reliabilityLine(summary: Summary): string {
  const total = summary.cases.length;
  const repeats = Math.max(...summary.cases.map((c) => c.runs), 0);
  const pct = total === 0 ? 0 : (summary.reliableCases / total) * 100;
  return `pass^${String(repeats)}: ${String(summary.reliableCases)}/${String(total)} cases (${pct.toFixed(0)}%), passed every repeat`;
}

export function formatReport(summary: Summary, model: string): string {
  const perRun = (n: number) => (summary.totalRuns === 0 ? 0 : Math.round(n / summary.totalRuns));
  const { inputTokens, outputTokens } = summary.totalUsage;
  const lines = [
    ...caseLines(summary),
    "",
    `Model: ${model}`,
    `Pass rate: ${(summary.passRate * 100).toFixed(0)}% (${String(Math.round(summary.passRate * summary.totalRuns))}/${String(summary.totalRuns)} runs)`,
    reliabilityLine(summary),
    `Tokens per inquiry: ${String(perRun(inputTokens))} in / ${String(perRun(outputTokens))} out`,
  ];
  if (summary.latency) lines.push(`Model latency per inquiry: mean ${seconds(summary.latency.meanMs)}, p95 ${seconds(summary.latency.p95Ms)} (model calls only, without pacing waits)`);
  const own = estimateCostUsd(summary.totalUsage, model);
  lines.push(own === null ? "Cost on this model: $0 (free tier, no price known)" : `Cost on this model: ${usd(own)} total, ${usd(own / Math.max(summary.totalRuns, 1))} per inquiry`);
  for (const projected of PROJECTED_MODELS) {
    const cost = estimateCostUsd(summary.totalUsage, projected);
    if (cost !== null) lines.push(`Projected on ${projected}: ~${usd(cost / Math.max(summary.totalRuns, 1))} per inquiry (same token counts; real counts differ by tokenizer)`);
  }
  return lines.join("\n");
}
