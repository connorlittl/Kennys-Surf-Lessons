// Each test file gets a fresh in-memory database and a real HTTP server, so
// the tests exercise the same pipeline as production: routing, rate limiting,
// session cookies, validation, and the privacy-filtering serializers.
import { openDatabase, closeDatabase, run, get } from '../server/db.js';
import { createServer } from '../server/index.js';
import { resetLimits } from '../server/lib/ratelimit.js';
import { closeAll } from '../server/realtime.js';
import { hashPassword } from '../server/lib/passwords.js';
import { now, nightDateFor } from '../server/lib/time.js';

process.env.NODE_ENV = 'test';

export const TONIGHT = nightDateFor();

export async function startTestServer() {
  openDatabase(':memory:');
  resetLimits();
  seedGeography();
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    base,
    async close() {
      closeAll();
      await new Promise((resolve) => server.close(resolve));
      closeDatabase();
    },
  };
}

function seedGeography() {
  const at = now();
  run(`INSERT INTO countries (id, code, name) VALUES (1, 'US', 'United States')`);
  run(`INSERT INTO regions (id, country_id, code, name) VALUES (1, 1, 'CA', 'California')`);
  run(`INSERT INTO cities (id, region_id, name, slug, latitude, longitude)
       VALUES (1, 1, 'San Diego', 'san-diego', 32.71, -117.16)`);
  run(`INSERT INTO neighborhoods (id, city_id, name, slug, latitude, longitude)
       VALUES (1, 1, 'Pacific Beach', 'pacific-beach', 32.79, -117.24)`);
  run(`INSERT INTO neighborhoods (id, city_id, name, slug, latitude, longitude)
       VALUES (2, 1, 'Gaslamp', 'gaslamp', 32.71, -117.16)`);

  for (const [id, name, slug, hood] of [
    [1, 'Mavericks', 'mavericks', 1],
    [2, 'Backyard', 'backyard', 1],
    [3, 'El Prez', 'el-prez', 1],
    [4, 'Vault', 'vault', 2],
  ]) {
    run(`INSERT INTO venues (id, slug, name, neighborhood_id, address, category, created_at)
         VALUES (:id, :slug, :name, :hood, :addr, 'bar', :at)`,
      { id, slug, name, hood, addr: `${id}00 Test St`, at });
  }
}

/** A client that carries its own cookie jar, like a real app instance would. */
export function client(base) {
  let cookie = null;
  async function request(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : {} };
  }
  return {
    get: (p) => request('GET', p),
    post: (p, b) => request('POST', p, b ?? {}),
    patch: (p, b) => request('PATCH', p, b ?? {}),
    del: (p, b) => request('DELETE', p, b ?? {}),
    get cookie() { return cookie; },
  };
}

let userCounter = 0;

/** Creates a verified, active user and returns a logged-in client. */
export async function signIn(base, overrides = {}) {
  userCounter += 1;
  const email = overrides.email || `user${userCounter}@example.com`;
  const password = overrides.password || 'test-password-1';
  const c = client(base);

  // Every fixture user signs up from 127.0.0.1, which the signup limiter would
  // (correctly) throttle after five. The limiter has its own tests; here it
  // would only be testing the fixture.
  resetLimits();
  const res = await c.post('/api/auth/signup', {
    first_name: overrides.first_name || `User${userCounter}`,
    email,
    password,
    date_of_birth: overrides.date_of_birth || '2000-01-15',
    home_neighborhood_id: 1,
    accept_terms: true,
    ...overrides.extra,
  });
  if (res.status !== 201) throw new Error(`signup failed: ${JSON.stringify(res.body)}`);

  const id = res.body.user.id;
  if (overrides.verify !== false) {
    run(`UPDATE users SET email_verified_at = :at WHERE id = :id`, { at: now(), id });
  }
  if (overrides.role) {
    run(`UPDATE users SET role = :role WHERE id = :id`, { role: overrides.role, id });
  }
  return { client: c, id, email, password };
}

let venueCounter = 100;

/** A fresh unclaimed venue, so a suite is not affected by what ran before it. */
export function createVenue(name, neighborhoodId = 1) {
  venueCounter += 1;
  const id = venueCounter;
  run(`INSERT INTO venues (id, slug, name, neighborhood_id, address, category, created_at)
       VALUES (:id, :slug, :name, :hood, :addr, 'bar', :at)`,
    { id, slug: `venue-${id}`, name, hood: neighborhoodId, addr: `${id} Fresh St`, at: now() });
  return id;
}

export function makeVenueAdmin(userId, venueId, { verified = true } = {}) {
  run(`INSERT INTO venue_admins (venue_id, user_id, role, created_at) VALUES (:v, :u, 'owner', :at)`,
    { v: venueId, u: userId, at: now() });
  run(`UPDATE users SET role = 'VENUE_ADMIN' WHERE id = :u`, { u: userId });
  if (verified) {
    run(`UPDATE venues SET verification_status = 'verified', owner_user_id = :u WHERE id = :v`,
      { u: userId, v: venueId });
  }
}

/** Headcount — what the product shows. A party of three counts as three. */
export function countGoing(venueId, night = TONIGHT) {
  return get(
    `SELECT COALESCE(SUM(1 + guests), 0) AS n FROM rsvps
      WHERE venue_id = :v AND night_date = :n AND status = 'going'`,
    { v: venueId, n: night },
  ).n;
}

/** Rows, not people — the other half of the dashboard's story. */
export function countParties(venueId, night = TONIGHT) {
  return get(
    `SELECT COUNT(*) AS n FROM rsvps WHERE venue_id = :v AND night_date = :n AND status = 'going'`,
    { v: venueId, n: night },
  ).n;
}
