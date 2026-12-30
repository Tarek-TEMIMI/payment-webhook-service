import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { orders } from '../src/db/schema.ts';
import { useApp } from './harness.ts';

const { app, db, gateway } = useApp();
const body = { amountMinor: 4_990, currency: 'eur' };

function post(payload: unknown, key?: string) {
  return app.inject({
    method: 'POST',
    url: '/orders',
    headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    payload: JSON.stringify(payload),
  });
}

describe('order creation', () => {
  it('creates an order and its payment', async () => {
    const response = await post(body, randomUUID());

    expect(response.statusCode).toBe(201);
    expect(response.headers['idempotent-replayed']).toBeUndefined();
    expect(response.json()).toMatchObject({ ...body, status: 'pending' });
    const [order] = await db.select().from(orders);
    expect(gateway.payments.get(order?.paymentId ?? '')?.clientSecret).toBe(
      response.json().clientSecret,
    );
  });

  it('returns the same order when the request is repeated', async () => {
    const key = randomUUID();
    const first = await post(body, key);
    const second = await post({ currency: 'eur', amountMinor: 4_990 }, key);

    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());
    expect(await db.select().from(orders)).toHaveLength(1);
  });

  it('creates one order and one payment from ten identical requests sent together', async () => {
    const paymentsBefore = gateway.payments.size;
    const key = randomUUID();
    const responses = await Promise.all(Array.from({ length: 10 }, () => post(body, key)));

    expect(responses.map((r) => r.statusCode)).toEqual(Array(10).fill(201));
    expect(new Set(responses.map((r) => r.body)).size).toBe(1);
    expect(await db.select().from(orders)).toHaveLength(1);
    expect(gateway.payments.size - paymentsBefore).toBe(1);
  });

  it('refuses a key reused with a different body', async () => {
    const key = randomUUID();
    await post(body, key);
    const response = await post({ ...body, amountMinor: 1 }, key);

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('idempotency_key_reused');
    expect(await db.select().from(orders)).toMatchObject([body]);
  });

  it('finishes the same order when the gateway fails and the client retries', async () => {
    const key = randomUUID();
    gateway.failNext = true;
    expect((await post(body, key)).statusCode).toBe(502);

    expect((await post(body, key)).statusCode).toBe(201);
    const rows = await db.select().from(orders);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.paymentId).toMatch(/^pi_fake_/);
  });

  it.each([
    ['no idempotency key', body, undefined],
    ['a decimal amount', { ...body, amountMinor: 49.9 }, 'key'],
    ['a zero amount', { ...body, amountMinor: 0 }, 'key'],
    ['an amount sent as text', { ...body, amountMinor: '4990' }, 'key'],
    ['an unknown currency', { ...body, currency: 'xyz' }, 'key'],
    ['an unexpected field', { ...body, status: 'paid' }, 'key'],
  ])('rejects %s', async (_case, payload, key) => {
    expect((await post(payload, key)).statusCode).toBe(400);
    expect(await db.select().from(orders)).toEqual([]);
  });
});
