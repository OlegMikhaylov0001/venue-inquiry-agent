// Venue domain: the data the agent's read tools look at.
// Money is stored as integer pence — never floats.
import {
  boolean,
  check,
  date,
  doublePrecision,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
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

// Audit trail (see src/audit). PII is masked before it gets here.

export const runs = pgTable("runs", {
  id: serial("id").primaryKey(),
  model: text("model").notNull(),
  /** Null while running (or if the process was killed); "failed" when it threw. */
  outcome: text("outcome"),
  errorName: text("error_name"),
  steps: integer("steps").notNull().default(0),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  costUsd: doublePrecision("cost_usd"), // an estimate, not money owed
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const toolCalls = pgTable("tool_calls", {
  id: serial("id").primaryKey(),
  runId: integer("run_id")
    .notNull()
    .references(() => runs.id, { onDelete: "cascade" }),
  step: integer("step").notNull(),
  toolUseId: text("tool_use_id").notNull(),
  name: text("name").notNull(),
  input: jsonb("input").notNull(),
  result: text("result").notNull(),
  isError: boolean("is_error").notNull(),
  errorName: text("error_name"),
  durationMs: integer("duration_ms").notNull(),
});
