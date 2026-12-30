import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const base = { DATABASE_URL: 'postgres://localhost/x', STRIPE_WEBHOOK_SECRET: 'whsec_x' };

describe('configuration', () => {
  it('requires an explicit gateway', () => {
    expect(() => loadConfig(base)).toThrow(/PAYMENT_GATEWAY/);
  });

  it('refuses to start with Stripe selected and no key', () => {
    expect(() => loadConfig({ ...base, PAYMENT_GATEWAY: 'stripe' })).toThrow(/STRIPE_SECRET_KEY/);
  });

  it('refuses a live key without printing it', () => {
    const env = { ...base, PAYMENT_GATEWAY: 'stripe', STRIPE_SECRET_KEY: 'sk_live_dummy' };
    expect(() => loadConfig(env)).toThrow(/test-mode/);
    expect(() => loadConfig(env)).not.toThrow(/sk_live_dummy/);
  });
});
