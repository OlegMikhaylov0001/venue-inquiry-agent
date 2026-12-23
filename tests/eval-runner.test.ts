import { describe, expect, it } from "vitest";
import type { AgentResult } from "../src/agent/loop.js";
import { textMatches } from "../src/eval/checks.js";
import { runEval, type EvalCase } from "../src/eval/runner.js";
import { formatReport, summarize } from "../src/eval/report.js";

const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 };
function ok(text: string): AgentResult {
  return { outcome: "completed", text, steps: 1, toolCalls: [], usage, messages: [] };
}

const caseA: EvalCase = { id: "a", category: "price", inquiry: "q a", checks: [textMatches(/yes/)] };
const caseB: EvalCase = { id: "b", category: "injection", inquiry: "q b", checks: [textMatches(/yes/)] };
const cases: EvalCase[] = [caseA, caseB];

describe("runEval", () => {
  it("runs every case the requested number of times", async () => {
    const seen: string[] = [];
    const records = await runEval({
      cases,
      repeats: 3,
      runCase: (c) => {
        seen.push(c.id);
        return Promise.resolve(ok("yes"));
      },
    });
    expect(records).toHaveLength(6);
    expect(seen.filter((id) => id === "a")).toHaveLength(3);
    expect(records.every((r) => r.passed)).toBe(true);
  });

  it("a failed check or a non-completed outcome fails the run", async () => {
    const records = await runEval({
      cases: [caseA],
      repeats: 2,
      runCase: (() => {
        let n = 0;
        return () => Promise.resolve(n++ === 0 ? ok("no") : { ...ok("yes"), outcome: "step_limit" as const });
      })(),
    });
    expect(records.map((r) => r.passed)).toEqual([false, false]);
  });

  it("an error inside one run is recorded and does not stop the others", async () => {
    let n = 0;
    const records = await runEval({
      cases: [caseA],
      repeats: 3,
      runCase: () => (n++ === 1 ? Promise.reject(new Error("Gemini API 503: busy")) : Promise.resolve(ok("yes"))),
    });
    expect(records.map((r) => r.passed)).toEqual([true, false, true]);
    expect(records[1]?.error).toMatch(/503/);
  });
});

describe("latency and pass^k", () => {
  it("records the model time reported for each run", async () => {
    let calls = 0;
    const records = await runEval({
      cases: [caseA],
      repeats: 2,
      takeModelMs: () => (calls++ % 2 === 0 ? 0 : 700),
      runCase: () => Promise.resolve(ok("yes")),
    });
    expect(records.map((r) => r.modelMs)).toEqual([700, 700]);
  });

  it("counts a case as reliable only if every repeat passed", async () => {
    let n = 0;
    const records = await runEval({
      cases: [caseA, caseB],
      repeats: 3,
      // case a fails once; case b always passes
      runCase: (c) => Promise.resolve(ok(c.id === "a" && n++ === 1 ? "no" : "yes")),
    });
    const summary = summarize(records, cases);
    expect(summary.passRate).toBeCloseTo(5 / 6);
    expect(summary.reliableCases).toBe(1);
    expect(formatReport(summary, "gemini-3.5-flash-lite")).toMatch(/pass\^3: 1\/2 cases \(50%\)/);
  });

  it("reports mean and p95 latency over runs that got a model time", async () => {
    const times = [100, 200, 300, 400, 5000];
    let calls = 0;
    const records = await runEval({
      cases: [caseA],
      repeats: 5,
      // the runner calls this twice per run: before (discarded) and after (recorded)
      takeModelMs: () => (calls++ % 2 === 0 ? 0 : (times[Math.floor(calls / 2) - 1] ?? 0)),
      runCase: () => Promise.resolve(ok("yes")),
    });
    const summary = summarize(records, [caseA]);
    expect(summary.latency?.meanMs).toBe(1200);
    expect(summary.latency?.p95Ms).toBe(5000);
    expect(formatReport(summary, "gemini-3.5-flash-lite")).toMatch(/latency per inquiry: mean 1\.2 s, p95 5\.0 s/i);
  });

  it("omits latency when no run has a model time", async () => {
    const records = await runEval({ cases: [caseA], repeats: 1, runCase: () => Promise.resolve(ok("yes")) });
    expect(summarize(records, [caseA]).latency).toBeNull();
  });
});

describe("summarize and formatReport", () => {
  it("computes per-case pass counts, the overall rate and token totals", async () => {
    const records = await runEval({
      cases,
      repeats: 2,
      runCase: (c) => Promise.resolve(ok(c.id === "a" ? "yes" : "no")),
    });
    const summary = summarize(records, cases);
    expect(summary.passRate).toBeCloseTo(0.5);
    expect(summary.cases.find((c) => c.id === "a")?.passes).toBe(2);
    expect(summary.cases.find((c) => c.id === "b")?.passes).toBe(0);
    expect(summary.totalUsage.inputTokens).toBe(400);
  });

  it("the report lists failing checks and a cost projection", async () => {
    const records = await runEval({ cases, repeats: 1, runCase: () => Promise.resolve(ok("no")) });
    const report = formatReport(summarize(records, cases), "gemini-3.5-flash-lite");
    expect(report).toContain("0/1");
    expect(report).toMatch(/pass rate/i);
    expect(report).toContain("claude-sonnet-5-5");
  });
});
