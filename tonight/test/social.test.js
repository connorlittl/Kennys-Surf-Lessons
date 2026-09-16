// Chat access, privacy filtering, and blocking — the consent layer.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, signIn, TONIGHT } from './helpers.js';
import { run, get } from '../server/db.js';
import { now } from '../server/lib/time.js';

let server;
before(async () => { server = await startTestServer(); });
after(async () => { await server.close(); });

describe('Chat access', () => {
  test('an RSVP is the key to the room', async () => {
    const { client } = await signIn(server.base);

    const locked = await client.get(`/api/chats/1/${TONIGHT}/messages`);
    assert.equal(locked.status, 403);
    assert.match(locked.body.error.message, /I'm Going/i);

    await client.post('/api/rsvps', { venue_id: 1 });
    const unlocked = await client.get(`/api/chats/1/${TONIGHT}/messages`);
    assert.equal(unlocked.status, 200);
    assert.equal(unlocked.body.venue.name, 'Mavericks');
  });

  test('cancelling the RSVP closes the room again', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 2 });
    assert.equal((await client.get(`/api/chats/2/${TONIGHT}/messages`)).status, 200);

    await client.del('/api/rsvps', { venue_id: 2 });
    assert.equal((await client.get(`/api/chats/2/${TONIGHT}/messages`)).status, 403);
  });

  test('an RSVP for one venue does not open another venue\'s room', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 1 });
    assert.equal((await client.get(`/api/chats/3/${TONIGHT}/messages`)).status, 403);
  });

  test('an RSVP for Friday does not open Saturday\'s room', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 1, night_date: TONIGHT });
    const tomorrow = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    assert.equal((await client.get(`/api/chats/1/${tomorrow}/messages`)).status, 403);
  });

  test('posts a message and reads it back', async () => {
    const { client } = await signIn(server.base, { first_name: 'Maya' });
    await client.post('/api/rsvps', { venue_id: 1 });

    const posted = await client.post(`/api/chats/1/${TONIGHT}/messages`, { body: 'what time is everyone getting there' });
    assert.equal(posted.status, 201);
    assert.equal(posted.body.message.author.first_name, 'Maya');

    const history = await client.get(`/api/chats/1/${TONIGHT}/messages`);
    assert.ok(history.body.messages.some((m) => m.body === 'what time is everyone getting there'));
  });

  test('rate limits message flooding', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 1 });

    let limited = false;
    for (let i = 0; i < 15; i++) {
      const res = await client.post(`/api/chats/1/${TONIGHT}/messages`, { body: `msg ${i}` });
      if (res.status === 429) { limited = true; break; }
    }
    assert.ok(limited, 'expected a 429 inside the message window');
  });

  test('an archived room is read-only', async () => {
    const { client, id } = await signIn(server.base);
    const past = '2020-05-05';
    // Backdate an RSVP straight into the database — the API refuses past nights.
    run(`INSERT INTO rsvps (user_id, venue_id, night_date, status, created_at, updated_at)
         VALUES (:u, 1, :n, 'going', :at, :at)`, { u: id, n: past, at: now() });
    run(`INSERT INTO chats (venue_id, night_date, created_at) VALUES (1, :n, :at)`, { n: past, at: now() });

    const read = await client.get(`/api/chats/1/${past}/messages`);
    assert.equal(read.status, 200);
    assert.equal(read.body.archived, true);

    const write = await client.post(`/api/chats/1/${past}/messages`, { body: 'late' });
    assert.equal(write.status, 403);
    assert.match(write.body.error.message, /read-only/i);
  });

  test('a regular user cannot post as the venue', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 1 });
    const res = await client.post(`/api/chats/1/${TONIGHT}/messages`, { body: 'free drinks!', as_venue: true });
    assert.equal(res.status, 403);
  });
});

describe('People Going privacy', () => {
  test('counts everyone but lists only people who opted in', async () => {
    const shown = await signIn(server.base, { first_name: 'Visible' });
    const hidden = await signIn(server.base, { first_name: 'Hidden' });
    await shown.client.post('/api/rsvps', { venue_id: 3 });
    await hidden.client.post('/api/rsvps', { venue_id: 3 });
    await hidden.client.patch('/api/me/privacy', { show_in_people_going: false });

    const res = await shown.client.get(`/api/venues/3/people?night=${TONIGHT}`);
    const names = res.body.people.map((p) => p.first_name);

    assert.equal(res.body.total_going, 2, 'the count stays honest');
    assert.ok(names.includes('Visible'));
    assert.ok(!names.includes('Hidden'), 'opting out removes you from the list');
  });

  test('never exposes contact details or date of birth', async () => {
    const viewer = await signIn(server.base);
    const other = await signIn(server.base, { first_name: 'Private' });
    await viewer.client.post('/api/rsvps', { venue_id: 1 });
    await other.client.post('/api/rsvps', { venue_id: 1 });

    const res = await viewer.client.get(`/api/venues/1/people?night=${TONIGHT}`);
    for (const person of res.body.people) {
      assert.ok(!('email' in person), 'email must never be serialized');
      assert.ok(!('phone' in person));
      assert.ok(!('date_of_birth' in person), 'only the derived age is public');
      assert.equal(typeof person.age, 'number');
    }
  });

  test('profile_visibility=nobody hides the profile from everyone else', async () => {
    const viewer = await signIn(server.base);
    const recluse = await signIn(server.base);
    await recluse.client.patch('/api/me/privacy', { profile_visibility: 'nobody' });

    const res = await viewer.client.get(`/api/users/${recluse.id}`);
    assert.equal(res.status, 403);
    assert.equal((await recluse.client.get(`/api/users/${recluse.id}`)).status, 200, 'still visible to themselves');
  });

  test('profile_visibility=attendees needs a shared night', async () => {
    const viewer = await signIn(server.base);
    const target = await signIn(server.base);   // default is 'attendees'

    assert.equal((await viewer.client.get(`/api/users/${target.id}`)).status, 403);

    await viewer.client.post('/api/rsvps', { venue_id: 2 });
    await target.client.post('/api/rsvps', { venue_id: 2 });
    assert.equal((await viewer.client.get(`/api/users/${target.id}`)).status, 200);
  });

  test('rsvp_visibility=nobody hides tonight\'s plans on the profile', async () => {
    const viewer = await signIn(server.base);
    const target = await signIn(server.base);
    await target.client.patch('/api/me/privacy', { profile_visibility: 'everyone', rsvp_visibility: 'nobody' });
    await target.client.post('/api/rsvps', { venue_id: 1 });

    const res = await viewer.client.get(`/api/users/${target.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.user.tonight, null);
  });
});

describe('Blocking', () => {
  test('cuts both directions in People Going', async () => {
    const blocker = await signIn(server.base, { first_name: 'Blocker' });
    const blocked = await signIn(server.base, { first_name: 'Blocked' });
    await blocker.client.patch('/api/me/privacy', { profile_visibility: 'everyone' });
    await blocked.client.patch('/api/me/privacy', { profile_visibility: 'everyone' });
    await blocker.client.post('/api/rsvps', { venue_id: 4 });
    await blocked.client.post('/api/rsvps', { venue_id: 4 });

    await blocker.client.post('/api/blocks', { user_id: blocked.id });

    const asBlocker = await blocker.client.get(`/api/venues/4/people?night=${TONIGHT}`);
    assert.ok(!asBlocker.body.people.some((p) => p.id === blocked.id));

    const asBlocked = await blocked.client.get(`/api/venues/4/people?night=${TONIGHT}`);
    assert.ok(!asBlocked.body.people.some((p) => p.id === blocker.id),
      'the block applies to the blocked user too, not just the blocker');
  });

  test('hides chat history in both directions', async () => {
    const a = await signIn(server.base, { first_name: 'Ann' });
    const b = await signIn(server.base, { first_name: 'Ben' });
    await a.client.post('/api/rsvps', { venue_id: 2 });
    await b.client.post('/api/rsvps', { venue_id: 2 });
    await a.client.post(`/api/chats/2/${TONIGHT}/messages`, { body: 'ann was here' });
    await b.client.post(`/api/chats/2/${TONIGHT}/messages`, { body: 'ben was here' });

    await a.client.post('/api/blocks', { user_id: b.id });

    const aSees = (await a.client.get(`/api/chats/2/${TONIGHT}/messages`)).body.messages.map((m) => m.body);
    const bSees = (await b.client.get(`/api/chats/2/${TONIGHT}/messages`)).body.messages.map((m) => m.body);
    assert.ok(!aSees.includes('ben was here'));
    assert.ok(!bSees.includes('ann was here'));
  });

  test('severs the friendship in both directions', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await a.client.post('/api/friends/requests', { user_id: b.id });
    const req = (await b.client.get('/api/friends/requests')).body.incoming[0];
    await b.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'accept' });

    await a.client.post('/api/blocks', { user_id: b.id });

    const edges = get(
      `SELECT COUNT(*) AS n FROM friendships
        WHERE (requester_id = :a AND addressee_id = :b) OR (requester_id = :b AND addressee_id = :a)`,
      { a: a.id, b: b.id },
    ).n;
    assert.equal(edges, 0, 'a block must not leave a friendship standing');
  });

  test('a block also cancels a pending request', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await a.client.post('/api/friends/requests', { user_id: b.id });
    await b.client.post('/api/blocks', { user_id: a.id });

    assert.equal((await b.client.get('/api/friends/requests')).body.incoming.length, 0);
  });

  test('blocking yourself is refused', async () => {
    const { client, id } = await signIn(server.base);
    assert.equal((await client.post('/api/blocks', { user_id: id })).status, 400);
  });
});

describe('Reporting', () => {
  test('files a report and refuses a duplicate', async () => {
    const reporter = await signIn(server.base);
    const target = await signIn(server.base);

    const first = await reporter.client.post('/api/reports', {
      target_type: 'user', target_id: target.id, reason: 'harassment',
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.severity, 'P1');

    const second = await reporter.client.post('/api/reports', {
      target_type: 'user', target_id: target.id, reason: 'harassment',
    });
    assert.equal(second.status, 409);
  });

  test('assigns P0 to the highest-severity reasons', async () => {
    const reporter = await signIn(server.base);
    const target = await signIn(server.base);
    const res = await reporter.client.post('/api/reports', {
      target_type: 'user', target_id: target.id, reason: 'underage',
    });
    assert.equal(res.body.severity, 'P0');
  });

  test('you cannot report yourself', async () => {
    const { client, id } = await signIn(server.base);
    const res = await client.post('/api/reports', { target_type: 'user', target_id: id, reason: 'spam' });
    assert.equal(res.status, 400);
  });
});
