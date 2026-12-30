import type { FastifyInstance } from 'fastify';
import type Stripe from 'stripe';
import type { Db } from '../db/client.ts';
import { webhookEvents } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { toStoredEvent } from './event.ts';

export interface WebhookDeps {
  db: Db;
  webhooks: Stripe['webhooks'];
  webhookSecret: string;
}

/**
 * Receives Stripe events: check the signature, store the event, answer 200.
 * Nothing else happens here, so Stripe always gets a fast answer.
 *
 * If the insert fails, the error becomes a 500 and Stripe sends the event again.
 */
export async function webhookRoutes(app: FastifyInstance, deps: WebhookDeps): Promise<void> {
  // The signature covers the exact bytes Stripe sent, so JSON is not parsed
  // here. Fastify limits this parser to the routes of this plugin.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) =>
    done(null, body),
  );

  app.post('/webhooks/stripe', async (request, reply) => {
    const event = verify(deps, request.body, request.headers['stripe-signature']);
    const stored = toStoredEvent(event);
    if (stored) {
      await deps.db
        .insert(webhookEvents)
        .values(stored)
        .onConflictDoNothing({ target: webhookEvents.id });
    }
    return reply.code(200).send({ received: true });
  });
}

function verify(
  deps: WebhookDeps,
  body: unknown,
  signature: string | string[] | undefined,
): Stripe.Event {
  if (!Buffer.isBuffer(body) || typeof signature !== 'string') {
    throw new AppError(400, 'invalid_signature', 'Missing body or Stripe-Signature header.');
  }
  try {
    return deps.webhooks.constructEvent(body, signature, deps.webhookSecret);
  } catch (cause) {
    // Same answer for every cause: a caller probing the endpoint learns nothing.
    throw new AppError(400, 'invalid_signature', 'Signature verification failed.', { cause });
  }
}
