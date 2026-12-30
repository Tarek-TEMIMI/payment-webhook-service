import type Stripe from 'stripe';

export interface StoredEvent {
  id: string;
  type: string;
  paymentId: string;
}

/**
 * Keeps only what the worker needs. The rest of the payload can hold customer
 * data, and the worker reads the payment again from Stripe anyway.
 * Returns null for events this service does not use.
 */
export function toStoredEvent(event: Stripe.Event): StoredEvent | null {
  const paymentId = paymentIdOf(event);
  return paymentId ? { id: event.id, type: event.type, paymentId } : null;
}

function paymentIdOf(event: Stripe.Event): string | null {
  switch (event.type) {
    case 'payment_intent.succeeded':
      return event.data.object.id;
    case 'charge.refunded': {
      const intent = event.data.object.payment_intent;
      return typeof intent === 'string' ? intent : (intent?.id ?? null);
    }
    default:
      return null;
  }
}
