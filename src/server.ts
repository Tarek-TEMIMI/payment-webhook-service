import Stripe from 'stripe';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDb, runMigrations } from './db/client.ts';
import { FakeGateway } from './gateway/fake.ts';
import { StripeGateway } from './gateway/stripe.ts';

const config = loadConfig();
const { db, pool } = createDb({ connectionString: config.DATABASE_URL });
await runMigrations(db);

// Checking a signature is local work: with the fake gateway this key is never sent.
const stripe = new Stripe(
  config.PAYMENT_GATEWAY === 'stripe' ? config.STRIPE_SECRET_KEY : 'sk_test_unused',
);
const app = buildApp({
  db,
  gateway: config.PAYMENT_GATEWAY === 'stripe' ? new StripeGateway(stripe) : new FakeGateway(),
  webhooks: stripe.webhooks,
  webhookSecret: config.STRIPE_WEBHOOK_SECRET,
  logger: true,
});
app.addHook('onClose', () => pool.end());

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => app.close().then(() => process.exit(0)));
}
await app.listen({ port: config.PORT, host: '127.0.0.1' });
