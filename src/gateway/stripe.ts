import type Stripe from 'stripe';
import type { CreatePaymentInput, Payment, PaymentGateway } from './types.ts';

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
}
