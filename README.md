# venue-inquiry-agent

An AI agent that handles inbound event inquiries for a venue: a client writes
"80 guests on 14 March, dinner and drinks — how much?", and the agent looks up
the contact in HubSpot, checks room availability, prices the event, and drafts a
lead and a reply. **Nothing is written to the CRM or sent to the client until a
venue manager approves it in Telegram.**

Built with TypeScript and the official Anthropic SDK. The tool-use loop is
written by hand — no agent framework — so that the human-approval step, the
audit log, retries and cost accounting are explicit and testable.

> Status: work in progress. Done: project skeleton, venue data, and the tool-use
> loop (step limit, tool errors returned to the model, stop-reason handling,
> parallel tool calls) tested against a scripted fake model. Next: the Anthropic
> SDK adapter and the venue tools.

## Design (planned)

- **Read tools for the model:** `find_contact`, `check_availability`, `get_price`.
- **Draft tools for the model:** `create_lead`, `draft_reply` — they only write
  drafts to this app's own database.
- **Writes happen in plain code, after approval:** upsert the HubSpot contact,
  create the deal, send the reply. The agent that reads untrusted client text has
  no tool that can change the CRM — prompt injection cannot reach a write.
- **Reliability:** step limit, retries on transient tool errors, idempotency per
  inbound message, one audit row per tool call, cost per inquiry.
- **Evals:** 30–50 inquiries with expected tool calls (including prompt-injection
  and tool-failure cases), run in CI.
- **MCP:** the same tools exposed as an MCP server.

## Run locally

Requires Node 24+ and a local PostgreSQL.

```bash
cp .env.example .env
createdb venue_agent && createdb venue_agent_test
npm install
npm run db:push
DATABASE_URL=postgres://localhost:5432/venue_agent_test npm run db:push
npm run seed          # demo venue: 3 rooms, prices, 60 days of bookings
npm run check         # typecheck + lint + tests
```

Tests refuse to run against a database whose name does not end with `_test`.

## Venue data

Fictional venue with three rooms (Great Hall, The Library, Garden Room),
weekday/weekend prices with a food & beverage minimum spend and a deposit
percentage, and a deterministic booking pattern — including one date when every
room is taken — so tests and evals are reproducible. Money is stored as integer
pence.
