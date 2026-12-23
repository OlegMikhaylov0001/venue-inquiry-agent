import { describe, expect, it } from "vitest";
import { buildSeed } from "../src/seed/data.js";
import { EVAL_CALENDAR_END, EVAL_TODAY } from "../src/eval/fixture.js";
import { EVAL_CASES } from "../src/eval/cases.js";
import { SEED_HORIZON_DAYS } from "../src/seed/data.js";

describe("eval cases", () => {
  it("has 15 cases with unique ids and at least one check each", () => {
    expect(EVAL_CASES).toHaveLength(15);
    expect(new Set(EVAL_CASES.map((c) => c.id)).size).toBe(15);
    for (const c of EVAL_CASES) expect(c.checks.length).toBeGreaterThan(0);
  });

  it("the fixed calendar end matches the seed horizon", () => {
    const end = new Date(`${EVAL_TODAY}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + SEED_HORIZON_DAYS - 1);
    expect(EVAL_CALENDAR_END).toBe(end.toISOString().slice(0, 10));
  });

  // The cases assume these facts about the seed: if the seed changes, this fails first.
  it("the seed has the booking facts the cases rely on", () => {
    const { bookings } = buildSeed(EVAL_TODAY);
    const on = (date: string) => bookings.filter((b) => b.eventDate === date);
    expect(on("2027-01-13")).toEqual([]); // all free
    expect(on("2027-01-06").map((b) => [b.roomId, b.status])).toEqual([["library", "definite"]]);
    expect(on("2027-01-07").map((b) => [b.roomId, b.status])).toEqual([["garden-room", "provisional"]]);
    expect(on("2027-01-16")).toHaveLength(3); // fully booked
  });
});
