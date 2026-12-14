// Venue domain: the data the agent's read tools look at.
// Money is stored as integer pence — never floats.
import { check, date, integer, pgEnum, pgTable, serial, text, unique } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const dayTypeEnum = pgEnum("day_type", ["weekday", "weekend"]);
export const bookingStatusEnum = pgEnum("booking_status", ["provisional", "definite"]);

export const rooms = pgTable(
  "rooms",
  {
    id: text("id").primaryKey(), // slug, e.g. "great-hall"
    name: text("name").notNull(),
    seatedCapacity: integer("seated_capacity").notNull(),
    standingCapacity: integer("standing_capacity").notNull(),
    description: text("description").notNull(),
  },
  (t) => [
    check("rooms_capacity_positive", sql`${t.seatedCapacity} > 0 AND ${t.standingCapacity} >= ${t.seatedCapacity}`),
  ],
);

export const priceRules = pgTable(
  "price_rules",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id),
    dayType: dayTypeEnum("day_type").notNull(),
    hireFeePence: integer("hire_fee_pence").notNull(),
    /** Food & beverage minimum spend for the event, on top of the hire fee. */
    fbMinimumSpendPence: integer("fb_minimum_spend_pence").notNull(),
    depositPercent: integer("deposit_percent").notNull(),
  },
  (t) => [
    unique("price_rules_room_day_type").on(t.roomId, t.dayType),
    check("price_rules_non_negative", sql`${t.hireFeePence} >= 0 AND ${t.fbMinimumSpendPence} >= 0`),
    check("price_rules_deposit_range", sql`${t.depositPercent} BETWEEN 0 AND 100`),
  ],
);

export const bookings = pgTable(
  "bookings",
  {
    id: serial("id").primaryKey(),
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id),
    eventDate: date("event_date").notNull(), // "YYYY-MM-DD", venue-local date
    status: bookingStatusEnum("status").notNull(),
    label: text("label").notNull(),
  },
  // One event per room per day: the venue hires rooms by the day.
  (t) => [unique("bookings_room_date").on(t.roomId, t.eventDate)],
);
