// npm run seed [-- YYYY-MM-DD]  — fills DATABASE_URL with demo venue data from that date (default: today, UTC).
import { createDb } from "../db/client.js";
import { buildSeed } from "./data.js";
import { seedDatabase } from "./seed.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");

const from = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const seed = buildSeed(from);
const { db, close } = createDb(url);
try {
  await seedDatabase(db, seed);
  console.log(
    `Seeded from ${from}: ${seed.rooms.length} rooms, ${seed.priceRules.length} price rules, ${seed.bookings.length} bookings.`,
  );
} finally {
  await close();
}
