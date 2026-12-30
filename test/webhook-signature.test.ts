import { describe, expect, it } from 'vitest';
import { webhookEvents } from '../src/db/schema.ts';
import { deliver, paymentSucceeded, sign, useApp } from './harness.ts';

const { app, db } = useApp();
const payload = JSON.stringify(paymentSucceeded());

describe('webhook signature', () => {
  it('stores an event with a valid signature', async () => {
    const event = paymentSucceeded({ id: 'evt_1', paymentId: 'pi_1' });
    const response = await deliver(app, JSON.stringify(event));

    expect(response.statusCode).toBe(200);
    expect(await db.select().from(webhookEvents)).toMatchObject([
      { id: 'evt_1', type: 'payment_intent.succeeded', paymentId: 'pi_1', status: 'pending' },
    ]);
  });

  it('accepts a valid body whose JSON formatting is unusual', async () => {
    // Parsing and serialising again would change these bytes and break the signature.
    const spaced = JSON.stringify(paymentSucceeded(), null, 4);
    expect((await deliver(app, spaced)).statusCode).toBe(200);
  });

  const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
  it.each([
    ['made with another secret', payload, sign(payload, { secret: 'whsec_wrong' })],
    ['older than the tolerance', payload, sign(payload, { timestamp: tenMinutesAgo })],
    ['malformed', payload, 'not-a-signature'],
    ['made for another body', payload.replace('succeeded', 'succeeded '), sign(payload)],
  ])('rejects a signature %s', async (_case, body, signature) => {
    const response = await deliver(app, body, signature);

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_signature');
    expect(await db.select().from(webhookEvents)).toEqual([]);
  });

  it('rejects a request without a signature', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/stripe',
      headers: { 'content-type': 'application/json' },
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(await db.select().from(webhookEvents)).toEqual([]);
  });
});
