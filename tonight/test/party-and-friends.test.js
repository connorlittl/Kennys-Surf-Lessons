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

describe('Friend requests', () => {
  // Helper: the full request -> accept handshake.
  async function befriend(a, b) {
    await a.client.post('/api/friends/requests', { user_id: b.id });
    const req = (await b.client.get('/api/friends/requests')).body.incoming
      .find((r) => r.user.id === a.id);
    await b.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'accept' });
    return req.request_id;
  }

  test('a request stays pending until the other person accepts', async () => {
    const asker = await signIn(server.base, { first_name: 'Asker' });
    const target = await signIn(server.base, { first_name: 'Target' });

    const sent = await asker.client.post('/api/friends/requests', { user_id: target.id });
    assert.equal(sent.status, 201);
    assert.equal(sent.body.relationship, 'requested');

    assert.equal((await asker.client.get('/api/friends')).body.count, 0,
      'requesting is not befriending');
    assert.equal((await target.client.get('/api/friends')).body.count, 0);

    const queue = await target.client.get('/api/friends/requests');
    assert.equal(queue.body.incoming.length, 1);
    assert.equal(queue.body.incoming[0].user.id, asker.id);
    assert.equal((await asker.client.get('/api/friends/requests')).body.outgoing.length, 1);
  });

  test('accepting makes them friends, both ways', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await befriend(a, b);

    assert.equal((await a.client.get('/api/friends')).body.count, 1);
    assert.equal((await b.client.get('/api/friends')).body.count, 1,
      'friendship is symmetric once accepted');
  });

  test('declining leaves them not-friends and clears the queue', async () => {
    const asker = await signIn(server.base);
    const target = await signIn(server.base);
    await asker.client.post('/api/friends/requests', { user_id: target.id });
    const req = (await target.client.get('/api/friends/requests')).body.incoming[0];

    const res = await target.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'decline' });
    assert.equal(res.body.relationship, 'none');
    assert.equal((await target.client.get('/api/friends')).body.count, 0);
    assert.equal((await target.client.get('/api/friends/requests')).body.incoming.length, 0);
  });

  test('crossed requests resolve to a friendship', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await a.client.post('/api/friends/requests', { user_id: b.id });
    const res = await b.client.post('/api/friends/requests', { user_id: a.id });

    assert.equal(res.body.relationship, 'friends');
    assert.equal(res.body.auto_accepted, true, 'both sides asked — nothing left to approve');
    assert.equal((await a.client.get('/api/friends')).body.count, 1);
  });

  test('only the addressee can accept a request', async () => {
    const asker = await signIn(server.base);
    const target = await signIn(server.base);
    const bystander = await signIn(server.base);
    await asker.client.post('/api/friends/requests', { user_id: target.id });
    const req = (await target.client.get('/api/friends/requests')).body.incoming[0];

    const hijack = await bystander.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'accept' });
    assert.equal(hijack.status, 404);
    const selfAccept = await asker.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'accept' });
    assert.equal(selfAccept.status, 404, 'you cannot approve your own request');
  });

  test('re-sending a pending request does not duplicate it', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await a.client.post('/api/friends/requests', { user_id: b.id });
    await a.client.post('/api/friends/requests', { user_id: b.id });

    assert.equal((await b.client.get('/api/friends/requests')).body.incoming.length, 1);
  });

  test('you can withdraw a request you sent', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await a.client.post('/api/friends/requests', { user_id: b.id });
    await a.client.del('/api/friends', { user_id: b.id });

    assert.equal((await b.client.get('/api/friends/requests')).body.incoming.length, 0);
  });

  test('unfriending removes them from both sides', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    await befriend(a, b);
    await a.client.del('/api/friends', { user_id: b.id });

    assert.equal((await a.client.get('/api/friends')).body.count, 0);
    assert.equal((await b.client.get('/api/friends')).body.count, 0);
  });

  test('you cannot friend yourself', async () => {
    const { client, id } = await signIn(server.base);
    assert.equal((await client.post('/api/friends/requests', { user_id: id })).status, 400);
  });

  test('a blocked account cannot send you a request', async () => {
    const me = await signIn(server.base);
    const blocked = await signIn(server.base);
    await me.client.post('/api/blocks', { user_id: blocked.id });

    const res = await blocked.client.post('/api/friends/requests', { user_id: me.id });
    assert.equal(res.status, 404, 'a block hides you entirely');
  });

  test('the addressee is notified, the decliner stays silent', async () => {
    const asker = await signIn(server.base, { first_name: 'Nadia' });
    const target = await signIn(server.base);
    await asker.client.post('/api/friends/requests', { user_id: target.id });

    const inbox = await target.client.get('/api/notifications');
    assert.ok(inbox.body.notifications.some((n) => n.type === 'friend_request'));

    const req = (await target.client.get('/api/friends/requests')).body.incoming[0];
    await target.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'decline' });

    const askerInbox = await asker.client.get('/api/notifications');
    assert.ok(!askerInbox.body.notifications.some((n) => n.title.includes('declin')),
      'a decline is not announced to the person who was declined');
  });

  test('shows where a friend is going tonight', async () => {
    const me = await signIn(server.base);
    const friend = await signIn(server.base, { first_name: 'Dee' });
    await befriend(me, friend);
    await friend.client.post('/api/rsvps', { venue_id: 1 });

    const entry = (await me.client.get('/api/friends')).body.friends.find((f) => f.id === friend.id);
    assert.equal(entry.tonight?.venue_id, 1);
  });

  test('the feed counts only accepted friends', async () => {
    const me = await signIn(server.base);
    const accepted = await signIn(server.base);
    const pendingOnly = await signIn(server.base);

    await befriend(me, accepted);
    await me.client.post('/api/friends/requests', { user_id: pendingOnly.id });   // never accepted

    await accepted.client.post('/api/rsvps', { venue_id: 2 });
    await pendingOnly.client.post('/api/rsvps', { venue_id: 2 });

    const feed = (await me.client.get('/api/feed?neighborhood=pacific-beach')).body;
    const card = feed.venues.find((v) => v.id === 2);
    assert.equal(card.friends_going, 1, 'a pending request is not a friend');
  });

  test('a blocked friend never counts as going', async () => {
    const me = await signIn(server.base);
    const blocked = await signIn(server.base);
    await befriend(me, blocked);
    await blocked.client.post('/api/rsvps', { venue_id: 3 });
    await me.client.post('/api/blocks', { user_id: blocked.id });

    const feed = (await me.client.get('/api/feed?neighborhood=pacific-beach')).body;
    assert.equal(feed.venues.find((v) => v.id === 3).friends_going, 0);
  });

  test('rsvp_visibility=nobody hides a friend from the friend list', async () => {
    const me = await signIn(server.base);
    const private_ = await signIn(server.base);
    await befriend(me, private_);
    await private_.client.patch('/api/me/privacy', { rsvp_visibility: 'nobody' });
    await private_.client.post('/api/rsvps', { venue_id: 4 });

    const friends = (await me.client.get(`/api/friends/tonight?night=${TONIGHT}`)).body;
    assert.ok(!friends.venues.some((v) => v.friends.some((f) => f.id === private_.id)));
  });

  test('rsvp_visibility=friends reveals nothing while a request is only pending', async () => {
    const target = await signIn(server.base);
    await target.client.patch('/api/me/privacy', {
      profile_visibility: 'everyone', rsvp_visibility: 'friends',
    });
    await target.client.post('/api/rsvps', { venue_id: 1 });

    const asker = await signIn(server.base);
    await asker.client.post('/api/friends/requests', { user_id: target.id });

    const pending = await asker.client.get(`/api/users/${target.id}`);
    assert.equal(pending.body.user.tonight, null, 'asking is not being approved');
    assert.equal(pending.body.user.relationship, 'requested');

    // Approve it, and only then do the plans show.
    const req = (await target.client.get('/api/friends/requests')).body.incoming
      .find((r) => r.user.id === asker.id);
    await target.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'accept' });

    const after = await asker.client.get(`/api/users/${target.id}`);
    assert.equal(after.body.user.relationship, 'friends');
    assert.equal(after.body.user.tonight?.[0]?.id, 1);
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

  test('reports the relationship state on each result', async () => {
    const me = await signIn(server.base);
    const other = await signIn(server.base, { first_name: 'Xiomara' });
    const find = async () => (await me.client.get('/api/users/search?q=xio')).body.users
      .find((u) => u.id === other.id);

    assert.equal((await find()).relationship, 'none');

    await me.client.post('/api/friends/requests', { user_id: other.id });
    assert.equal((await find()).relationship, 'requested');

    const req = (await other.client.get('/api/friends/requests')).body.incoming
      .find((r) => r.user.id === me.id);
    await other.client.post(`/api/friends/requests/${req.request_id}/respond`, { action: 'accept' });
    assert.equal((await find()).relationship, 'friends');
  });

  test('requires a signed-in account', async () => {
    const res = await fetch(`${server.base}/api/users/search?q=test`);
    assert.equal(res.status, 401);
  });
});
