// Session lifecycle, request identity, and the role / account-status gates.
import { get, run } from './db.js';
import { randomToken, sha256 } from './lib/passwords.js';
import { now } from './lib/time.js';
import { parseCookies } from './lib/http.js';
import { forbidden, unauthorized } from './lib/errors.js';

export const SESSION_COOKIE = 'sid';
const SESSION_DAYS = 30;

export function createSession(userId, userAgent = '') {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  run(
    `INSERT INTO sessions (user_id, token_hash, user_agent, created_at, expires_at)
     VALUES (:user_id, :token_hash, :user_agent, :created_at, :expires_at)`,
    { user_id: userId, token_hash: sha256(token), user_agent: userAgent.slice(0, 300), created_at: now(), expires_at: expiresAt },
  );
  return { token, expiresAt };
}

export function revokeSession(token) {
  if (!token) return;
  run(`UPDATE sessions SET revoked_at = :at WHERE token_hash = :hash AND revoked_at IS NULL`,
    { at: now(), hash: sha256(token) });
}

/** Used on ban and on password change — nothing survives. */
export function revokeAllSessions(userId) {
  run(`UPDATE sessions SET revoked_at = :at WHERE user_id = :uid AND revoked_at IS NULL`,
    { at: now(), uid: userId });
}

export function sessionCookie(token, expiresAt) {
  const secure = process.env.NODE_ENV === 'production' ? ' Secure;' : '';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax;${secure} Expires=${new Date(expiresAt).toUTCString()}`;
}

export function clearedCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/**
 * The session token, from either transport.
 *
 * Web sends an HttpOnly cookie, which is right in a browser because XSS cannot
 * read it. React Native has no cookie jar worth relying on, so the mobile app
 * keeps the same opaque token in expo-secure-store and sends it as a Bearer
 * header. Same token, same sessions row, same revocation — only the carrier
 * differs. (This is also the shape Supabase Auth uses, so the eventual swap
 * touches how the token is minted, not how it is read.)
 */
function tokenFrom(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  return parseCookies(req)[SESSION_COOKIE] || null;
}

/** Resolves the caller. Returns null for anonymous requests. */
export function resolveUser(req) {
  const token = tokenFrom(req);
  if (!token) return null;

  const row = get(
    `SELECT u.*, s.token_hash
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = :hash AND s.revoked_at IS NULL AND s.expires_at > :now`,
    { hash: sha256(token), now: now() },
  );
  if (!row) return null;

  // Suspensions self-clear at expiry rather than needing a sweeper job.
  if (row.status === 'suspended' && row.suspended_until && row.suspended_until <= now()) {
    run(`UPDATE users SET status = 'active', suspended_until = NULL, updated_at = :at WHERE id = :id`,
      { at: now(), id: row.id });
    row.status = 'active';
    row.suspended_until = null;
  }
  row.session_token = token;
  return row;
}

export function requireUser(ctx) {
  if (!ctx.user) throw unauthorized();
  if (ctx.user.status === 'banned') throw forbidden('This account has been banned.');
  return ctx.user;
}

/** Suspended accounts keep read access and lose every write. */
export function requireActiveUser(ctx) {
  const user = requireUser(ctx);
  if (user.status === 'suspended') {
    throw forbidden(`Your account is suspended until ${user.suspended_until || 'further notice'}. You can browse, but not post.`);
  }
  return user;
}

/** RSVP, chat and claims all require a verified contact channel. */
export function requireVerifiedUser(ctx) {
  const user = requireActiveUser(ctx);
  if (!user.email_verified_at && !user.phone_verified_at) {
    throw forbidden('Verify your email or phone first.');
  }
  return user;
}

export function requireAdmin(ctx) {
  const user = requireActiveUser(ctx);
  if (user.role !== 'PLATFORM_ADMIN') throw forbidden('Admin access required.');
  return user;
}

/**
 * VENUE_ADMIN is never a global grant — it is checked against this venue.
 * A manager at Mavericks gets 403 on Backyard's dashboard.
 */
export function requireVenueAdmin(ctx, venueId) {
  const user = requireActiveUser(ctx);
  if (user.role === 'PLATFORM_ADMIN') return user;
  const membership = get(
    `SELECT 1 AS ok FROM venue_admins WHERE venue_id = :vid AND user_id = :uid`,
    { vid: venueId, uid: user.id },
  );
  if (!membership) throw forbidden('You do not manage this venue.');
  return user;
}
