import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import Stripe from 'stripe';
import { afterAll, beforeEach, inject } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createDb } from '../src/db/client.ts';
import { FakeGateway } from '../src/gateway/fake.ts';

export const WEBHOOK_SECRET = 'whsec_test_only';
// No request is ever made with this key: only the local signature helpers are used.
export const { webhooks } = new Stripe('sk_test_unused');

/** One app per test file, on the shared database, emptied before each test. */
export function useApp() {
  const { db, pool } = createDb(inject('database'));
  const gateway = new FakeGateway();
  const app = buildApp({ db, gateway, webhooks, webhookSecret: WEBHOOK_SECRET });

  beforeEach(() => db.execute(sql`truncate orders, webhook_events, fulfillments`));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  return { app, db, pool, gateway };
}

export type App = ReturnType<typeof useApp>['app'];

export function paymentSucceeded(overrides: { id?: string; paymentId?: string } = {}) {
  return {
    id: overrides.id ?? `evt_${randomUUID()}`,
    object: 'event',
    type: 'payment_intent.succeeded',
    data: { object: { id: overrides.paymentId ?? `pi_${randomUUID()}`, object: 'payment_intent' } },
  };
}

/** Signs with Stripe's own helper, so the tests follow Stripe's format, not ours. */
export function sign(payload: string, options: { secret?: string; timestamp?: number } = {}) {
  return webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET, ...options });
}

export function deliver(app: App, payload: string, signature: string | undefined = sign(payload)) {
  return app.inject({
    method: 'POST',
    url: '/webhooks/stripe',
    headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    payload,
  });
}

export function chargeRefunded(paymentId: string) {
  return {
    id: `evt_${randomUUID()}`,
    object: 'event',
    type: 'charge.refunded',
    data: { object: { id: `ch_${randomUUID()}`, object: 'charge', payment_intent: paymentId } },
  };
}
