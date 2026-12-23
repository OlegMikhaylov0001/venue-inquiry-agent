import { describe, expect, it } from "vitest";
import { withMinInterval } from "../src/agent/paced-client.js";
import { FakeModel, say } from "./helpers/fake-model.js";

const request = { model: "m", maxTokens: 10, system: "s", tools: [], messages: [] };

describe("withMinInterval", () => {
  it("spaces calls at least minIntervalMs apart", async () => {
    let now = 0;
    const waits: number[] = [];
    const client = withMinInterval(new FakeModel([say("a"), say("b"), say("c")]), 1000, {
      now: () => now,
      sleep: (ms) => {
        waits.push(ms);
        now += ms;
        return Promise.resolve();
      },
    });
    await client.createMessage(request); // first call: no wait
    now += 300;
    await client.createMessage(request); // 300 ms later: wait the remaining 700
    now += 5000;
    await client.createMessage(request); // long gap: no wait
    expect(waits).toEqual([700]);
  });

  it("passes the reply through unchanged", async () => {
    const reply = say("hello");
    const client = withMinInterval(new FakeModel([reply]), 0, { now: () => 0, sleep: () => Promise.resolve() });
    expect(await client.createMessage(request)).toBe(reply);
  });
});
