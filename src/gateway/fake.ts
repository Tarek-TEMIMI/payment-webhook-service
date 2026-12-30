import { randomUUID } from 'node:crypto';
import type { CreatePaymentInput, Payment, PaymentDetails, PaymentGateway } from './types.ts';

/** In-memory stand-in for Stripe, used by the tests and for local runs. */
export class FakeGateway implements PaymentGateway {
  readonly payments = new Map<string, Payment>();
  readonly details = new Map<string, PaymentDetails>();
  private readonly byOrder = new Map<string, Payment>();
  private readonly amounts = new Map<string, number>();
  /** Makes the next createPayment call fail, to simulate an outage. */
  failNext = false;

  async createPayment({ orderId, amountMinor, currency }: CreatePaymentInput): Promise<Payment> {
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
    this.details.set(id, {
      succeeded: false,
      receivedMinor: 0,
      refundedMinor: 0,
      currency,
      orderId,
    });
    this.amounts.set(id, amountMinor);
    return payment;
  }

  async getPayment(id: string): Promise<Payment> {
    const payment = this.payments.get(id);
    if (!payment) throw new Error(`unknown payment ${id}`);
    return payment;
  }

  async getPaymentDetails(id: string): Promise<PaymentDetails> {
    const details = this.details.get(id);
    if (!details) throw new Error(`unknown payment ${id}`);
    return { ...details };
  }

  /** The customer pays. Overrides simulate a payment that does not match. */
  pay(id: string, overrides: Partial<PaymentDetails> = {}): void {
    const details = this.details.get(id);
    if (!details) throw new Error(`unknown payment ${id}`);
    Object.assign(
      details,
      { succeeded: true, receivedMinor: this.amounts.get(id) ?? 0 },
      overrides,
    );
  }
}
