import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { orders } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import type { Payment, PaymentGateway } from '../gateway/types.ts';

export const CreateOrder = z.strictObject({
  amountMinor: z.int().positive().max(99_999_999),
  currency: z.enum(['eur', 'usd', 'kwd']),
});
export type CreateOrder = z.infer<typeof CreateOrder>;

export interface OrderDeps {
  db: Db;
  gateway: PaymentGateway;
}

type Order = typeof orders.$inferSelect;

/**
 * Creates an order and its payment, at most once per idempotency key.
 *
 * The order row is committed before the gateway is called. If the process stops
 * between the two, repeating the request finds the row and finishes the job.
 */
export async function createOrder(
  deps: OrderDeps,
  idempotencyKey: string,
  input: CreateOrder,
): Promise<{ order: Order; payment: Payment; replayed: boolean }> {
  const requestHash = hashRequest(input);

  const [created] = await deps.db
    .insert(orders)
    .values({ idempotencyKey, requestHash, ...input })
    .onConflictDoNothing({ target: orders.idempotencyKey })
    .returning();

  const order = created ?? (await findByKey(deps.db, idempotencyKey));
  if (order.requestHash !== requestHash) {
    throw new AppError(
      409,
      'idempotency_key_reused',
      'This Idempotency-Key was already used with a different request body.',
    );
  }

  return { order, payment: await ensurePayment(deps, order), replayed: !created };
}

async function ensurePayment({ db, gateway }: OrderDeps, order: Order): Promise<Payment> {
  const payment = await callGateway(() =>
    order.paymentId
      ? gateway.getPayment(order.paymentId)
      : gateway.createPayment({
          orderId: order.id,
          amountMinor: order.amountMinor,
          currency: order.currency,
        }),
  );
  if (!order.paymentId) {
    // Two identical requests can get here together. The gateway gives both the
    // same payment, and only the first one writes it.
    await db
      .update(orders)
      .set({ paymentId: payment.id })
      .where(and(eq(orders.id, order.id), isNull(orders.paymentId)));
  }
  return payment;
}

async function callGateway(call: () => Promise<Payment>): Promise<Payment> {
  try {
    return await call();
  } catch (cause) {
    throw new AppError(
      502,
      'gateway_error',
      'The payment could not be prepared. Retry with the same Idempotency-Key.',
      { cause },
    );
  }
}

async function findByKey(db: Db, idempotencyKey: string): Promise<Order> {
  const [order] = await db.select().from(orders).where(eq(orders.idempotencyKey, idempotencyKey));
  if (!order) throw new Error('order vanished after an idempotency conflict');
  return order;
}

/** Hashes the validated fields, so key order and whitespace do not matter. */
function hashRequest({ amountMinor, currency }: CreateOrder): string {
  return createHash('sha256')
    .update(JSON.stringify([amountMinor, currency]))
    .digest('hex');
}
