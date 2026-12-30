# payment-webhook-service

Public demo: charge an order once, for the right amount, whatever order or number of times Stripe's webhooks arrive. Not used in production. Everything in this repository is in English.

## Rules

- New code only: nothing copied from client projects, no client names.
- No secrets. `.env.example` holds placeholders only.
- Stay under 800 lines in `src/`: a reviewer should read it in ten minutes.
- Nothing is pushed or published without Tarek's explicit approval.
- A test comes from Stripe's documented behaviour, never from what the code does.

## Commands

`npm test` (starts its own PostgreSQL) · `npm run check` (types, lint, tests) · `npm run db:generate` (after a schema change)

## Layout

`src/orders` idempotent creation · `src/webhooks` signature and storage · `src/worker` decision, processing, loop · `src/gateway` Stripe and the fake · `src/db` schema and migrations · `test` one file per topic

## Status

- T1 done: idempotent orders, signed and deduplicated webhook reception.
- T2 done: worker (claim, verify against Stripe, apply once, retry), full and partial refunds.
- T3 next: README, decisions, licence, secret scan, fresh-clone check, then Tarek's review before publishing.

## Known limits, to state in the README

- Never run against a real Stripe account. The client is tested against a local server answering with the documented fields.
- KWD amounts are sent in thousandths. Stripe's currencies page (read 2026-12-30) has no rule for three-decimal currencies: check with a test account.
- The worker holds a transaction and a database connection while Stripe answers (10 s timeout).
- An event that kills the process itself is not counted as an attempt.
- Nothing alerts a person when an order or an event reaches `needs_review`.
- `fulfillments` stands for the real effect. An external effect (e-mail, shipping API) would need its own idempotency.
