import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { db } from './lib/db.js';
import { forbidden, unauthorized } from './lib/errors.js';
import { config } from './config.js';
import { csrfTokenMatches, extractAccessToken } from './lib/session-cookie.js';
import { isBcryptPasswordLengthValid } from './lib/auth-input.js';

const DUMMY_PIN_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), 12);
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), 12);

const PERMISSIONS_BY_ROLE = {
  admin: [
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
  ],
  kasir: [
    'pos.catalog.read','pos.order.create','pos.order.read','pos.order.update',
    'pos.payment.create','pos.payment.read','pos.payment.cancel','pos.receipt.read',
    'pos.shift.read','pos.shift.write','pos.cash_drawer.write',
    'kds.ticket.read'
  ]
};

export async function registerAuth(app) {
  app.decorateRequest('gcims', null);
  app.decorate('authenticate', async function authenticate(request) {
    try {
      await request.jwtVerify({ onlyCookie: false, extractToken: extractAccessToken });
    } catch {
      throw unauthorized('Token akses tidak valid atau kedaluwarsa.');
    }
    const { sub: userId, role, token_version: tokenVersion } = request.user ?? {};
    if (!userId || !role) throw unauthorized('Token tidak memiliki informasi user.');

    const row = db.prepare(`
      SELECT u.is_active AS user_is_active, c.is_active AS company_is_active
      FROM gcims.users u
      JOIN gcims.company_memberships cm ON cm.user_id = u.id AND cm.membership_status = 'active'
      JOIN gcims.companies c ON c.id = cm.company_id AND c.is_active = TRUE
      WHERE u.id = ?
    `).get(userId);
    if (!row || !row.user_is_active || !row.company_is_active) throw unauthorized('Akun sudah tidak aktif.');
    if (!Number.isSafeInteger(tokenVersion)) throw unauthorized('Sesi tidak valid. Silakan masuk kembali.');

    const unsafeMethod = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if (unsafeMethod) {
      const fetchSite = request.headers['sec-fetch-site'];
      if (fetchSite === 'cross-site') throw forbidden('Request lintas situs ditolak.');
      const origin = request.headers.origin;
      if (origin) {
        const allowedOrigins = new Set(config.CORS_ORIGINS);
        if (config.NODE_ENV !== 'production') allowedOrigins.add(`${request.protocol}://${request.headers.host}`);
        if (!allowedOrigins.has(origin)) throw forbidden('Origin request tidak diizinkan.');
      }
      if (!csrfTokenMatches(request.user?.csrf_token, request.headers['x-csrf-token'])) {
        throw forbidden('Token CSRF tidak valid atau sudah kedaluwarsa.');
      }
    }
    request.gcims = { userId, role, csrfToken: request.user?.csrf_token };
  });

  app.decorate('requirePermission', function requirePermission(permissionCode) {
    return async function permissionGuard(request) {
      if (!request.gcims) throw unauthorized();
      const allowed = PERMISSIONS_BY_ROLE[request.gcims.role] ?? [];
      if (!allowed.includes(permissionCode)) {
        throw forbidden(`Permission '${permissionCode}' tidak tersedia untuk role '${request.gcims.role}'.`);
      }
    };
  });
}

export async function loginWithPin({ pin }) {
  const row = db.prepare('SELECT id, full_name, role, pin_hash FROM users WHERE is_active = 1').all();
  if (!row.length) await bcrypt.compare(pin, DUMMY_PIN_HASH);

  const matching = [];
  for (const candidate of row) {
    if (candidate.pin_hash && await bcrypt.compare(pin, candidate.pin_hash)) {
      matching.push(candidate);
      if (matching.length > 1) break;
    }
  }
  if (matching.length !== 1) throw unauthorized('PIN tidak valid.');
  const user = matching[0];
  return {
    id: user.id, full_name: user.full_name, role: user.role
  };
}

export async function loginWithPassword({ username, password }) {
  if (!isBcryptPasswordLengthValid(password)) {
    throw unauthorized('Username atau password tidak valid.');
  }
  const row = db.prepare(
    `SELECT u.id, u.full_name, u.role, u.password_hash
     FROM gcims.users u
     JOIN gcims.company_memberships cm ON cm.user_id = u.id AND cm.membership_status = 'active'
     JOIN gcims.companies c ON c.id = cm.company_id AND c.is_active = TRUE
     WHERE u.is_active = 1 AND (split_part(u.email, '@', 1) = ? OR u.email = ?)`
  ).all(username, username);

  if (!row.length) {
    await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    throw unauthorized('Username atau password tidak valid.');
  }

  const matching = [];
  for (const candidate of row) {
    if (candidate.password_hash && await bcrypt.compare(password, candidate.password_hash)) {
      matching.push(candidate);
      if (matching.length > 1) break;
    }
  }
  if (matching.length !== 1) throw unauthorized('Username atau password tidak valid.');
  const user = matching[0];
  return {
    id: user.id, full_name: user.full_name, role: user.role
  };
}
