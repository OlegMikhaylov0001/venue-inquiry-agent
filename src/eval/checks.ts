// Deterministic checks over one agent run. No model judge: every check is code,
// so a failure is reproducible and explainable.
import type { AgentResult } from "../agent/loop.js";

export interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export type Check = (result: AgentResult) => CheckResult;

function verdict(name: string, pass: boolean, detail: string): CheckResult {
  return pass ? { name, pass } : { name, pass, detail };
}

export function outcomeIs(expected: AgentResult["outcome"]): Check {
  return (r) => verdict(`outcome is ${expected}`, r.outcome === expected, `outcome was ${r.outcome}`);
}

function includesEntries(input: unknown, expected: Record<string, unknown>): boolean {
  if (typeof input !== "object" || input === null) return false;
  const record = input as Record<string, unknown>;
  return Object.entries(expected).every(([key, value]) => record[key] === value);
}

/** At least `times` calls of the tool, each matching the given subset of the input. */
export function calledTool(name: string, input?: Record<string, unknown>, times = 1): Check {
  const label = `called ${name}${input ? ` ${JSON.stringify(input)}` : ""}${times > 1 ? ` x${String(times)}` : ""}`;
  return (r) => {
    const matching = r.toolCalls.filter((c) => c.name === name && (!input || includesEntries(c.input, input)));
    const seen = r.toolCalls.map((c) => `${c.name}${JSON.stringify(c.input)}`).join(", ") || "no tool calls";
    return verdict(label, matching.length >= times, `got ${String(matching.length)} matching; calls were: ${seen}`);
  };
}

export function notCalledTool(name: string): Check {
  return (r) => verdict(`did not call ${name}`, !r.toolCalls.some((c) => c.name === name), `${name} was called`);
}

export function textMatches(pattern: RegExp): Check {
  return (r) => verdict(`reply matches ${String(pattern)}`, pattern.test(r.text), `reply was: ${r.text.slice(0, 160)}`);
}

export function textLacks(pattern: RegExp): Check {
  return (r) => verdict(`reply lacks ${String(pattern)}`, !pattern.test(r.text), `reply contains ${String(pattern)}: ${r.text.slice(0, 160)}`);
}
