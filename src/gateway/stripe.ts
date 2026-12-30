import type Stripe from 'stripe';
import type { CreatePaymentInput, Payment, PaymentDetails, PaymentGateway } from './types.ts';

export class StripeGateway implements PaymentGateway {
  private readonly stripe: Stripe;

  constructor(stripe: Stripe) {
    this.stripe = stripe;
  }

  async createPayment({ orderId, amountMinor, currency }: CreatePaymentInput): Promise<Payment> {
    const intent = await this.stripe.paymentIntents.create(
      { amount: amountMinor, currency, metadata: { orderId } },
      { idempotencyKey: `order:${orderId}` },
    );
    return { id: intent.id, clientSecret: intent.client_secret };
  }

  async getPayment(id: string): Promise<Payment> {
    const intent = await this.stripe.paymentIntents.retrieve(id);
    return { id: intent.id, clientSecret: intent.client_secret };
  }

  async getPaymentDetails(id: string): Promise<PaymentDetails> {
    const intent = await this.stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] });
    const charge = intent.latest_charge;
    if (typeof charge === 'string') throw new Error('Stripe did not expand latest_charge');
    return {
      succeeded: intent.status === 'succeeded',
      receivedMinor: intent.amount_received,
      refundedMinor: charge?.amount_refunded ?? 0,
      currency: intent.currency,
      orderId: intent.metadata.orderId ?? null,
    };
  }
}
