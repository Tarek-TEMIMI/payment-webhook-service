# Decisions

Each choice, the reason for it, and what it costs.

## 1. Store the webhook first, process it later

The webhook route checks the signature, inserts one row and answers 200. A worker does the rest.

**Why.** Stripe asks for a quick answer. Once the row is committed the event cannot be lost, however long the processing takes.

**Cost.** An order is marked as paid about a second later, not at once. The client has to cope with an order that is still `pending`.

## 2. Decide from the current payment, not from the event

The worker reads the payment again from Stripe. The event's content is not used, only its payment ID.

**Why.** Events can be repeated, late or out of order. If every event leads to the question "what is true now?", order stops mattering. A refund that arrives before the payment needs no special case.

**Cost.** One more API call per event, and processing stops while Stripe is unavailable. Retries cover that for about four and a half hours.

## 3. One transaction from claim to delivery

Claiming the event, updating the order, recording the delivery and closing the event are committed together. A savepoint inside it lets a failed attempt be undone and still be counted.

**Why.** If the process dies, PostgreSQL undoes everything and releases the event. There is no "in progress" state to clean up.

**Cost.** A database connection stays busy while Stripe answers, for up to ten seconds per try. With many more events I would claim an event with a short lease, call Stripe outside the transaction, then check the order again before writing.

## 4. PostgreSQL as the queue

Workers take events with `FOR UPDATE SKIP LOCKED`.

**Why.** The queue and the orders share a transaction, which a separate broker cannot offer. There is also one less system to run.

**Cost.** Workers poll once a second when idle. I would move to a real queue if polling became the bottleneck, or if other services needed the same events.

I did not use a Redis lock to drop duplicates. If the process dies after taking the lock and before doing the work, every later copy is ignored and the payment is lost.

## 5. Let the database refuse duplicates

Unique keys cover the idempotency key, the event ID, the payment ID and the delivery of each order. The code inserts and handles the conflict; it never checks first and inserts after.

**Why.** Two requests can both check, both find nothing, and both insert. A unique key has no such gap, and it still holds if the code above it has a bug.

**Cost.** This only protects effects stored in this database. An e-mail or a call to a shipping company cannot be rolled back. It would need its own row, written in the same transaction and sent afterwards with its own idempotency key.
