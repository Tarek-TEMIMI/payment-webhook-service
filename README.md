# payment-webhook-service

A small TypeScript service that charges an order **once, for the right amount**, even when Stripe's webhooks arrive twice, late or in the wrong order.

It is a demonstration project, not a product. It is kept small so that you can read all of it.

## The problem

Taking a payment looks like one request. In practice:

- a customer double-clicks, and two orders are created;
- Stripe [may send the same event more than once, and does not guarantee order](https://docs.stripe.com/webhooks);
- the process can die between "mark as paid" and "deliver";
- a payment can be genuine and still have the wrong amount.

Each of these either loses money or delivers twice.

## How it works

```mermaid
flowchart LR
  C[Client] -->|POST /orders<br>Idempotency-Key| O[Create order]
  O --> DB[(PostgreSQL)]
  O -->|create payment| S[Stripe]
  S -->|signed webhook| W[Verify and store]
  W --> DB
  DB -->|one waiting event| K[Worker]
  K -->|read the payment again| S
  K -->|status, delivery, event done<br>in one transaction| DB
```

1. **Order.** A unique idempotency key makes a repeated request return the same order. The same key with a different body is refused.
2. **Webhook.** The signature is checked on the raw bytes, the event is stored under Stripe's event ID, and the service answers 200. If storing fails, it answers 500 and Stripe sends the event again.
3. **Worker.** It takes one event, locks the order, and reads the current payment from Stripe. The event only says that something changed; Stripe says what is true now.
4. **Decision.** Order, currency and amount must match. If they do not, the order goes to review and nothing is delivered.

## Run it

You need Node 22 or later. You do not need Docker, a database or a Stripe account: the tests start their own PostgreSQL.

```sh
npm ci
npm test
```

To run the server, start a PostgreSQL database, copy `.env.example` to `.env`, fill it in, then run `npm start`. The default `fake` gateway accepts orders but nobody pays them, so the tests are the place to see the full flow.

## Where to look

| File                                             | What it shows                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------ |
| [`src/worker/decide.ts`](src/worker/decide.ts)   | Every business rule, in one pure function                                |
| [`src/worker/process.ts`](src/worker/process.ts) | Claim, lock, apply and retry in one transaction                          |
| [`src/orders/service.ts`](src/orders/service.ts) | Idempotent creation                                                      |
| [`test/worker.test.ts`](test/worker.test.ts)     | Concurrent workers, early refunds, a worker that dies between two writes |
| [`docs/decisions.md`](docs/decisions.md)         | Why it is built this way, and what each choice costs                     |

## Limits

- It has never run against a real Stripe account. The Stripe client is tested against a local server that answers with the documented fields.
- KWD amounts are sent in thousandths, untouched. Stripe's currencies page did not give me a rule for three-decimal currencies, so this needs a check with a test account.
- Nobody is alerted when an order or an event needs review.
- An event that kills the process itself is not counted as a failed attempt.
- There is no authentication on `POST /orders`: a real service would sit behind one.

## How it was made

I specified this project and reviewed it; the code was written with AI agents (Claude Code). To check the tests themselves, I had faults put into the code on purpose, such as a missing lock or a skipped amount check, and made sure a test failed for each one.

## Licence

[MIT](LICENSE)
