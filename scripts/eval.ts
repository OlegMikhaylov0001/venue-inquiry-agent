// npm run eval [-- --repeats 3 --only case-id]
// Runs the eval cases against the real model and the TEST database (it re-seeds it to a fixed state).
// Spends free-tier quota: ~15 cases x repeats x 2-3 model calls, paced to stay under 15 requests a minute.
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createDb, assertTestDatabaseUrl } from "../src/db/client.js";
import { createGeminiClient, resolveGeminiModel } from "../src/agent/gemini-client.js";
import { runAgent } from "../src/agent/loop.js";
import { withMinInterval } from "../src/agent/paced-client.js";
import { withTiming } from "../src/agent/timed-client.js";
import { VENUE_SYSTEM_PROMPT } from "../src/agent/venue-prompt.js";
import { EVAL_CASES } from "../src/eval/cases.js";
import { EVAL_CALENDAR_END, EVAL_TODAY } from "../src/eval/fixture.js";
import { formatReport, summarize } from "../src/eval/report.js";
import { runEval } from "../src/eval/runner.js";
import { buildSeed } from "../src/seed/data.js";
import { seedDatabase } from "../src/seed/seed.js";
import { createVenueTools } from "../src/tools/venue-tools.js";

const { values } = parseArgs({ options: { repeats: { type: "string", default: "3" }, only: { type: "string" } } });
const repeats = Number(values.repeats);
if (!Number.isInteger(repeats) || repeats < 1) throw new Error("--repeats must be a positive integer");
const cases = values.only ? EVAL_CASES.filter((c) => c.id === values.only) : EVAL_CASES;
if (cases.length === 0) throw new Error(`No case with id "${values.only ?? ""}"`);

const { db, close } = createDb(assertTestDatabaseUrl(process.env.TEST_DATABASE_URL));
const model = resolveGeminiModel(process.env);
// 4.2 s between calls is under 15 requests a minute.
const timed = withTiming(createGeminiClient({ apiKey: process.env.GEMINI_API_KEY ?? "" }));
const client = withMinInterval(timed.client, 4200);
const tools = createVenueTools(db, { today: EVAL_TODAY, calendarEnd: EVAL_CALENDAR_END });

try {
  await seedDatabase(db, buildSeed(EVAL_TODAY));
  const total = cases.length * repeats;
  let done = 0;
  const records = await runEval({
    cases,
    repeats,
    takeModelMs: timed.takeMs,
    runCase: (c) => runAgent({ client, model, system: VENUE_SYSTEM_PROMPT, tools, userMessage: c.inquiry, maxSteps: 8 }),
    onRecord: (r) => {
      done++;
      console.log(`[${String(done)}/${String(total)}] ${r.passed ? "pass" : "FAIL"} ${r.caseId}${r.error ? ` (${r.error})` : ""}`);
    },
  });
  console.log(`\n${formatReport(summarize(records, cases), model)}`);
  mkdirSync("eval-results", { recursive: true });
  const file = `eval-results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify({ model, repeats, records }, null, 2));
  console.log(`Details (replies, tool calls, failed checks): ${file}`);
} finally {
  await close();
}
