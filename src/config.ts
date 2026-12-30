import { z } from 'zod';

const base = {
  DATABASE_URL: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(4300),
};

// The gateway is always an explicit choice: a missing Stripe key must stop the
// process, never switch it silently to the fake gateway.
const Env = z.discriminatedUnion('PAYMENT_GATEWAY', [
  z.object({ ...base, PAYMENT_GATEWAY: z.literal('fake') }),
  z.object({
    ...base,
    PAYMENT_GATEWAY: z.literal('stripe'),
    STRIPE_SECRET_KEY: z.string().startsWith('sk_test_', 'only test-mode keys are accepted'),
  }),
]);

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
