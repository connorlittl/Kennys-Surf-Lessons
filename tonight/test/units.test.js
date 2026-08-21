// Unit tests for the pieces the API tests exercise only indirectly.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { nightDateFor, nightStrip, nightLabel, ageFrom, isValidNightDate } from '../server/lib/time.js';
import { hashPassword, verifyPassword, passwordProblem, sha256 } from '../server/lib/passwords.js';
import { validate } from '../server/lib/validate.js';
import { consume, resetLimits } from '../server/lib/ratelimit.js';
import { distanceMiles } from '../server/ranking.js';

describe('Night math', () => {
  test('2 AM Saturday still belongs to Friday night', () => {
    const lateSaturday = new Date('2026-08-22T09:30:00Z'); // 02:30 PDT Saturday
    assert.equal(nightDateFor(lateSaturday, 'America/Los_Angeles'), '2026-08-21');
  });

  test('7 PM Friday belongs to Friday night', () => {
    const fridayEvening = new Date('2026-08-22T02:00:00Z'); // 19:00 PDT Friday
    assert.equal(nightDateFor(fridayEvening, 'America/Los_Angeles'), '2026-08-21');
  });

  test('5 AM Saturday has rolled over to Saturday night', () => {
    const dawn = new Date('2026-08-22T12:30:00Z'); // 05:30 PDT Saturday
    assert.equal(nightDateFor(dawn, 'America/Los_Angeles'), '2026-08-22');
  });

  test('the strip starts with tonight and runs forward', () => {
    const strip = nightStrip(7, new Date('2026-08-22T02:00:00Z'), 'America/Los_Angeles');
    assert.equal(strip.length, 7);
    assert.equal(strip[0].night_date, '2026-08-21');
    assert.equal(strip[0].is_tonight, true);
    assert.equal(strip[1].night_date, '2026-08-22');
    assert.equal(strip[0].weekday, 'Fri');
  });

  test('labels tonight as "Tonight" and other nights by weekday', () => {
    assert.equal(nightLabel('2026-08-21', '2026-08-21').prefix, 'Tonight');
    assert.equal(nightLabel('2026-08-22', '2026-08-21').prefix, 'Saturday');
  });

  test('rejects malformed night dates', () => {
    assert.equal(isValidNightDate('2026-08-21'), true);
    for (const bad of ['21-08-2026', 'tonight', '', null, '2026-13-45']) {
      assert.equal(isValidNightDate(bad), false, `${bad} should be invalid`);
    }
  });

  test('derives age from a date of birth', () => {
    const twentyOne = new Date();
    twentyOne.setFullYear(twentyOne.getFullYear() - 21);
    twentyOne.setDate(twentyOne.getDate() - 1);
    assert.equal(ageFrom(twentyOne.toISOString().slice(0, 10)), 21);
  });
});

describe('Passwords', () => {
  test('round-trips a correct password and rejects a wrong one', () => {
    const { hash, salt } = hashPassword('a-real-password');
    assert.equal(verifyPassword('a-real-password', hash, salt), true);
    assert.equal(verifyPassword('a-real-passwore', hash, salt), false);
  });

  test('salts, so the same password hashes differently per user', () => {
    const a = hashPassword('same-password-here');
    const b = hashPassword('same-password-here');
    assert.notEqual(a.hash, b.hash);
    assert.notEqual(a.salt, b.salt);
  });

  test('a missing hash never verifies', () => {
    assert.equal(verifyPassword('anything', null, null), false);
  });

  test('flags short and common passwords', () => {
    assert.ok(passwordProblem('short'));
    assert.ok(passwordProblem('password'));
    assert.equal(passwordProblem('a-perfectly-fine-one'), null);
  });

  test('sha256 is stable — session lookups depend on it', () => {
    assert.equal(sha256('token'), sha256('token'));
    assert.notEqual(sha256('token'), sha256('token '));
  });
});

describe('Validation', () => {
  test('collects every field error in one response', () => {
    try {
      validate({ name: '', count: 'abc' }, {
        name: { type: 'string', required: true },
        count: { type: 'int', required: true },
      });
      assert.fail('should have thrown');
    } catch (err) {
      assert.equal(err.status, 400);
      assert.ok(err.fields.name);
      assert.ok(err.fields.count);
    }
  });

  test('applies defaults and coerces types', () => {
    const out = validate({ flag: 'true', n: '42' }, {
      flag: { type: 'bool' },
      n: { type: 'int' },
      missing: { type: 'string', default: 'fallback' },
    });
    assert.deepEqual(out, { flag: true, n: 42, missing: 'fallback' });
  });

  test('enforces enums, lengths and ranges', () => {
    assert.throws(() => validate({ s: 'nope' }, { s: { type: 'enum', values: ['a', 'b'] } }));
    assert.throws(() => validate({ s: 'x'.repeat(50) }, { s: { type: 'string', max: 10 } }));
    assert.throws(() => validate({ n: 999 }, { n: { type: 'int', max: 10 } }));
  });

  test('trims strings so " " is treated as absent', () => {
    const out = validate({ s: '  hello  ' }, { s: { type: 'string' } });
    assert.equal(out.s, 'hello');
  });
});

describe('Rate limiting', () => {
  test('allows up to the limit, then refuses', () => {
    resetLimits();
    for (let i = 0; i < 10; i++) consume('login', 'ip-a');
    assert.throws(() => consume('login', 'ip-a'), /Too many requests/);
  });

  test('buckets are per identity', () => {
    resetLimits();
    for (let i = 0; i < 10; i++) consume('login', 'ip-b');
    assert.doesNotThrow(() => consume('login', 'ip-c'));
  });

  test('buckets are per route class', () => {
    resetLimits();
    for (let i = 0; i < 10; i++) consume('login', 'ip-d');
    assert.doesNotThrow(() => consume('rsvp', 'ip-d'));
  });
});

describe('Distance', () => {
  test('measures a short San Diego hop in miles', () => {
    // Garnet Ave to the Mission Beach boardwalk, roughly 2 miles.
    const miles = distanceMiles(32.7975, -117.2410, 32.7705, -117.2525);
    assert.ok(miles > 1.5 && miles < 2.5, `got ${miles}`);
  });

  test('returns null rather than NaN when a coordinate is missing', () => {
    assert.equal(distanceMiles(32.79, -117.24, null, undefined), null);
  });
});
