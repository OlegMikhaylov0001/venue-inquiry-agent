# venue-inquiry-agent

An AI agent for inbound event inquiries at a venue. A client writes "80 guests on
14 March, dinner and drinks — how much?"; the agent checks room availability,
prices the event and drafts a reply. The goal is that **nothing is written to the
CRM or sent to the client until a venue manager approves it.**

TypeScript, PostgreSQL (Drizzle). The tool-use loop is written by hand, without an
agent framework, so that the audit log, error handling, cost accounting and the
future approval step are explicit and testable.

**Work in progress.** The sections below separate what works today from what is
planned.

## What works today

- **Tool-use loop** — step limit, tool errors returned to the model, stop-reason
  handling, parallel tool calls. Tested against a scripted fake model.
- **Venue tools** on PostgreSQL: `check_availability` and `get_price`.
  `find_contact` is a placeholder that says the CRM is not connected.
- **Audit** — one row per inquiry (model, outcome, tokens, estimated cost) and one
  row per tool call (step, arguments, result or error, duration).
- **Evals** — 15 inquiries, including prompt injection, run 3 times each with
  deterministic checks. On Gemini 3.5 Flash Lite: 42/45 runs passed before a
  prompt fix, 44/45 after it (16 December 2026). Run by hand, not yet in CI.

The model behind the loop is currently **Gemini** (free tier, synthetic data
only). Messages and tools use the Anthropic SDK types; the Anthropic API adapter
is not written yet.

## Not done yet

- Anthropic API adapter
- HubSpot: contact lookup, draft lead and reply, idempotency per inbound message
- Telegram: inquiry intake and manager approval
- Evals in CI, more cases, model comparison
- MCP server exposing the same tools
- Deployment and demo

## Safety design

The agent reads untrusted client text, so the model gets only read and draft
tools. Writes to the CRM and messages to the client will happen in plain code,
after a manager approves them, so a prompt injection has no tool that reaches a
write.

## Audit and personal data

Emails and phone numbers are masked before they are stored. **Names are not
masked**, and phone numbers written without a leading `+` or `0` are not
recognised. If an audit row cannot be written, the run fails.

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

With a `GEMINI_API_KEY` from Google AI Studio in `.env`:

```bash
npm run try:inquiries   # five sample inquiries
npm run eval            # the eval set; re-seeds the test database
```

Tests refuse to run against a database whose name does not end with `_test`.

## Venue data

A fictional venue with three rooms (Great Hall, The Library, Garden Room),
weekday and weekend prices with a food and beverage minimum spend and a deposit
percentage, and a deterministic booking pattern — including one date when every
room is taken — so tests and evals are reproducible. Money is stored as integer
pence.
