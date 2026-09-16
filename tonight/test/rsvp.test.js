// The RSVP is the product. These tests protect the count's integrity.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, signIn, countGoing, TONIGHT } from './helpers.js';
import { run } from '../server/db.js';
import { now } from '../server/lib/time.js';

let server;
before(async () => { server = await startTestServer(); });
after(async () => { await server.close(); });

describe('RSVP', () => {
  test('records a going RSVP and increments the venue count', async () => {
    const before_ = countGoing(1);
    const { client } = await signIn(server.base);

    const res = await client.post('/api/rsvps', { venue_id: 1 });
    assert.equal(res.status, 201);
    assert.equal(res.body.rsvp.status, 'going');
    assert.equal(res.body.going, before_ + 1);
    assert.equal(res.body.chat.unlocked, true);
  });

  test('a double tap cannot become two people', async () => {
    const { client } = await signIn(server.base);
    const first = await client.post('/api/rsvps', { venue_id: 2 });
    const second = await client.post('/api/rsvps', { venue_id: 2 });
    const third = await client.post('/api/rsvps', { venue_id: 2 });

    assert.equal(second.body.going, first.body.going);
    assert.equal(third.body.going, first.body.going);
  });

  test('cancelling decrements the count and keeps the row for the audit trail', async () => {
    const { client } = await signIn(server.base);
    const added = await client.post('/api/rsvps', { venue_id: 3 });
    const removed = await client.del('/api/rsvps', { venue_id: 3 });

    assert.equal(removed.body.rsvp.status, 'not_going');
    assert.equal(removed.body.going, added.body.going - 1);
  });

  test('RSVPing somewhere new moves you — one venue per night', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 1 });
    const moved = await client.post('/api/rsvps', { venue_id: 2 });

    assert.equal(moved.body.switched_from?.venue_id, 1, 'response names the venue left behind');

    const mine = await client.get('/api/rsvps/mine');
    assert.deepEqual(mine.body.rsvps.map((r) => r.venue.id), [2],
      'one answer to "where are you going tonight"');
  });

  test('switching venues decrements the one you left', async () => {
    const first = await signIn(server.base);
    await first.client.post('/api/rsvps', { venue_id: 1 });
    const beforeSwitch = countGoing(1);

    await first.client.post('/api/rsvps', { venue_id: 2 });
    assert.equal(countGoing(1), beforeSwitch - 1);
  });

  test('you can still hold different venues on different nights', async () => {
    const { client } = await signIn(server.base);
    const tomorrow = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    await client.post('/api/rsvps', { venue_id: 1, night_date: TONIGHT });
    await client.post('/api/rsvps', { venue_id: 2, night_date: tomorrow });

    const mine = await client.get('/api/rsvps/mine');
    assert.equal(mine.body.rsvps.length, 2, 'the limit is per night, not per user');
  });

  test('rejects a night that has already passed', async () => {
    const { client } = await signIn(server.base);
    const res = await client.post('/api/rsvps', { venue_id: 1, night_date: '2020-01-01' });
    assert.equal(res.status, 400);
    assert.match(res.body.error.fields.night_date, /tonight or later/i);
  });

  test('rejects a night beyond the 60-day horizon', async () => {
    const { client } = await signIn(server.base);
    const far = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
    const res = await client.post('/api/rsvps', { venue_id: 1, night_date: far });
    assert.equal(res.status, 400);
  });

  test('requires a verified contact channel', async () => {
    const { client } = await signIn(server.base, { verify: false });
    const res = await client.post('/api/rsvps', { venue_id: 1 });
    assert.equal(res.status, 403);
    assert.match(res.body.error.message, /verify/i);
  });

  test('anonymous callers cannot RSVP', async () => {
    const res = await fetch(`${server.base}/api/rsvps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ venue_id: 1 }),
    });
    assert.equal(res.status, 401);
  });

  test('a suspended account can browse but not RSVP', async () => {
    const { client, id } = await signIn(server.base);
    const until = new Date(Date.now() + 86_400_000).toISOString();
    run(`UPDATE users SET status = 'suspended', suspended_until = :u WHERE id = :id`, { u: until, id });

    assert.equal((await client.get('/api/feed')).status, 200);
    assert.equal((await client.post('/api/rsvps', { venue_id: 1 })).status, 403);
  });

  test('a suspension past its expiry clears itself on the next request', async () => {
    const { client, id } = await signIn(server.base);
    const past = new Date(Date.now() - 60_000).toISOString();
    run(`UPDATE users SET status = 'suspended', suspended_until = :u WHERE id = :id`, { u: past, id });

    const res = await client.post('/api/rsvps', { venue_id: 1 });
    assert.equal(res.status, 201);
  });

  test('rate limits runaway RSVP traffic', async () => {
    const { client } = await signIn(server.base);
    let limited = false;
    for (let i = 0; i < 40; i++) {
      const res = await client.post('/api/rsvps', { venue_id: (i % 3) + 1 });
      if (res.status === 429) { limited = true; break; }
    }
    assert.ok(limited, 'expected a 429 within the RSVP rate-limit window');
  });
});

describe('Ranking and trending', () => {
  test('ranks venues by how many people are going', async () => {
    // 3 → Mavericks, 2 → Backyard, 1 → El Prez
    for (const [venueId, people] of [[1, 3], [2, 2], [3, 1]]) {
      for (let i = 0; i < people; i++) {
        const { client } = await signIn(server.base);
        await client.post('/api/rsvps', { venue_id: venueId });
      }
    }
    const res = await fetch(`${server.base}/api/feed?neighborhood=pacific-beach`);
    const feed = await res.json();
    const ordered = feed.venues.map((v) => v.going);

    assert.deepEqual(ordered, [...ordered].sort((a, b) => b - a), 'feed must be sorted by count');
    assert.equal(feed.venues[0].rank, 1);
    assert.equal(feed.neighborhood.slug, 'pacific-beach');
  });

  test('the feed scopes to one neighborhood', async () => {
    const res = await fetch(`${server.base}/api/feed?neighborhood=gaslamp`);
    const feed = await res.json();
    assert.deepEqual(feed.venues.map((v) => v.name), ['Vault']);
  });

  test('marks at most one venue HOT, and only above the velocity threshold', async () => {
    const res = await fetch(`${server.base}/api/feed?neighborhood=pacific-beach`);
    const feed = await res.json();
    const hot = feed.venues.filter((v) => v.hot);
    assert.ok(hot.length <= 1, 'if everything is hot, nothing is');
    for (const venue of hot) assert.ok(venue.last_hour >= 20);
  });

  test('velocity counts only the last 60 minutes', async () => {
    const { client, id } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 4 });
    // Backdate it out of the window.
    run(`UPDATE rsvps SET created_at = :old WHERE user_id = :id`,
      { old: new Date(Date.now() - 4 * 3600_000).toISOString(), id });

    const feed = await (await fetch(`${server.base}/api/feed?neighborhood=gaslamp`)).json();
    const vault = feed.venues.find((v) => v.id === 4);
    assert.equal(vault.last_hour, 0);
    assert.ok(vault.going >= 1, 'the total still counts it');
  });

  test('reports the viewer\'s own RSVP state on each card', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 2 });

    const feed = (await client.get('/api/feed?neighborhood=pacific-beach')).body;
    assert.equal(feed.venues.find((v) => v.id === 2).viewer_going, true);
    assert.equal(feed.venues.find((v) => v.id === 3).viewer_going, false);
  });
});
