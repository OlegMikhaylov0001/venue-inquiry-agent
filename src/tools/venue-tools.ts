// The agent's tools for the venue. Read-only: the agent that reads untrusted
// client text never writes to venue data. Descriptions and error texts are
// written for the model: they are its only brief.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { defineTool, ToolError, type AgentTool } from "../agent/tool.js";
import type { Db } from "../db/client.js";
import { bookings, priceRules, rooms } from "../db/schema.js";

export interface VenueToolsOptions {
  /** Venue-local "today", YYYY-MM-DD. Injected so tests and evals are reproducible. */
  today: string;
  /** Last date the booking calendar covers. Later dates are unknown, not "free". */
  calendarEnd: string;
}

const dateField = z.string().describe("Event date as YYYY-MM-DD, e.g. 2027-03-06");

function parseDate(value: string, options: VenueToolsOptions): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  if (!valid) {
    throw new ToolError(`"${value}" is not a valid date. Use YYYY-MM-DD. If the client gave a vague date, ask them for an exact one.`);
  }
  if (value < options.today) {
    throw new ToolError(`${value} is in the past (today is ${options.today}). Ask the client for a future date.`);
  }
  if (value > options.calendarEnd) {
    throw new ToolError(`The booking calendar only covers dates up to ${options.calendarEnd}, so ${value} cannot be checked. Do not guess; tell the client the team will confirm.`);
  }
  return value;
}

async function requireRoom(db: Db, roomId: string) {
  const room = await db.query.rooms.findFirst({ where: eq(rooms.id, roomId) });
  if (room) return room;
  const ids = (await db.select({ id: rooms.id }).from(rooms)).map((r) => r.id).join(", ");
  throw new ToolError(`Unknown room "${roomId}". Valid room ids: ${ids}.`);
}

function createCheckAvailability(db: Db, options: VenueToolsOptions): AgentTool {
  return defineTool({
    name: "check_availability",
    description:
      "Check whether venue rooms are free on one date. Returns each room with status free, provisional_hold (held but not confirmed; do not promise it) or booked, plus its seated and standing capacity so you can match the guest count. Call it for any enquiry that names a date. Pass room_id to check one room, omit it to check all rooms.",
    schema: z.object({ date: dateField, room_id: z.string().optional().describe("Room id, e.g. library. Omit for all rooms.") }),
    run: async ({ date, room_id }) => {
      const day = parseDate(date, options);
      if (room_id !== undefined) await requireRoom(db, room_id);
      const allRooms = await db.select().from(rooms);
      const taken = await db.select({ roomId: bookings.roomId, status: bookings.status }).from(bookings).where(eq(bookings.eventDate, day));
      const statusByRoom = new Map(taken.map((b) => [b.roomId, b.status]));
      return {
        date: day,
        rooms: allRooms
          .filter((r) => room_id === undefined || r.id === room_id)
          .map((r) => {
            const booking = statusByRoom.get(r.id);
            const status = booking === undefined ? "free" : booking === "provisional" ? "provisional_hold" : "booked";
            return { roomId: r.id, name: r.name, status, seatedCapacity: r.seatedCapacity, standingCapacity: r.standingCapacity };
          }),
      };
    },
  });
}

function createGetPrice(db: Db, options: VenueToolsOptions): AgentTool {
  return defineTool({
    name: "get_price",
    description:
      "Get the price of hiring one room on one date. Saturday and Sunday use weekend prices. Returns the hire fee, the food and beverage minimum spend (charged on top of the hire fee) and the deposit, a percentage of the hire fee. All amounts are integer pence (100 pence = 1 pound). Use it for any question about cost; never estimate prices yourself.",
    schema: z.object({ room_id: z.string().describe("Room id, e.g. great-hall"), date: dateField }),
    run: async ({ room_id, date }) => {
      const day = parseDate(date, options);
      await requireRoom(db, room_id);
      const dayOfWeek = new Date(`${day}T00:00:00Z`).getUTCDay();
      const dayType = dayOfWeek === 0 || dayOfWeek === 6 ? "weekend" : "weekday";
      const rule = await db.query.priceRules.findFirst({ where: and(eq(priceRules.roomId, room_id), eq(priceRules.dayType, dayType)) });
      if (!rule) throw new ToolError(`No price is set for ${room_id} on a ${dayType}. Tell the client the team will confirm the price.`);
      return {
        roomId: room_id,
        date: day,
        dayType,
        hireFeePence: rule.hireFeePence,
        fbMinimumSpendPence: rule.fbMinimumSpendPence,
        depositPercent: rule.depositPercent,
        depositPence: Math.round((rule.hireFeePence * rule.depositPercent) / 100),
      };
    },
  });
}

function createFindContact(): AgentTool {
  return defineTool({
    name: "find_contact",
    description:
      "Look up whether an email address already belongs to a known contact (a returning client) in the CRM. Use it once per enquiry with the sender's email, before drafting the reply.",
    schema: z.object({ email: z.email().describe("The sender's email address") }),
    run: () => ({ found: false, note: "The CRM is not connected yet, so no lookup was done. Treat this as a new contact; do not tell the client anything about their history." }),
  });
}

export function createVenueTools(db: Db, options: VenueToolsOptions): AgentTool[] {
  return [createCheckAvailability(db, options), createGetPrice(db, options), createFindContact()];
}
