import { randomUUID } from 'node:crypto';
import type { CreatePaymentInput, Payment, PaymentGateway } from './types.ts';

/** In-memory stand-in for Stripe, used by the tests and for local runs. */
export class FakeGateway implements PaymentGateway {
  readonly payments = new Map<string, Payment>();
  private readonly byOrder = new Map<string, Payment>();
  /** Makes the next createPayment call fail, to simulate an outage. */
  failNext = false;

  async createPayment({ orderId }: CreatePaymentInput): Promise<Payment> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('gateway unavailable');
    }
    const existing = this.byOrder.get(orderId);
    if (existing) return existing;
    const id = `pi_fake_${randomUUID()}`;
    const payment = { id, clientSecret: `${id}_secret` };
    this.byOrder.set(orderId, payment);
    this.payments.set(id, payment);
    return payment;
  }

  async getPayment(id: string): Promise<Payment> {
    const payment = this.payments.get(id);
    if (!payment) throw new Error(`unknown payment ${id}`);
    return payment;
  }
}
