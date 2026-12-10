import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.js';
import { initDatabase, query, close as closeDatabase } from './lib/db.js';
import { AppError } from './lib/errors.js';
import { registerAuth } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { posRoutes } from './routes/pos.js';
import { orderRoutes } from './routes/orders.js';
import { paymentRoutes } from './routes/payments.js';
import { kdsRoutes } from './routes/kds.js';
import { procurementRoutes } from './routes/procurement.js';
import { cashierRoutes } from './routes/cashier.js';
import { adminRoutes } from './routes/admin.js';
import { uiRoutes } from './routes/ui.js';
import { stocktakeRoutes } from './routes/stocktakes.js';
import { alertSecurityEvent } from './lib/alerting.js';

export async function buildApp() {
  await initDatabase();

  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie', '*.password', '*.password_hash', '*.token', '*.access_token'],
        censor: '[REDACTED]'
      }
    },
    requestIdHeader: 'x-request-id',
    genReqId: () => `gcims-${randomUUID()}`,
    trustProxy: false,
    bodyLimit: 1_048_576
  });

  await app.register(helmet, { global: true });
  await app.register(cors, {
    origin: [...config.CORS_ORIGINS],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'idempotency-key', 'if-match', 'x-request-id', 'x-csrf-token']
  });
  await app.register(rateLimit, { global: true, max: 150, timeWindow: '1 minute' });
  await app.register(jwt, { secret: config.JWT_SECRET });
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    if (!body) return done(null, {});
    try { return done(null, JSON.parse(body)); }
    catch (error) { error.statusCode = 400; return done(error); }
  });
  await registerAuth(app);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          request_id: request.id,
          details: error.details
        }
      });
    }
    if (error?.statusCode === 429) {
      request.log.warn({
        security_event: 'http.rate_limited',
        method: request.method,
        route: request.routeOptions?.url ?? 'unknown',
        remote_address: request.ip
      }, 'Request rate limit reached');
      alertSecurityEvent(request, 'http.rate_limited', { method: request.method, route: request.routeOptions?.url ?? 'unknown' });
      return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: 'Terlalu banyak request. Coba lagi beberapa saat.', request_id: request.id, details: [] } });
    }
    if (error?.statusCode === 400) {
      return reply.code(400).send({
        error: { code: 'BAD_REQUEST', message: 'Payload tidak valid.', request_id: request.id, details: [] }
      });
    }
    if (error?.validation) {
      return reply.code(400).send({
        error: { code: 'BAD_REQUEST', message: 'Request tidak valid.', request_id: request.id, details: error.validation }
      });
    }
    request.log.error({ security_event: 'http.unhandled_error', err: error }, 'Unhandled request error');
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan internal.', request_id: request.id, details: [] }
    });
  });

  app.get('/health/live', async () => ({ status: 'ok', service: 'gcims-backend' }));
  app.get('/health/ready', async (request, reply) => {
    try {
      query('SELECT 1 AS ok');
      return { status: 'ready', database: 'sqlite', service: 'gcims-backend' };
    } catch (error) {
      request.log.error({ security_event: 'health.database_unavailable', error_code: error.code ?? 'UNKNOWN' }, 'Readiness check failed');
      alertSecurityEvent(request, 'health.database_unavailable', { error_code: error.code ?? 'UNKNOWN' });
      return reply.code(503).send({ status: 'not_ready', database: 'unavailable' });
    }
  });

  await uiRoutes(app);
  await app.register(authRoutes, { prefix: '/api/v1' });
  await app.register(posRoutes, { prefix: '/api/v1' });
  await app.register(orderRoutes, { prefix: '/api/v1' });
  await app.register(paymentRoutes, { prefix: '/api/v1' });
  await app.register(kdsRoutes, { prefix: '/api/v1' });
  await app.register(procurementRoutes, { prefix: '/api/v1' });
  await app.register(cashierRoutes, { prefix: '/api/v1' });
  await app.register(adminRoutes, { prefix: '/api/v1' });
  await app.register(stocktakeRoutes, { prefix: '/api/v1' });

  app.addHook('onClose', async () => {
    closeDatabase();
  });
  return app;
}
