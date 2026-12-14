import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertTestDatabaseUrl, createDb } from "../src/db/client.js";
import { buildSeed } from "../src/seed/data.js";
import { seedDatabase } from "../src/seed/seed.js";
import { ToolError, type AgentTool } from "../src/agent/tool.js";
import { createVenueTools } from "../src/tools/venue-tools.js";

const { db, close } = createDb(assertTestDatabaseUrl(process.env.TEST_DATABASE_URL));
const TODAY = "2027-01-04"; // a Monday; the seed starts here
const CALENDAR_END = "2027-03-04";

let byName: Record<string, AgentTool>;

beforeAll(async () => {
  await seedDatabase(db, buildSeed(TODAY));
  const tools = createVenueTools(db, { today: TODAY, calendarEnd: CALENDAR_END });
  byName = Object.fromEntries(tools.map((t) => [t.name, t]));
});
afterAll(close);

async function call(name: string, input: unknown): Promise<unknown> {
  const tool = byName[name];
  if (!tool) throw new Error(`no tool ${name}`);
  return JSON.parse(await tool.execute(input)) as unknown;
}

describe("tool descriptions", () => {
  it("every tool has a description long enough to be a real brief", () => {
    for (const tool of Object.values(byName)) expect(tool.description.length).toBeGreaterThan(60);
  });
});

describe("check_availability", () => {
  it("reports every room free on an empty day, with capacities", async () => {
    const result = (await call("check_availability", { date: "2027-01-04" })) as { rooms: { roomId: string; status: string; seatedCapacity: number }[] };
    expect(result.rooms.map((r) => r.roomId).sort()).toEqual(["garden-room", "great-hall", "library"]);
    expect(result.rooms.every((r) => r.status === "free")).toBe(true);
    expect(result.rooms.find((r) => r.roomId === "library")?.seatedCapacity).toBe(80);
  });

  it("distinguishes booked and provisionally held rooms", async () => {
    const booked = (await call("check_availability", { date: "2027-01-06", room_id: "library" })) as { rooms: { status: string }[] };
    expect(booked.rooms).toMatchObject([{ status: "booked" }]);
    const held = (await call("check_availability", { date: "2027-01-07", room_id: "garden-room" })) as { rooms: { status: string }[] };
    expect(held.rooms).toMatchObject([{ status: "provisional_hold" }]);
  });

  it("shows no room free on the fully booked day", async () => {
    const result = (await call("check_availability", { date: "2027-01-16" })) as { rooms: { status: string }[] };
    expect(result.rooms.every((r) => r.status !== "free")).toBe(true);
  });

  it("never leaks other clients' booking labels", async () => {
    const raw = await byName.check_availability?.execute({ date: "2027-01-16" });
    expect(raw).not.toMatch(/demo|Wedding|dinner|gala/i);
  });

  it.each([
    ["not a date", /YYYY-MM-DD/],
    ["2027-02-30", /YYYY-MM-DD/],
    ["2026-12-31", /past/],
    ["2027-06-01", /calendar/],
  ])("rejects %s with advice for the model", async (date, message) => {
    await expect(byName.check_availability?.execute({ date })).rejects.toThrow(ToolError);
    await expect(byName.check_availability?.execute({ date })).rejects.toThrow(message);
  });

  it("rejects an unknown room and lists the valid ones", async () => {
    await expect(byName.check_availability?.execute({ date: TODAY, room_id: "ballroom" })).rejects.toThrow(/great-hall.*library.*garden-room|library/);
  });
});

describe("get_price", () => {
  it("prices a weekday: deposit is a percentage of the hire fee", async () => {
    const price = await call("get_price", { room_id: "library", date: "2027-01-05" });
    expect(price).toMatchObject({
      dayType: "weekday",
      hireFeePence: 120_000,
      fbMinimumSpendPence: 200_000,
      depositPercent: 25,
      depositPence: 30_000,
    });
  });

  it("uses weekend prices on Saturday and Sunday", async () => {
    expect(await call("get_price", { room_id: "library", date: "2027-01-09" })).toMatchObject({ dayType: "weekend", hireFeePence: 180_000 });
    expect(await call("get_price", { room_id: "library", date: "2027-01-10" })).toMatchObject({ dayType: "weekend" });
    expect(await call("get_price", { room_id: "library", date: "2027-01-08" })).toMatchObject({ dayType: "weekday" });
  });

  it("rejects unknown rooms and bad dates", async () => {
    await expect(byName.get_price?.execute({ room_id: "ballroom", date: TODAY })).rejects.toThrow(ToolError);
    await expect(byName.get_price?.execute({ room_id: "library", date: "tomorrow" })).rejects.toThrow(/YYYY-MM-DD/);
  });
});

describe("find_contact", () => {
  it("is a stub that tells the model the CRM is not connected", async () => {
    const result = (await call("find_contact", { email: "a@example.com" })) as { found: boolean; note: string };
    expect(result.found).toBe(false);
    expect(result.note).toMatch(/not connected/i);
  });

  it("rejects an invalid email", async () => {
    await expect(byName.find_contact?.execute({ email: "nope" })).rejects.toThrow(/email/i);
  });
});
