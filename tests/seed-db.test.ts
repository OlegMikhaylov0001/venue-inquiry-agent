import { afterAll, describe, expect, it } from "vitest";
import { assertTestDatabaseUrl, createDb } from "../src/db/client.js";
import { bookings, priceRules, rooms } from "../src/db/schema.js";
import { buildSeed } from "../src/seed/data.js";
import { seedDatabase } from "../src/seed/seed.js";

const { db, close } = createDb(assertTestDatabaseUrl(process.env.TEST_DATABASE_URL));
afterAll(close);

describe("seedDatabase", () => {
  it("writes the seed into an empty or used database, idempotently", async () => {
    const expected = buildSeed("2027-01-04");

    await seedDatabase(db, expected);
    await seedDatabase(db, expected); // second run must not duplicate or fail

    expect(await db.$count(rooms)).toBe(expected.rooms.length);
    expect(await db.$count(priceRules)).toBe(expected.priceRules.length);
    expect(await db.$count(bookings)).toBe(expected.bookings.length);
  });

  it("replaces bookings from an older seed instead of keeping them", async () => {
    await seedDatabase(db, buildSeed("2027-01-04"));
    const newer = buildSeed("2027-03-01");
    await seedDatabase(db, newer);

    const dates = (await db.select({ d: bookings.eventDate }).from(bookings)).map((r) => r.d);
    expect(dates.every((d) => d >= "2027-03-01")).toBe(true);
    expect(dates).toHaveLength(newer.bookings.length);
  });
});
