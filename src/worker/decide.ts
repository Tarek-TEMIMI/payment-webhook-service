import type { orders } from '../db/schema.ts';
import type { PaymentDetails } from '../gateway/types.ts';

type Order = typeof orders.$inferSelect;

export type Decision =
  | { action: 'none' }
  | { action: 'retry'; reason: string }
  | { action: 'pay'; refundedMinor: number }
  | { action: 'refund'; refundedMinor: number; full: boolean }
  | { action: 'review'; reason: string };

/**
 * Decides what an order should become, from the payment as Stripe has it now.
 *
 * The event that woke us up is not an input. Events come twice, late and out of
 * order; the current payment does not. Any event about a payment therefore
 * leads to the same result, and applying the decision twice changes nothing.
 */
export function decide(order: Order, payment: PaymentDetails): Decision {
  // Both are final here: a person closes a review, and a full refund is the end.
  if (order.status === 'needs_review' || order.status === 'refunded') return { action: 'none' };

  // We only store events that follow a successful payment. If Stripe does not
  // show it yet, ask again later rather than drop a real payment.
  if (!payment.succeeded) return { action: 'retry', reason: 'payment has not succeeded yet' };

  if (payment.orderId !== order.id) {
    return { action: 'review', reason: 'payment belongs to another order' };
  }
  if (payment.currency !== order.currency) {
    return {
      action: 'review',
      reason: `expected currency ${order.currency}, received ${payment.currency}`,
    };
  }
  if (payment.receivedMinor !== order.amountMinor) {
    return {
      action: 'review',
      reason: `expected amount ${order.amountMinor}, received ${payment.receivedMinor}`,
    };
  }

  if (payment.refundedMinor >= order.amountMinor) {
    return { action: 'refund', refundedMinor: payment.refundedMinor, full: true };
  }
  if (order.status === 'pending') return { action: 'pay', refundedMinor: payment.refundedMinor };
  if (payment.refundedMinor > order.refundedMinor) {
    return { action: 'refund', refundedMinor: payment.refundedMinor, full: false };
  }
  return { action: 'none' };
}
