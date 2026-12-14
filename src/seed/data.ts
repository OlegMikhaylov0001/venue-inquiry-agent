// Deterministic demo data for a fictional events venue. Pure: no I/O, no clock.
import type { bookings, priceRules, rooms } from "../db/schema.js";

export type RoomRow = typeof rooms.$inferInsert;
export type PriceRuleRow = typeof priceRules.$inferInsert;
export type BookingRow = Omit<typeof bookings.$inferInsert, "id">;

export interface Seed {
  rooms: RoomRow[];
  priceRules: PriceRuleRow[];
  bookings: BookingRow[];
}

/** Bookings cover this many days starting from the seed date. */
export const SEED_HORIZON_DAYS = 60;
/** Day offset on which every room is booked: the "date unavailable" scenario. */
const FULLY_BOOKED_OFFSET = 12;

const ROOMS: RoomRow[] = [
  {
    id: "great-hall",
    name: "Great Hall",
    seatedCapacity: 220,
    standingCapacity: 350,
    description: "Main hall with a stage, for weddings, galas and conferences.",
  },
  {
    id: "library",
    name: "The Library",
    seatedCapacity: 80,
    standingCapacity: 120,
    description: "Wood-panelled room for dinners and receptions.",
  },
  {
    id: "garden-room",
    name: "Garden Room",
    seatedCapacity: 40,
    standingCapacity: 60,
    description: "Glass room opening onto the garden, for meetings and small parties.",
  },
];

// [roomId, weekday hire, weekday F&B minimum, weekend hire, weekend F&B minimum, deposit %], in pence.
const PRICES: [string, number, number, number, number, number][] = [
  ["great-hall", 350_000, 600_000, 550_000, 900_000, 25],
  ["library", 120_000, 200_000, 180_000, 300_000, 25],
  ["garden-room", 60_000, 80_000, 90_000, 120_000, 20],
];

const LABELS = ["Wedding", "Corporate dinner", "Birthday party", "Conference", "Charity gala"];

function addDays(iso: string, days: number): Date {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function buildPriceRules(): PriceRuleRow[] {
  return PRICES.flatMap(([roomId, wdHire, wdFb, weHire, weFb, depositPercent]) => [
    { roomId, dayType: "weekday" as const, hireFeePence: wdHire, fbMinimumSpendPence: wdFb, depositPercent },
    { roomId, dayType: "weekend" as const, hireFeePence: weHire, fbMinimumSpendPence: weFb, depositPercent },
  ]);
}

/** Which rooms are booked on a given day: a fixed pattern, so tests and evals are reproducible. */
function roomsBookedOn(offset: number, date: Date): string[] {
  if (offset === FULLY_BOOKED_OFFSET) return ROOMS.map((r) => r.id);
  const booked: string[] = [];
  if (date.getUTCDay() === 6) booked.push("great-hall"); // every Saturday
  if (offset % 5 === 2) booked.push("library");
  if (offset % 7 === 3) booked.push("garden-room");
  return booked;
}

function buildBookings(from: string): BookingRow[] {
  const rows: BookingRow[] = [];
  for (let offset = 0; offset < SEED_HORIZON_DAYS; offset++) {
    const date = addDays(from, offset);
    for (const roomId of roomsBookedOn(offset, date)) {
      rows.push({
        roomId,
        eventDate: date.toISOString().slice(0, 10),
        status: offset % 2 === 0 ? "definite" : "provisional",
        label: `${LABELS[rows.length % LABELS.length] ?? "Event"} (demo)`,
      });
    }
  }
  return rows;
}

export function buildSeed(from: string): Seed {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(from))) {
    throw new Error(`Seed start date must be YYYY-MM-DD, got "${from}"`);
  }
  return { rooms: ROOMS, priceRules: buildPriceRules(), bookings: buildBookings(from) };
}
