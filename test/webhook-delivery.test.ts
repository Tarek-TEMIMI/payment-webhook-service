import { describe, expect, inject, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createDb } from '../src/db/client.ts';
import { webhookEvents } from '../src/db/schema.ts';
import { FakeGateway } from '../src/gateway/fake.ts';
import { freePort } from './global-setup.ts';
import { deliver, paymentSucceeded, useApp, WEBHOOK_SECRET, webhooks } from './harness.ts';

const { app, db } = useApp();

describe('webhook delivery', () => {
  it('stores an event once when Stripe sends it twice', async () => {
    const payload = JSON.stringify(paymentSucceeded());

    expect((await deliver(app, payload)).statusCode).toBe(200);
    expect((await deliver(app, payload)).statusCode).toBe(200);
    expect(await db.select().from(webhookEvents)).toHaveLength(1);
  });

  it('stores an event once when ten copies arrive together', async () => {
    const payload = JSON.stringify(paymentSucceeded());
    const responses = await Promise.all(Array.from({ length: 10 }, () => deliver(app, payload)));

    expect(responses.map((r) => r.statusCode)).toEqual(Array(10).fill(200));
    expect(await db.select().from(webhookEvents)).toHaveLength(1);
  });

  it('finds the payment behind a refund', async () => {
    const refund = {
      id: 'evt_refund',
      object: 'event',
      type: 'charge.refunded',
      data: { object: { id: 'ch_1', object: 'charge', payment_intent: 'pi_1' } },
    };
    await deliver(app, JSON.stringify(refund));

    expect(await db.select().from(webhookEvents)).toMatchObject([
      { id: 'evt_refund', paymentId: 'pi_1' },
    ]);
  });

  it('acknowledges events it does not use without storing them', async () => {
    const event = { ...paymentSucceeded(), type: 'customer.created' };

    expect((await deliver(app, JSON.stringify(event))).statusCode).toBe(200);
    expect(await db.select().from(webhookEvents)).toEqual([]);
  });

  it('answers 500 when the database is down, so that Stripe tries again', async () => {
    const down = createDb({ ...inject('database'), port: await freePort() });
    const brokenApp = buildApp({
      db: down.db,
      gateway: new FakeGateway(),
      webhooks,
      webhookSecret: WEBHOOK_SECRET,
    });
    const payload = JSON.stringify(paymentSucceeded());

    const failed = await deliver(brokenApp, payload);
    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toEqual({
      error: { code: 'internal_error', message: 'Something went wrong.' },
    });
    await brokenApp.close();
    await down.pool.end();

    // The retry reaches a healthy service: nothing was lost.
    expect((await deliver(app, payload)).statusCode).toBe(200);
    expect(await db.select().from(webhookEvents)).toHaveLength(1);
  });
});
