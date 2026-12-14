import type { Db } from "../db/client.js";
import { bookings, priceRules, rooms } from "../db/schema.js";
import type { Seed } from "./data.js";

/**
 * Replaces all venue data with the given seed in one transaction.
 * Safe to run repeatedly; a failure leaves the previous data untouched.
 */
export async function seedDatabase(db: Db, seed: Seed): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(bookings);
    await tx.delete(priceRules);
    await tx.delete(rooms);
    await tx.insert(rooms).values(seed.rooms);
    await tx.insert(priceRules).values(seed.priceRules);
    if (seed.bookings.length > 0) await tx.insert(bookings).values(seed.bookings);
  });
}
