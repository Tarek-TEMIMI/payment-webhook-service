import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.ts';
import { CreateOrder, createOrder, type OrderDeps } from './service.ts';

const IdempotencyKey = z.string().trim().min(1).max(255);

export async function orderRoutes(app: FastifyInstance, deps: OrderDeps): Promise<void> {
  app.post('/orders', async (request, reply) => {
    const key = IdempotencyKey.safeParse(request.headers['idempotency-key']);
    if (!key.success) {
      throw new AppError(400, 'idempotency_key_required', 'Send an Idempotency-Key header.');
    }
    const body = CreateOrder.safeParse(request.body);
    if (!body.success) {
      throw new AppError(400, 'invalid_request', z.prettifyError(body.error));
    }

    const { order, payment, replayed } = await createOrder(deps, key.data, body.data);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(201).send({
      id: order.id,
      amountMinor: order.amountMinor,
      currency: order.currency,
      status: order.status,
      clientSecret: payment.clientSecret,
    });
  });
}
