// The Rally reconciliation: party-size headcounts and a first-class friend
// graph. These cover the behaviours that changed, not the ones that didn't.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, signIn, makeVenueAdmin, countGoing, TONIGHT } from './helpers.js';
import { get, run } from '../server/db.js';
import { MAX_GUESTS } from '../server/routes/rsvps.js';
import { now } from '../server/lib/time.js';

let server;
before(async () => { server = await startTestServer(); });
after(async () => { await server.close(); });

describe('Party size', () => {
  test('a guest count adds the whole party to the venue headcount', async () => {
    const before_ = countGoing(1);
    const { client } = await signIn(server.base);

    const res = await client.post('/api/rsvps', { venue_id: 1, guests: 2 });
    assert.equal(res.status, 201);
    assert.equal(res.body.rsvp.party_size, 3);
    assert.equal(res.body.rsvp.party_label, '+2');
    assert.equal(res.body.going, before_ + 3, 'one tap, three people');
  });

  test('defaults to a party of one when no guests are sent', async () => {
    const before_ = countGoing(2);
    const { client } = await signIn(server.base);
    const res = await client.post('/api/rsvps', { venue_id: 2 });

    assert.equal(res.body.rsvp.party_size, 1);
    assert.equal(res.body.rsvp.party_label, '');
    assert.equal(res.body.going, before_ + 1);
  });

  test('"5+" is capped at MAX_GUESTS so one account cannot inflate a venue', async () => {
    const before_ = countGoing(3);
    const { client } = await signIn(server.base);
    const res = await client.post('/api/rsvps', { venue_id: 3, guests: 5, guests_plus: true });

    assert.equal(res.body.rsvp.party_label, `${MAX_GUESTS}+`);
    assert.equal(res.body.rsvp.party_size, MAX_GUESTS + 1);
    assert.equal(res.body.going, before_ + MAX_GUESTS + 1, 'never more than 6 from one tap');
  });

  test('rejects a party size above the cap', async () => {
    const { client } = await signIn(server.base);
    const res = await client.post('/api/rsvps', { venue_id: 1, guests: 40 });
    assert.equal(res.status, 400);
    assert.ok(res.body.error.fields.guests);
  });

  test('rejects a negative guest count', async () => {
    const { client } = await signIn(server.base);
    assert.equal((await client.post('/api/rsvps', { venue_id: 1, guests: -3 })).status, 400);
  });

  test('changing your party size updates the row instead of adding one', async () => {
    const { client } = await signIn(server.base);
    const first = await client.post('/api/rsvps', { venue_id: 4, guests: 3 });
    const revised = await client.post('/api/rsvps', { venue_id: 4, guests: 1 });

    assert.equal(revised.body.going, first.body.going - 2, 'headcount follows the new party size');
    const rows = get(`SELECT COUNT(*) AS n FROM rsvps WHERE venue_id = 4 AND night_date = :n`, { n: TONIGHT });
    assert.ok(rows.n >= 1);
  });

  test('cancelling removes the whole party, not just the account', async () => {
    const { client } = await signIn(server.base);
    const before_ = countGoing(2);
    await client.post('/api/rsvps', { venue_id: 2, guests: 4 });
    assert.equal(countGoing(2), before_ + 5);

    await client.del('/api/rsvps', { venue_id: 2 });
    assert.equal(countGoing(2), before_, 'the guests leave with them');
  });

  test('switching venues carries the party to the new venue', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 1, guests: 2 });
    const a = countGoing(1);
    const bBefore = countGoing(2);

    const moved = await client.post('/api/rsvps', { venue_id: 2, guests: 2 });
    assert.equal(countGoing(1), a - 3, 'all three leave the first venue');
    assert.equal(moved.body.going, bBefore + 3, 'all three arrive at the second');
  });

  test('a cancelled RSVP does not resurrect its old party size', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 3, guests: 4 });
    await client.del('/api/rsvps', { venue_id: 3 });

    const before_ = countGoing(3);
    const again = await client.post('/api/rsvps', { venue_id: 3 });   // no guests sent
    assert.equal(again.body.going, before_ + 1, 'back to a party of one');
  });

  test('the feed and People Going agree on the headcount', async () => {
    const { client } = await signIn(server.base);
    await client.post('/api/rsvps', { venue_id: 1, guests: 3 });

    const feed = (await client.get('/api/feed?neighborhood=pacific-beach')).body;
    const card = feed.venues.find((v) => v.id === 1);
    const people = (await client.get(`/api/venues/1/people?night=${TONIGHT}`)).body;

    assert.equal(card.going, people.total_going);
    assert.equal(card.going, countGoing(1));
  });

  test('People Going badges the party rather than inventing faces for guests', async () => {
    const { client, id } = await signIn(server.base, { first_name: 'Hosting' });
    await client.patch('/api/me/privacy', { profile_visibility: 'everyone' });
    await client.post('/api/rsvps', { venue_id: 4, guests: 2 });

    const res = await client.get(`/api/venues/4/people?night=${TONIGHT}`);
    const me = res.body.people.find((p) => p.id === id);
    assert.equal(me.party_label, '+2');
    assert.equal(me.party_size, 3);
    assert.ok(res.body.visible_headcount >= 3);
    assert.ok(res.body.people.length < res.body.total_going, 'guests have no account to list');
  });

  test('the dashboard separates people from parties', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 3);
    const guest = await signIn(server.base);
    await guest.client.post('/api/rsvps', { venue_id: 3, guests: 3 });

    const res = await owner.client.get(`/api/venue/3/dashboard?night=${TONIGHT}`);
    const t = res.body.tonight;
    assert.equal(t.going, countGoing(3));
    assert.ok(t.parties < t.going, '180 groups is not 327 arrivals');
    assert.ok(t.avg_party_size > 1);
  });

  test('week-over-week growth is null rather than fake when there is no prior night', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 2);
    const res = await owner.client.get(`/api/venue/2/dashboard?night=${TONIGHT}`);
    assert.equal(res.body.tonight.growth_vs_last_week, null);
    assert.equal(res.body.tonight.last_week, 0);
  });

  test('week-over-week growth compares the same weekday', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 4);
    const lastWeek = new Date(Date.parse(TONIGHT) - 7 * 86_400_000).toISOString().slice(0, 10);

    // Two people last week, seeded straight into the table (the API refuses past nights).
    const past = await signIn(server.base);
    run(`INSERT INTO rsvps (user_id, venue_id, night_date, status, guests, created_at, updated_at)
         VALUES (:u, 4, :n, 'going', 1, :at, :at)`, { u: past.id, n: lastWeek, at: now() });

    const res = await owner.client.get(`/api/venue/4/dashboard?night=${TONIGHT}`);
    assert.equal(res.body.tonight.last_week, 2);
    assert.equal(typeof res.body.tonight.growth_vs_last_week, 'number');
  });
});

describe('Friends', () => {
  test('lists who you follow and whether it is mutual', async () => {
    const me = await signIn(server.base, { first_name: 'Ana' });
    const oneWay = await signIn(server.base, { first_name: 'Bo' });
    const bothWays = await signIn(server.base, { first_name: 'Cy' });

    await me.client.post('/api/follows', { user_id: oneWay.id });
    await me.client.post('/api/follows', { user_id: bothWays.id });
    await bothWays.client.post('/api/follows', { user_id: me.id });

    const res = await me.client.get('/api/friends');
    assert.equal(res.body.count, 2);
    assert.equal(res.body.friends.find((f) => f.id === oneWay.id).mutual, false);
    assert.equal(res.body.friends.find((f) => f.id === bothWays.id).mutual, true);
  });

  test('shows where a friend is going tonight', async () => {
    const me = await signIn(server.base);
    const friend = await signIn(server.base, { first_name: 'Dee' });
    await me.client.post('/api/follows', { user_id: friend.id });
    await friend.client.post('/api/rsvps', { venue_id: 1 });

    const res = await me.client.get('/api/friends');
    const entry = res.body.friends.find((f) => f.id === friend.id);
    assert.equal(entry.tonight?.venue_id, 1);
  });

  test('the feed carries a friend count per card', async () => {
    const me = await signIn(server.base);
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await me.client.post('/api/follows', { user_id: a.id });
    await me.client.post('/api/follows', { user_id: b.id });
    await a.client.post('/api/rsvps', { venue_id: 2 });
    await b.client.post('/api/rsvps', { venue_id: 2 });

    const feed = (await me.client.get('/api/feed?neighborhood=pacific-beach')).body;
    const card = feed.venues.find((v) => v.id === 2);
    assert.equal(card.friends_going, 2);
    assert.equal(card.friends.length, 2);
  });

  test('a blocked account never counts as a friend going', async () => {
    const me = await signIn(server.base);
    const blocked = await signIn(server.base);
    await me.client.post('/api/follows', { user_id: blocked.id });
    await blocked.client.post('/api/rsvps', { venue_id: 3 });
    await me.client.post('/api/blocks', { user_id: blocked.id });

    const feed = (await me.client.get('/api/feed?neighborhood=pacific-beach')).body;
    assert.equal(feed.venues.find((v) => v.id === 3).friends_going, 0);
  });

  test('rsvp_visibility=nobody keeps a friend out of the friend count', async () => {
    const me = await signIn(server.base);
    const private_ = await signIn(server.base);
    await me.client.post('/api/follows', { user_id: private_.id });
    await private_.client.patch('/api/me/privacy', { rsvp_visibility: 'nobody' });
    await private_.client.post('/api/rsvps', { venue_id: 4 });

    const friends = (await me.client.get(`/api/friends/tonight?night=${TONIGHT}`)).body;
    assert.ok(!friends.venues.some((v) => v.friends.some((f) => f.id === private_.id)));
  });

  test('rsvp_visibility=friends needs the follow to go BOTH ways', async () => {
    const target = await signIn(server.base);
    await target.client.patch('/api/me/privacy', {
      profile_visibility: 'everyone', rsvp_visibility: 'friends',
    });
    await target.client.post('/api/rsvps', { venue_id: 1 });

    // One-way follower: tapping Add must not reveal anyone's plans.
    const stalker = await signIn(server.base);
    await stalker.client.post('/api/follows', { user_id: target.id });
    const hidden = await stalker.client.get(`/api/users/${target.id}`);
    assert.equal(hidden.body.user.tonight, null, 'a one-way follow reveals nothing');

    // Once the target follows back, they are actually friends.
    await target.client.post('/api/follows', { user_id: stalker.id });
    const shown = await stalker.client.get(`/api/users/${target.id}`);
    assert.equal(shown.body.user.tonight?.[0]?.id, 1);
  });
});

describe('People search', () => {
  test('finds an account by first name', async () => {
    const me = await signIn(server.base);
    await signIn(server.base, { first_name: 'Zebedee' });

    const res = await me.client.get('/api/users/search?q=zeb');
    assert.ok(res.body.users.some((u) => u.first_name === 'Zebedee'));
  });

  test('is not shadowed by the /api/users/:id route', async () => {
    const me = await signIn(server.base);
    const res = await me.client.get('/api/users/search?q=zz');
    assert.equal(res.status, 200, 'a 404 here means ":id" swallowed "search"');
    assert.ok(Array.isArray(res.body.users));
  });

  test('needs at least two characters, so it is not a directory dump', async () => {
    const me = await signIn(server.base);
    assert.deepEqual((await me.client.get('/api/users/search?q=a')).body.users, []);
    assert.deepEqual((await me.client.get('/api/users/search')).body.users, []);
  });

  test('never returns someone who hid their profile', async () => {
    const me = await signIn(server.base);
    const hidden = await signIn(server.base, { first_name: 'Quilla' });
    await hidden.client.patch('/api/me/privacy', { profile_visibility: 'nobody' });

    const res = await me.client.get('/api/users/search?q=quil');
    assert.ok(!res.body.users.some((u) => u.id === hidden.id));
  });

  test('never returns a blocked account, in either direction', async () => {
    const me = await signIn(server.base);
    const them = await signIn(server.base, { first_name: 'Wendell' });
    await them.client.post('/api/blocks', { user_id: me.id });

    const res = await me.client.get('/api/users/search?q=wend');
    assert.ok(!res.body.users.some((u) => u.id === them.id),
      'being blocked hides them from you too');
  });

  test('never leaks a contact detail', async () => {
    const me = await signIn(server.base);
    await signIn(server.base, { first_name: 'Yannick', email: 'yannick@example.com' });

    const res = await me.client.get('/api/users/search?q=yan');
    for (const u of res.body.users) {
      assert.ok(!('email' in u) && !('phone' in u) && !('date_of_birth' in u));
    }
  });

  test('reports whether you already follow each result', async () => {
    const me = await signIn(server.base);
    const other = await signIn(server.base, { first_name: 'Xiomara' });

    assert.equal((await me.client.get('/api/users/search?q=xio')).body.users[0].following, false);
    await me.client.post('/api/follows', { user_id: other.id });
    assert.equal((await me.client.get('/api/users/search?q=xio')).body.users[0].following, true);
  });

  test('requires a signed-in account', async () => {
    const res = await fetch(`${server.base}/api/users/search?q=test`);
    assert.equal(res.status, 401);
  });
});
