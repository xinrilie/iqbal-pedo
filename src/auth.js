import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { db } from './lib/db.js';
import { forbidden, unauthorized } from './lib/errors.js';
import { config } from './config.js';
import { csrfTokenMatches, extractAccessToken } from './lib/session-cookie.js';

// Compared against when no account matches, so unknown usernames take as long as wrong passwords.
// Cost 12 must match the cost used when storing real password hashes.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), 12);
const DUMMY_PIN_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), 12);

export async function registerAuth(app) {
  app.decorateRequest('gcims', null);
  app.decorate('authenticate', async function authenticate(request) {
    try {
      await request.jwtVerify({ onlyCookie: false, extractToken: extractAccessToken });
    } catch {
      throw unauthorized('Token akses tidak valid atau kedaluwarsa.');
    }
    const { sub, company_id: companyId, outlet_id: outletId, token_version: tokenVersion } = request.user ?? {};
    if (!sub || !companyId || !outletId) throw unauthorized('Token tidak memiliki scope perusahaan/outlet.');
    const active = await db.query(
      `SELECT u.auth_token_version
         FROM gcims.users u
         JOIN gcims.company_memberships cm ON cm.user_id = u.id AND cm.company_id = $2
         JOIN gcims.companies c ON c.id = cm.company_id AND c.is_active = TRUE
         JOIN gcims.outlets o ON o.company_id = cm.company_id AND o.id = $3
        WHERE u.id = $1 AND u.is_active = TRUE
          AND cm.membership_status = 'active' AND o.is_active = TRUE`,
      [sub, companyId, outletId]
    );
    if (!active.rowCount) throw unauthorized('Akun, membership, atau outlet sudah tidak aktif.');
    if (!Number.isSafeInteger(tokenVersion) || tokenVersion !== active.rows[0].auth_token_version) {
      throw unauthorized('Sesi sudah dicabut. Silakan masuk kembali.');
    }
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
    request.gcims = { userId: sub, companyId, outletId, csrfToken: request.user?.csrf_token };
  });

  app.decorate('requirePermission', function requirePermission(permissionCode) {
    return async function permissionGuard(request) {
      if (!request.gcims) throw unauthorized();
      const result = await db.query(
        `SELECT 1
           FROM gcims.company_memberships cm
           JOIN gcims.user_role_assignments ura
             ON ura.company_id = cm.company_id AND ura.user_id = cm.user_id
           JOIN gcims.roles r ON r.company_id = ura.company_id AND r.id = ura.role_id
           JOIN gcims.role_permissions rp ON rp.role_id = r.id
           JOIN gcims.permissions p ON p.id = rp.permission_id
          WHERE cm.company_id = $1 AND cm.user_id = $2
            AND cm.membership_status = 'active'
            AND ((r.scope = 'company' AND ura.outlet_id IS NULL) OR (r.scope = 'outlet' AND ura.outlet_id = $3))
            AND p.code = $4
          LIMIT 1`,
        [request.gcims.companyId, request.gcims.userId, request.gcims.outletId, permissionCode]
      );
      if (!result.rowCount) throw forbidden(`Permission '${permissionCode}' tidak tersedia untuk akun/outlet ini.`);
    };
  });
}

export async function loginWithPassword({ username, email, password, companyId, outletId }) {
  const identifier = username ?? email;
  const scopedLogin = Boolean(companyId && outletId);
  const result = await db.query(
    `SELECT DISTINCT u.id, u.full_name, u.email, u.password_hash, u.auth_token_version,
            c.id AS company_id, o.id AS outlet_id
       FROM gcims.users u
       JOIN gcims.company_memberships cm ON cm.user_id = u.id
       JOIN gcims.companies c ON c.id = cm.company_id AND c.is_active = TRUE
       JOIN gcims.outlets o ON o.company_id = cm.company_id AND o.is_active = TRUE
       JOIN gcims.user_role_assignments ura
         ON ura.company_id = cm.company_id AND ura.user_id = cm.user_id
        AND (ura.outlet_id IS NULL OR ura.outlet_id = o.id)
       JOIN gcims.roles r ON r.company_id = ura.company_id AND r.id = ura.role_id
      WHERE (lower(u.email) = lower($1)
          OR (NOT $4::boolean AND lower(split_part(u.email, '@', 1)) = lower($1)))
        AND u.is_active = TRUE AND cm.membership_status = 'active'
        AND ((r.scope = 'company' AND ura.outlet_id IS NULL) OR (r.scope = 'outlet' AND ura.outlet_id = o.id))
        AND (($4::boolean AND c.id = $2::uuid AND o.id = $3::uuid)
          OR (NOT $4::boolean AND c.code = $5 AND o.code = $6))`,
    [identifier, companyId ?? null, outletId ?? null, scopedLogin,
      config.GCIMS_DEFAULT_COMPANY_CODE, config.GCIMS_DEFAULT_OUTLET_CODE]
  );
  if (!result.rowCount) await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
  const matchingUsers = [];
  for (const row of result.rows) {
    if (row.password_hash && await bcrypt.compare(password, row.password_hash)) matchingUsers.push(row);
  }
  if (matchingUsers.length !== 1) throw unauthorized('Username/email atau password tidak valid.');
  const user = matchingUsers[0];
  return {
    id: user.id, full_name: user.full_name, email: user.email,
    company_id: user.company_id, outlet_id: user.outlet_id,
    auth_token_version: user.auth_token_version
  };
}

export async function loginWithPin({ pin, companyId, outletId }) {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw unauthorized('PIN tidak valid.');
  const scopedLogin = Boolean(companyId && outletId);
  const result = await db.query(
    `SELECT DISTINCT u.id, u.full_name, u.email, u.pin_hash, u.auth_token_version,
            c.id AS company_id, o.id AS outlet_id
       FROM gcims.users u
       JOIN gcims.company_memberships cm ON cm.user_id = u.id
       JOIN gcims.companies c ON c.id = cm.company_id AND c.is_active = TRUE
       JOIN gcims.outlets o ON o.company_id = cm.company_id AND o.is_active = TRUE
       JOIN gcims.user_role_assignments ura
         ON ura.company_id = cm.company_id AND ura.user_id = cm.user_id
        AND (ura.outlet_id IS NULL OR ura.outlet_id = o.id)
       JOIN gcims.roles r ON r.company_id = ura.company_id AND r.id = ura.role_id
      WHERE u.pin_hash IS NOT NULL
        AND u.is_active = TRUE AND cm.membership_status = 'active'
        AND ((r.scope = 'company' AND ura.outlet_id IS NULL) OR (r.scope = 'outlet' AND ura.outlet_id = o.id))
        AND (($3::boolean AND c.id = $1::uuid AND o.id = $2::uuid)
          OR (NOT $3::boolean AND c.code = $4 AND o.code = $5))`,
    [companyId ?? null, outletId ?? null, scopedLogin,
     config.GCIMS_DEFAULT_COMPANY_CODE, config.GCIMS_DEFAULT_OUTLET_CODE]
  );
  if (!result.rowCount) await bcrypt.compare(pin, DUMMY_PIN_HASH);
  const matching = [];
  for (const row of result.rows) {
    if (row.pin_hash && await bcrypt.compare(pin, row.pin_hash)) matching.push(row);
  }
  if (matching.length !== 1) throw unauthorized('PIN tidak valid.');
  const user = matching[0];
  return {
    id: user.id, full_name: user.full_name, email: user.email,
    company_id: user.company_id, outlet_id: user.outlet_id,
    auth_token_version: user.auth_token_version
  };
}
