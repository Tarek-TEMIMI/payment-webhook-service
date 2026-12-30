export interface Payment {
  id: string;
  /** Handed to the browser so the customer can pay. Never stored or logged. */
  clientSecret: string | null;
}

/** The payment as the gateway has it now, reduced to what we must check. */
export interface PaymentDetails {
  succeeded: boolean;
  receivedMinor: number;
  refundedMinor: number;
  currency: string;
  /** The order we attached to the payment when we created it. */
  orderId: string | null;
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
  getPaymentDetails(id: string): Promise<PaymentDetails>;
}
