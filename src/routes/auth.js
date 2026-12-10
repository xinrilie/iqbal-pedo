import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { loginWithPassword } from '../auth.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { db, exec as dbExec } from '../lib/db.js';
import { withTransaction } from '../lib/db.js';
import { accessTokenClaims } from '../lib/jwt-claims.js';
import { config } from '../config.js';
import { clearSessionCookie, serializeSessionCookie } from '../lib/session-cookie.js';
import { alertSecurityEvent } from '../lib/alerting.js';
import { toLoginCredentials } from '../lib/auth-input.js';

const LoginSchema = z.object({
  username: z.string().trim().min(1).max(32),
  password: z.string().min(6).max(200).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password maksimal 72 byte.')
});

export async function authRoutes(app) {
  app.post('/auth/login', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (request, reply) => {
    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite === 'cross-site') {
      request.log.warn({ security_event: 'auth.login.blocked', reason: 'cross_site', remote_address: request.ip }, 'Cross-site login request blocked');
      throw forbidden('Login lintas situs ditolak.');
    }
    const origin = request.headers.origin;
    if (origin) {
      const allowedOrigins = new Set(config.CORS_ORIGINS);
      if (config.NODE_ENV !== 'production') allowedOrigins.add(`${request.protocol}://${request.headers.host}`);
      if (!allowedOrigins.has(origin)) {
        request.log.warn({ security_event: 'auth.login.blocked', reason: 'origin_rejected', remote_address: request.ip }, 'Login request from an untrusted origin blocked');
        throw forbidden('Origin login tidak diizinkan.');
      }
    }
    const parsed = LoginSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('Payload login tidak valid.', parsed.error.issues);
    let user;
    try {
      user = await loginWithPassword(toLoginCredentials(parsed.data));
    } catch (error) {
      if (error.statusCode === 401) {
        request.log.warn({ security_event: 'auth.login.failed', reason: 'invalid_credentials', remote_address: request.ip }, 'Login failed');
        alertSecurityEvent(request, 'auth.login.failed');
      }
      throw error;
    }
    request.log.info({ security_event: 'auth.login.succeeded', actor_user_id: user.id, remote_address: request.ip }, 'Login succeeded');
    const csrfToken = randomBytes(32).toString('base64url');
    const claims = accessTokenClaims(user, csrfToken);
    const token = app.jwt.sign(claims.payload, { ...claims.options, expiresIn: config.JWT_TTL });
    await dbExec('UPDATE users SET updated_at = datetime(\'now\') WHERE id = ?', [user.id]);
    reply.header('set-cookie', serializeSessionCookie(token, { ttl: config.JWT_TTL, secure: config.NODE_ENV === 'production' }));
    return reply.code(200).send({
      token_type: 'Cookie',
      expires_in: config.JWT_TTL,
      csrf_token: csrfToken,
      user: { id: user.id, full_name: user.full_name, role: user.role },
      scope: { company_code: config.GCIMS_DEFAULT_COMPANY_CODE, outlet_code: config.GCIMS_DEFAULT_OUTLET_CODE }
    });
  });

  app.post('/auth/logout', { preHandler: [app.authenticate] }, async (request, reply) => {
    await withTransaction(async () => {
      await dbExec(
        `UPDATE users SET updated_at = datetime('now') WHERE id = ?`,
        [request.gcims.userId]
      );
      await dbExec(
        `INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
         VALUES(?, 'auth.session.revoked','user',?, json_object('reason','logout'))`,
        [request.gcims.userId, request.gcims.userId]
      );
    });
    reply.header('set-cookie', clearSessionCookie({ secure: config.NODE_ENV === 'production' }));
    return { ok: true };
  });

  app.get('/auth/me', { preHandler: [app.authenticate] }, async (request) => {
    const result = db.exec(`SELECT id, full_name, role FROM users WHERE id = ${request.gcims.userId}`);
    const user = result[0]?.values?.[0]
      ? { id: result[0].values[0][0], full_name: result[0].values[0][1], role: result[0].values[0][2] }
      : null;
    return {
      user,
      scope: { company_code: config.GCIMS_DEFAULT_COMPANY_CODE, outlet_code: config.GCIMS_DEFAULT_OUTLET_CODE },
      permissions: (() => {
        const all = [
          'pos.catalog.read','pos.order.create','pos.order.read','pos.order.update',
          'pos.payment.create','pos.payment.read','pos.payment.cancel','pos.receipt.read',
          'pos.shift.read','pos.shift.write','pos.cash_drawer.write',
          'kds.ticket.read','kds.ticket.update',
          'admin.inventory.read','admin.inventory.update',
          'admin.menu.read','admin.menu.update','admin.dashboard.read',
          'procurement.supplier.read','procurement.supplier.write',
          'procurement.catalog.read','procurement.catalog.write',
          'procurement.po.read','procurement.po.create','procurement.po.submit',
          'procurement.po.approve','procurement.po.send','procurement.po.cancel','procurement.po.close',
          'procurement.receipt.read','procurement.receipt.create','procurement.receipt.submit',
          'procurement.receipt.approve','procurement.receipt.post'
        ];
        return request.gcims.role === 'admin' ? all : all.filter(p => p.startsWith('pos.') || p === 'kds.ticket.read');
      })(),
      csrf_token: request.gcims.csrfToken ?? null
    };
  });
}
