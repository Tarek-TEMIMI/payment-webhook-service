export interface Payment {
  id: string;
  /** Handed to the browser so the customer can pay. Never stored or logged. */
  clientSecret: string | null;
}

export interface CreatePaymentInput {
  orderId: string;
  amountMinor: number;
  currency: string;
}

export interface PaymentGateway {
  /** Idempotent per order: calling it twice for one order returns one payment. */
  createPayment(input: CreatePaymentInput): Promise<Payment>;
  getPayment(id: string): Promise<Payment>;
}
