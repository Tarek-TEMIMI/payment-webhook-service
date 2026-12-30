import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { StripeGateway } from '../src/gateway/stripe.ts';

// The official client talks to a local server that answers with the fields
// described in https://docs.stripe.com/api/payment_intents/object
// and https://docs.stripe.com/api/charges/object
const intent = {
  id: 'pi_1',
  object: 'payment_intent',
  client_secret: 'pi_1_secret',
  status: 'succeeded',
  amount_received: 4_990,
  currency: 'eur',
  metadata: { orderId: 'order-1' },
  latest_charge: { id: 'ch_1', object: 'charge', amount_refunded: 1_000 } as unknown,
};
let answer: object = intent;
let last: { method: string; url: URL; headers: IncomingMessage['headers']; body: string };

const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  last = {
    method: request.method ?? '',
    url: new URL(request.url ?? '', 'http://localhost'),
    headers: request.headers,
    body,
  };
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(answer));
});
let gateway: StripeGateway;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  gateway = new StripeGateway(
    new Stripe('sk_test_unused', { host: '127.0.0.1', port, protocol: 'http', telemetry: false }),
  );
});
beforeEach(() => {
  answer = intent;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe('Stripe gateway', () => {
  it('creates a payment tied to the order, with one idempotency key per order', async () => {
    const payment = await gateway.createPayment({
      orderId: 'order-1',
      amountMinor: 4_990,
      currency: 'eur',
    });

    expect(payment).toEqual({ id: 'pi_1', clientSecret: 'pi_1_secret' });
    expect(last.method).toBe('POST');
    expect(last.headers['idempotency-key']).toBe('order:order-1');
    expect(Object.fromEntries(new URLSearchParams(last.body))).toEqual({
      amount: '4990',
      currency: 'eur',
      'metadata[orderId]': 'order-1',
    });
  });

  it('reads the amount received and the refunded total', async () => {
    expect(await gateway.getPaymentDetails('pi_1')).toEqual({
      succeeded: true,
      receivedMinor: 4_990,
      refundedMinor: 1_000,
      currency: 'eur',
      orderId: 'order-1',
    });
    expect(last.url.pathname).toBe('/v1/payment_intents/pi_1');
    expect([...last.url.searchParams.values()]).toEqual(['latest_charge']);
  });

  it('handles a payment nobody has tried to pay', async () => {
    answer = {
      ...intent,
      status: 'requires_payment_method',
      amount_received: 0,
      metadata: {},
      latest_charge: null,
    };
    expect(await gateway.getPaymentDetails('pi_1')).toMatchObject({
      succeeded: false,
      refundedMinor: 0,
      orderId: null,
    });
  });

  it('refuses to guess the refunded total when the charge is missing from the answer', async () => {
    answer = { ...intent, latest_charge: 'ch_1' };
    await expect(gateway.getPaymentDetails('pi_1')).rejects.toThrow(/latest_charge/);
  });
});
