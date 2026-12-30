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

`src/orders` idempotent creation · `src/webhooks` signature and storage · `src/gateway` Stripe and the fake · `src/db` schema and migrations · `test` one file per topic

## Status

- T1 done: idempotent orders, signed and deduplicated webhook reception.
- T2 next: worker (claim, verify amount and currency, apply once, retry), refunds, three-decimal currencies.
- T3: README, decisions, secret scan, fresh-clone check, then review before publishing.
