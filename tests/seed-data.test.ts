import { describe, expect, it } from "vitest";
import { buildSeed, SEED_HORIZON_DAYS } from "../src/seed/data.js";

const FROM = "2027-01-04"; // a Monday

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe("buildSeed", () => {
  const seed = buildSeed(FROM);

  it("has three rooms with unique ids and sane capacities", () => {
    expect(seed.rooms).toHaveLength(3);
    expect(new Set(seed.rooms.map((r) => r.id)).size).toBe(3);
    for (const room of seed.rooms) {
      expect(room.seatedCapacity).toBeGreaterThan(0);
      expect(room.standingCapacity).toBeGreaterThanOrEqual(room.seatedCapacity);
    }
  });

  it("prices every room for weekdays and weekends, weekends not cheaper", () => {
    for (const room of seed.rooms) {
      const weekday = seed.priceRules.find((p) => p.roomId === room.id && p.dayType === "weekday");
      const weekend = seed.priceRules.find((p) => p.roomId === room.id && p.dayType === "weekend");
      expect(weekday, `weekday price for ${room.id}`).toBeDefined();
      expect(weekend, `weekend price for ${room.id}`).toBeDefined();
      expect(weekend?.hireFeePence).toBeGreaterThanOrEqual(weekday?.hireFeePence ?? Infinity);
    }
    expect(seed.priceRules).toHaveLength(seed.rooms.length * 2);
  });

  it("books only existing rooms, within the horizon, at most once per room per day", () => {
    const roomIds = new Set(seed.rooms.map((r) => r.id));
    const last = addDays(FROM, SEED_HORIZON_DAYS - 1);
    const keys = new Set<string>();
    for (const b of seed.bookings) {
      expect(roomIds.has(b.roomId)).toBe(true);
      expect(b.eventDate >= FROM && b.eventDate <= last, b.eventDate).toBe(true);
      keys.add(`${b.roomId}|${b.eventDate}`);
    }
    expect(keys.size).toBe(seed.bookings.length);
    expect(seed.bookings.length).toBeGreaterThan(0);
  });

  it("contains a date when every room is taken (for the 'date unavailable' scenario)", () => {
    const byDate = new Map<string, number>();
    for (const b of seed.bookings) byDate.set(b.eventDate, (byDate.get(b.eventDate) ?? 0) + 1);
    expect([...byDate.values()]).toContain(seed.rooms.length);
  });

  it("has both provisional and definite bookings", () => {
    const statuses = new Set(seed.bookings.map((b) => b.status));
    expect(statuses).toEqual(new Set(["provisional", "definite"]));
  });

  it("is deterministic for the same start date", () => {
    expect(buildSeed(FROM)).toEqual(seed);
  });

  it("rejects a malformed start date", () => {
    expect(() => buildSeed("04/01/2027")).toThrow(/YYYY-MM-DD/);
  });
});
