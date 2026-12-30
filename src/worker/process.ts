import { and, asc, eq, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { fulfillments, orders, webhookEvents } from '../db/schema.ts';
import type { PaymentGateway } from '../gateway/types.ts';
import { decide } from './decide.ts';

/** With the doubling delays below, about four and a half hours of retries. */
export const MAX_ATTEMPTS = 14;

export interface WorkerDeps {
  db: Db;
  gateway: PaymentGateway;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Event = typeof webhookEvents.$inferSelect;

/**
 * Processes one waiting event. Returns false when there is nothing to do.
 *
 * Claiming the event, changing the order, recording the delivery and closing
 * the event are one transaction. If the process dies at any point, PostgreSQL
 * undoes all of it and releases the event for another worker.
 *
 * The cost: the transaction stays open while Stripe answers, which is why the
 * Stripe client has a short timeout.
 */
export async function processNextEvent({ db, gateway }: WorkerDeps): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [event] = await tx
      .select()
      .from(webhookEvents)
      .where(and(eq(webhookEvents.status, 'pending'), lte(webhookEvents.nextAttemptAt, sql`now()`)))
      .orderBy(asc(webhookEvents.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!event) return false;

    try {
      // A savepoint: a failure undoes the work but keeps our claim on the event.
      await tx.transaction((work) => applyEvent(work, gateway, event));
    } catch (error) {
      await scheduleRetry(tx, event, error);
    }
    return true;
  });
}

async function applyEvent(tx: Tx, gateway: PaymentGateway, event: Event): Promise<void> {
  // The order lock makes two events about one payment wait for each other.
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.paymentId, event.paymentId))
    .for('update');
  // Can be a matter of timing: the event may arrive before the order is saved.
  if (!order) throw new Error(`no order for payment ${event.paymentId}`);

  // Read under the lock, so a slower worker can never apply an older answer.
  const decision = decide(order, await gateway.getPaymentDetails(event.paymentId));
  const updateOrder = (values: Partial<typeof orders.$inferInsert>) =>
    tx.update(orders).set(values).where(eq(orders.id, order.id));

  switch (decision.action) {
    case 'retry':
      throw new Error(decision.reason);
    case 'pay':
      await updateOrder({ status: 'paid', refundedMinor: decision.refundedMinor });
      // Stands for the real effect. Its primary key is the order: the database
      // itself refuses a second delivery.
      await tx.insert(fulfillments).values({ orderId: order.id });
      break;
    case 'refund':
      await updateOrder({
        refundedMinor: decision.refundedMinor,
        ...(decision.full ? { status: 'refunded' as const } : {}),
      });
      break;
    case 'review':
      await updateOrder({ status: 'needs_review', reviewReason: decision.reason });
      break;
  }

  await tx.update(webhookEvents).set({ status: 'processed' }).where(eq(webhookEvents.id, event.id));
}

/** Waits 2, 4, 8… seconds, then stops and leaves the event for a person. */
async function scheduleRetry(tx: Tx, event: Event, error: unknown): Promise<void> {
  const attempts = event.attempts + 1;
  await tx
    .update(webhookEvents)
    .set({
      attempts,
      status: attempts >= MAX_ATTEMPTS ? 'needs_review' : 'pending',
      nextAttemptAt: sql`now() + make_interval(secs => ${2 ** attempts})`,
      lastError: (error instanceof Error ? error.message : String(error)).slice(0, 500),
    })
    .where(eq(webhookEvents.id, event.id));
}
