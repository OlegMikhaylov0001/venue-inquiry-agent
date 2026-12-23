import { describe, expect, it } from "vitest";
import { withTiming } from "../src/agent/timed-client.js";
import { say } from "./helpers/fake-model.js";

const request = { model: "m", maxTokens: 10, system: "s", tools: [], messages: [] };

describe("withTiming", () => {
  it("counts only time spent inside the wrapped client, not outside it", async () => {
    let now = 0;
    const slow = {
      createMessage: () => {
        now += 250;
        return Promise.resolve(say("x"));
      },
    };
    const timed = withTiming(slow, () => now);
    await timed.client.createMessage(request);
    now += 9000; // time outside the client (pacing, tools) is not counted
    await timed.client.createMessage(request);
    expect(timed.takeMs()).toBe(500);
    expect(timed.takeMs()).toBe(0);
  });

  it("still counts a call that throws", async () => {
    let now = 0;
    const failing = {
      createMessage: () => {
        now += 40;
        return Promise.reject(new Error("503"));
      },
    };
    const timed = withTiming(failing, () => now);
    await expect(timed.client.createMessage(request)).rejects.toThrow("503");
    expect(timed.takeMs()).toBe(40);
  });
});
