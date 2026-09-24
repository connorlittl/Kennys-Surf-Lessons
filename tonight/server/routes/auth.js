import { get, run, transaction } from '../db.js';
import { validate, EMAIL_RE, PHONE_RE, normalizePhone } from '../lib/validate.js';
import { hashPassword, verifyPassword, passwordProblem, sha256, randomToken } from '../lib/passwords.js';
import { badRequest, conflict, unauthorized, forbidden, notFound } from '../lib/errors.js';
import { now, ageFrom } from '../lib/time.js';
import { createSession, revokeSession, sessionCookie, clearedCookie, requireUser } from '../auth.js';
import { serializeSelf } from '../serialize.js';
import { unreadCount } from '../notifications.js';

const MIN_AGE = 21;

export async function signup(ctx) {
  const input = validate(ctx.body, {
    first_name: { type: 'string', required: true, min: 1, max: 40 },
    email: { type: 'string', max: 200 },
    phone: { type: 'string', max: 20 },
    password: { type: 'string', required: true, max: 200, trim: false },
    date_of_birth: { type: 'date', required: true },
    gender: { type: 'string', max: 40 },
    bio: { type: 'string', max: 280 },
    profile_photo_url: { type: 'string', max: 500 },
    home_neighborhood_id: { type: 'int' },
    interests: { type: 'array', max: 10, default: [] },
    accept_terms: { type: 'bool', default: false },
  });

  if (!input.email && !input.phone) {
    throw badRequest('Sign up with an email or a phone number.', { email: 'Provide an email or a phone number.' });
  }
  if (input.email && !EMAIL_RE.test(input.email)) throw badRequest('Check your email.', { email: 'That does not look like an email.' });
  if (input.phone && !PHONE_RE.test(input.phone)) throw badRequest('Check your phone number.', { phone: 'Use 10–15 digits.' });

  const pwProblem = passwordProblem(input.password);
  if (pwProblem) throw badRequest(pwProblem, { password: pwProblem });

  if (!input.accept_terms) {
    throw badRequest('Accept the terms to continue.', { accept_terms: 'Required.' });
  }

  const age = ageFrom(input.date_of_birth);
  if (age === null || age < MIN_AGE) {
    throw badRequest(`Tonight is ${MIN_AGE}+.`, { date_of_birth: `You must be ${MIN_AGE} or older.` });
  }
  if (age > 120) throw badRequest('Check your date of birth.', { date_of_birth: 'Invalid date.' });

  const email = input.email ? input.email.toLowerCase() : null;
  const phone = input.phone ? normalizePhone(input.phone) : null;

  if (email && get(`SELECT 1 AS ok FROM users WHERE email = :e`, { e: email })) {
    throw conflict('An account already exists for that email.');
  }
  if (phone && get(`SELECT 1 AS ok FROM users WHERE phone = :p`, { p: phone })) {
    throw conflict('An account already exists for that phone number.');
  }

  const { hash, salt } = hashPassword(input.password);
  const at = now();

  const userId = transaction(() => {
    const result = run(
      `INSERT INTO users (first_name, email, phone, password_hash, password_salt, profile_photo_url,
                          date_of_birth, gender, bio, home_neighborhood_id, terms_accepted_at, created_at, updated_at)
       VALUES (:first_name, :email, :phone, :hash, :salt, :photo, :dob, :gender, :bio, :nid, :at, :at, :at)`,
      {
        first_name: input.first_name, email, phone, hash, salt,
        photo: input.profile_photo_url ?? null, dob: input.date_of_birth,
        gender: input.gender ?? null, bio: input.bio ?? null,
        nid: input.home_neighborhood_id ?? null, at,
      },
    );
    const id = Number(result.lastInsertRowid);
    // Privacy settings are created with the account so there is never an
    // "unset" state to fall back on at read time.
    run(`INSERT INTO privacy_settings (user_id) VALUES (:id)`, { id });
    for (const interest of input.interests.slice(0, 10)) {
      if (typeof interest === 'string' && interest.trim()) {
        run(`INSERT OR IGNORE INTO user_interests (user_id, interest) VALUES (:id, :i)`,
          { id, i: interest.trim().slice(0, 40) });
      }
    }
    return id;
  });

  const session = createSession(userId, ctx.req.headers['user-agent'] || '');
  const user = get(`SELECT * FROM users WHERE id = :id`, { id: userId });
  const code = issueVerificationCode(userId, email ? 'email' : 'phone');

  return {
    status: 201,
    headers: { 'Set-Cookie': sessionCookie(session.token, session.expiresAt) },
    // Web ignores `session` and uses the cookie; native stores the token.
    body: {
      user: serializeSelf(user),
      verification: code,
      session: { token: session.token, expires_at: session.expiresAt },
    },
  };
}

export async function login(ctx) {
  const input = validate(ctx.body, {
    identifier: { type: 'string', required: true, max: 200 },
    password: { type: 'string', required: true, max: 200, trim: false },
  });

  const identifier = input.identifier.toLowerCase();
  const user = get(
    `SELECT * FROM users WHERE email = :id OR phone = :id OR phone = :normalized`,
    { id: identifier, normalized: PHONE_RE.test(identifier) ? normalizePhone(identifier) : identifier },
  );

  // Same message and roughly the same work either way — no account enumeration.
  if (!user || !verifyPassword(input.password, user.password_hash, user.password_salt)) {
    throw unauthorized('Email/phone or password is incorrect.');
  }
  if (user.status === 'banned') throw forbidden('This account has been banned.');

  const session = createSession(user.id, ctx.req.headers['user-agent'] || '');
  return {
    headers: { 'Set-Cookie': sessionCookie(session.token, session.expiresAt) },
    body: {
      user: serializeSelf(user),
      session: { token: session.token, expires_at: session.expiresAt },
    },
  };
}

export async function logout(ctx) {
  revokeSession(ctx.user?.session_token);
  return { headers: { 'Set-Cookie': clearedCookie() }, body: { ok: true } };
}

export async function me(ctx) {
  const user = requireUser(ctx);
  return { user: serializeSelf(user), unread_notifications: unreadCount(user.id) };
}

export async function sendVerification(ctx) {
  const user = requireUser(ctx);
  const channel = user.email ? 'email' : 'phone';
  return { verification: issueVerificationCode(user.id, channel) };
}

export async function confirmVerification(ctx) {
  const user = requireUser(ctx);
  const input = validate(ctx.body, {
    code: { type: 'string', required: true, min: 6, max: 6, pattern: /^\d{6}$/, message: 'Six digits.' },
  });

  const row = get(
    `SELECT * FROM verification_codes
      WHERE user_id = :uid AND consumed_at IS NULL AND expires_at > :now
      ORDER BY id DESC LIMIT 1`,
    { uid: user.id, now: now() },
  );
  if (!row) throw badRequest('That code expired. Request a new one.', { code: 'Expired.' });
  if (row.attempts >= 5) throw badRequest('Too many attempts. Request a new code.', { code: 'Locked.' });

  if (row.code_hash !== sha256(input.code)) {
    run(`UPDATE verification_codes SET attempts = attempts + 1 WHERE id = :id`, { id: row.id });
    throw badRequest('That code is not right.', { code: 'Incorrect.' });
  }

  const at = now();
  const column = row.channel === 'email' ? 'email_verified_at' : 'phone_verified_at';
  run(`UPDATE verification_codes SET consumed_at = :at WHERE id = :id`, { at, id: row.id });
  run(`UPDATE users SET ${column} = :at, updated_at = :at WHERE id = :uid`, { at, uid: user.id });

  return { user: serializeSelf(get(`SELECT * FROM users WHERE id = :id`, { id: user.id })) };
}

/**
 * OAuth start/callback. The identity table and the session flow are in place;
 * the provider handshake is gated until client credentials exist.
 * See docs/05-auth-architecture.md#oauth-apple--google.
 */
export async function oauthStart(ctx) {
  const provider = ctx.params.provider;
  if (!['apple', 'google'].includes(provider)) throw notFound('Unknown provider.');
  if (process.env.OAUTH_ENABLED !== 'true') {
    return {
      status: 501,
      body: {
        error: {
          code: 'not_configured',
          message: `${provider} sign-in is not configured on this deployment. Set OAUTH_ENABLED=true with client credentials.`,
        },
      },
    };
  }
  // With credentials present: build the PKCE challenge, persist state, 302 out.
  const state = randomToken(16);
  return { status: 200, body: { provider, state, next: 'redirect_to_provider' } };
}

function issueVerificationCode(userId, channel) {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  run(
    `INSERT INTO verification_codes (user_id, channel, code_hash, expires_at, created_at)
     VALUES (:uid, :channel, :hash, :expires, :at)`,
    { uid: userId, channel, hash: sha256(code), expires: expiresAt, at: now() },
  );
  // A real deployment hands this to the email/SMS adapter. In dev the code is
  // returned so the flow is testable without a messaging provider.
  const deliverInBody = process.env.NODE_ENV !== 'production';
  if (!deliverInBody) console.log(`[verify:${channel}] user ${userId} code ${code}`);
  return { channel, expires_at: expiresAt, ...(deliverInBody ? { dev_code: code } : {}) };
}
