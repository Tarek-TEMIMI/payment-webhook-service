import { sql } from 'drizzle-orm';
import { bigint, check, index, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const orderStatus = pgEnum('order_status', ['pending', 'paid', 'refunded', 'needs_review']);
export const eventStatus = pgEnum('event_status', ['pending', 'processed', 'needs_review']);

export const orders = pgTable(
  'orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    idempotencyKey: text().notNull().unique(),
    requestHash: text().notNull(),
    // Integer minor units: cents for EUR, fils (1/1000) for KWD. Never a float.
    amountMinor: bigint({ mode: 'number' }).notNull(),
    currency: text().notNull(),
    status: orderStatus().notNull().default('pending'),
    // Set once by us at creation. Webhooks are matched against this value.
    paymentId: text().unique(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('orders_amount_positive', sql`${t.amountMinor} > 0`)],
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    // Stripe's event ID. The primary key is what makes redelivery harmless.
    id: text().primaryKey(),
    type: text().notNull(),
    paymentId: text().notNull(),
    status: eventStatus().notNull().default('pending'),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('webhook_events_pending').on(t.receivedAt).where(sql`${t.status} = 'pending'`)],
);
