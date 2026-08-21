import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

// Not a security control on its own — it just stops the most embarrassing
// choices from reaching the database.
const COMMON = new Set([
  'password', 'password1', '12345678', '123456789', 'qwertyui', 'letmein1',
  'iloveyou', 'sunshine', 'football', 'baseball', 'password123', 'qwerty123',
]);

export function hashPassword(plain) {
  const salt = randomBytes(16).toString('hex');
  return { hash: derive(plain, salt), salt };
}

export function verifyPassword(plain, hash, salt) {
  if (!hash || !salt) return false;
  const candidate = Buffer.from(derive(plain, salt), 'hex');
  const stored = Buffer.from(hash, 'hex');
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

export function passwordProblem(plain) {
  if (typeof plain !== 'string' || plain.length < 8) return 'Use at least 8 characters.';
  if (plain.length > 200) return 'That password is too long.';
  if (COMMON.has(plain.toLowerCase())) return 'That password is too common.';
  return null;
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function derive(plain, salt) {
  return scryptSync(plain, salt, SCRYPT.keylen, SCRYPT).toString('hex');
}
