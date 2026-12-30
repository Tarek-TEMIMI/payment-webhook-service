import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fulfillments, orders, webhookEvents } from '../src/db/schema.ts';
import { startWorker } from '../src/worker/loop.ts';
import { MAX_ATTEMPTS, processNextEvent } from '../src/worker/process.ts';
import { chargeRefunded, deliver, paymentSucceeded, useApp } from './harness.ts';

const { app, db, pool, gateway } = useApp();
const deps = { db, gateway };

afterEach(() => vi.restoreAllMocks());

async function placeOrder(amountMinor = 4_990, currency = 'eur') {
  const response = await app.inject({
    method: 'POST',
    url: '/orders',
    headers: { 'idempotency-key': randomUUID() },
    payload: { amountMinor, currency },
  });
  const { id } = response.json<{ id: string }>();
  const order = await getOrder(id);
  if (!order.paymentId) throw new Error('order has no payment');
  return { id, paymentId: order.paymentId };
}

async function getOrder(id: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) throw new Error('order not found');
  return order;
}

const send = (event: object) => deliver(app, JSON.stringify(event));
const deliveries = () => db.select().from(fulfillments);
const events = () => db.select().from(webhookEvents);
const makeRetriesDue = () => db.update(webhookEvents).set({ nextAttemptAt: sql`now()` });

async function drain() {
  while (await processNextEvent(deps));
}

describe('paying an order', () => {
  it('marks the order paid and delivers it', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));
    await drain();

    expect((await getOrder(id)).status).toBe('paid');
    expect(await deliveries()).toMatchObject([{ orderId: id }]);
    expect(await events()).toMatchObject([{ status: 'processed', attempts: 0 }]);
  });

  it('delivers once when two different events report the same payment', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));
    await send(paymentSucceeded({ paymentId }));
    await drain();

    expect((await getOrder(id)).status).toBe('paid');
    expect(await deliveries()).toHaveLength(1);
    expect(await events()).toMatchObject([{ status: 'processed' }, { status: 'processed' }]);
  });

  it('makes workers wait for each other when they hold events about one payment', async () => {
    const { paymentId } = await placeOrder();
    gateway.pay(paymentId);
    for (let i = 0; i < 6; i++) await send(paymentSucceeded({ paymentId }));

    const gate = holdGateway();
    const first = processNextEvent(deps);
    await gate.reached;
    const others = Promise.all(Array.from({ length: 5 }, () => processNextEvent(deps)));
    // Long enough for the others to finish, if nothing made them wait.
    await Promise.race([others, sleep(500)]);
    gate.release();
    await Promise.all([first, others]);

    expect(await deliveries()).toHaveLength(1);
    // No attempt failed: nobody acted on an order that was already changing.
    expect(await events()).toMatchObject(Array(6).fill({ status: 'processed', attempts: 0 }));
  });

  it('lets a second worker continue while the first waits for the gateway', async () => {
    const slow = await placeOrder();
    const quick = await placeOrder();
    gateway.pay(slow.paymentId);
    gateway.pay(quick.paymentId);
    await send(paymentSucceeded({ paymentId: slow.paymentId }));
    await send(paymentSucceeded({ paymentId: quick.paymentId }));

    const gate = holdGateway();
    const first = processNextEvent(deps);
    await gate.reached;
    expect(await processNextEvent(deps)).toBe(true);
    expect((await getOrder(quick.id)).status).toBe('paid');
    expect((await getOrder(slow.id)).status).toBe('pending');

    gate.release();
    await first;
    expect((await getOrder(slow.id)).status).toBe('paid');
  });

  it('keeps a three-decimal amount exact', async () => {
    const { id, paymentId } = await placeOrder(12_345, 'kwd'); // 12.345 KWD
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));
    await drain();

    expect(await getOrder(id)).toMatchObject({ amountMinor: 12_345, status: 'paid' });
  });
});

describe('payments that do not match', () => {
  it.each([
    ['a lower amount', { receivedMinor: 4_989 }, 'expected amount 4990, received 4989'],
    ['a higher amount', { receivedMinor: 4_991 }, 'expected amount 4990, received 4991'],
    ['another currency', { currency: 'usd' }, 'expected currency eur, received usd'],
    ['another order', { orderId: randomUUID() }, 'payment belongs to another order'],
    ['no order', { orderId: null }, 'payment belongs to another order'],
  ])('sends %s to review without delivering', async (_case, overrides, reviewReason) => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId, overrides);
    await send(paymentSucceeded({ paymentId }));
    await drain();

    expect(await getOrder(id)).toMatchObject({ status: 'needs_review', reviewReason });
    expect(await deliveries()).toEqual([]);
  });

  it('leaves an order under review to a person, even if later events look right', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId, { receivedMinor: 1 });
    await send(paymentSucceeded({ paymentId }));
    await drain();
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));
    await drain();

    expect((await getOrder(id)).status).toBe('needs_review');

    gateway.pay(paymentId, { refundedMinor: 4_990 });
    await send(chargeRefunded(paymentId));
    await drain();
    expect((await getOrder(id)).status).toBe('needs_review');
    expect(await deliveries()).toEqual([]);
  });
});

describe('refunds', () => {
  it('refunds a paid order', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));
    await drain();
    gateway.pay(paymentId, { refundedMinor: 4_990 });
    await send(chargeRefunded(paymentId));
    await drain();

    expect(await getOrder(id)).toMatchObject({ status: 'refunded', refundedMinor: 4_990 });
  });

  it('never delivers when the refund arrives before the payment', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId, { refundedMinor: 4_990 });
    await send(chargeRefunded(paymentId));
    await drain();
    await send(paymentSucceeded({ paymentId }));
    await drain();

    expect((await getOrder(id)).status).toBe('refunded');
    expect(await deliveries()).toEqual([]);
  });

  it('keeps the order paid after a partial refund, then closes it when the rest is refunded', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId, { refundedMinor: 1_000 });
    await send(paymentSucceeded({ paymentId }));
    await drain();
    expect(await getOrder(id)).toMatchObject({ status: 'paid', refundedMinor: 1_000 });

    gateway.pay(paymentId, { refundedMinor: 1_500 });
    await send(chargeRefunded(paymentId));
    await drain();
    expect(await getOrder(id)).toMatchObject({ status: 'paid', refundedMinor: 1_500 });

    gateway.pay(paymentId, { refundedMinor: 4_990 });
    await send(chargeRefunded(paymentId));
    await drain();
    expect(await getOrder(id)).toMatchObject({ status: 'refunded', refundedMinor: 4_990 });
    expect(await deliveries()).toHaveLength(1);
  });
});

describe('failures', () => {
  it('retries later when the gateway is down, then succeeds', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));
    vi.spyOn(gateway, 'getPaymentDetails').mockRejectedValueOnce(new Error('gateway down'));

    expect(await processNextEvent(deps)).toBe(true);
    expect(await events()).toMatchObject([
      { status: 'pending', attempts: 1, lastError: 'gateway down' },
    ]);
    expect(await processNextEvent(deps)).toBe(false); // not due yet

    await makeRetriesDue();
    await drain();
    expect((await getOrder(id)).status).toBe('paid');
    expect(await deliveries()).toHaveLength(1);
  });

  it('waits when the gateway does not show the payment as successful yet', async () => {
    const { id, paymentId } = await placeOrder();
    await send(paymentSucceeded({ paymentId }));
    await drain();
    expect((await getOrder(id)).status).toBe('pending');
    expect(await events()).toMatchObject([{ status: 'pending', attempts: 1 }]);

    gateway.pay(paymentId);
    await makeRetriesDue();
    await drain();
    expect((await getOrder(id)).status).toBe('paid');
  });

  it('stops after the last attempt and keeps the event for a person', async () => {
    await send(paymentSucceeded({ paymentId: 'pi_unknown' }));
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await makeRetriesDue();
      expect(await processNextEvent(deps)).toBe(true);
    }
    await makeRetriesDue();

    expect(await processNextEvent(deps)).toBe(false);
    expect(await events()).toMatchObject([
      {
        status: 'needs_review',
        attempts: MAX_ATTEMPTS,
        lastError: 'no order for payment pi_unknown',
      },
    ]);
  });

  it('leaves nothing half done when the worker dies between two writes', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));

    // Block the delivery, so the worker stops right after marking the order paid.
    const blocker = await pool.connect();
    await blocker.query('begin; lock table fulfillments in share mode');
    const { rows: self } = await blocker.query('select pg_backend_pid() as pid');
    const dying = processNextEvent(deps).then(
      () => 'finished',
      () => 'died',
    );
    const pid = await vi.waitFor(async () => {
      const { rows } = await blocker.query(
        'select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))',
        [self[0].pid],
      );
      expect(rows).toHaveLength(1);
      return rows[0].pid;
    });
    // For PostgreSQL, a killed process and a cut connection are the same thing.
    await blocker.query('select pg_terminate_backend($1)', [pid]);
    expect(await dying).toBe('died');
    await blocker.query('rollback');
    blocker.release();

    expect((await getOrder(id)).status).toBe('pending');
    expect(await deliveries()).toEqual([]);

    await drain();
    expect((await getOrder(id)).status).toBe('paid');
    expect(await deliveries()).toHaveLength(1);
  });
});

describe('worker loop', () => {
  it('picks up new events and finishes the current one before stopping', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId);
    const gate = holdGateway();
    const worker = startWorker(deps, { pollMs: 10 });
    await send(paymentSucceeded({ paymentId }));

    await gate.reached;
    const stopped = worker.stop();
    gate.release();
    await stopped;

    expect((await getOrder(id)).status).toBe('paid');
  });

  it('survives a database error', async () => {
    const { id, paymentId } = await placeOrder();
    gateway.pay(paymentId);
    await send(paymentSucceeded({ paymentId }));
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('connection lost'));
    const onError = vi.fn();
    const worker = startWorker(deps, { pollMs: 10, onError });

    await vi.waitFor(async () => expect((await getOrder(id)).status).toBe('paid'));
    await worker.stop();
    expect(onError).toHaveBeenCalledOnce();
  });
});

/** Makes the next gateway read wait until released. */
function holdGateway() {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const original = gateway.getPaymentDetails.bind(gateway);
  vi.spyOn(gateway, 'getPaymentDetails').mockImplementationOnce(async (id) => {
    reached.resolve();
    await released.promise;
    return original(id);
  });
  return { reached: reached.promise, release: released.resolve };
}
