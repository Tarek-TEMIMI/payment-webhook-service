import Fastify, { type FastifyInstance } from 'fastify';
import { AppError } from './errors.ts';
import { orderRoutes } from './orders/routes.ts';
import type { OrderDeps } from './orders/service.ts';
import { type WebhookDeps, webhookRoutes } from './webhooks/routes.ts';

export type AppDeps = OrderDeps & WebhookDeps & { logger?: boolean };

export function buildApp({ logger = false, ...deps }: AppDeps): FastifyInstance {
  const app = Fastify({ logger });

  app.setErrorHandler((error, request, reply) => {
    const send = (status: number, code: string, message: string) =>
      reply.code(status).send({ error: { code, message } });

    if (error instanceof AppError) {
      if (error.statusCode >= 500) request.log.error(error);
      return send(error.statusCode, error.code, error.message);
    }
    // Fastify's own client errors, such as malformed JSON or a body too large.
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return send(status, 'invalid_request', 'The request could not be read.');
    }
    request.log.error(error);
    return send(500, 'internal_error', 'Something went wrong.');
  });

  app.register(orderRoutes, deps);
  app.register(webhookRoutes, deps);
  return app;
}
