// Auth, venue authorization, verification, promotions, and admin enforcement.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, signIn, client, makeVenueAdmin, createVenue, countGoing, TONIGHT } from './helpers.js';
import { get, run } from '../server/db.js';
import { now } from '../server/lib/time.js';

let server;
before(async () => { server = await startTestServer(); });
after(async () => { await server.close(); });

describe('Signup and auth', () => {
  test('enforces the 21+ gate', async () => {
    const c = client(server.base);
    const nineteen = new Date();
    nineteen.setFullYear(nineteen.getFullYear() - 19);
    const res = await c.post('/api/auth/signup', {
      first_name: 'Too Young', email: 'young@example.com', password: 'test-password-1',
      date_of_birth: nineteen.toISOString().slice(0, 10), accept_terms: true,
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error.fields.date_of_birth, /21 or older/);
  });

  test('requires an email or a phone number', async () => {
    const c = client(server.base);
    const res = await c.post('/api/auth/signup', {
      first_name: 'Nobody', password: 'test-password-1', date_of_birth: '1998-02-02', accept_terms: true,
    });
    assert.equal(res.status, 400);
  });

  test('requires accepting the terms', async () => {
    const c = client(server.base);
    const res = await c.post('/api/auth/signup', {
      first_name: 'Skipper', email: 'skip@example.com', password: 'test-password-1',
      date_of_birth: '1998-02-02',
    });
    assert.equal(res.status, 400);
    assert.ok(res.body.error.fields.accept_terms);
  });

  test('rejects a weak or very common password', async () => {
    const c = client(server.base);
    for (const password of ['short', 'password123']) {
      const res = await c.post('/api/auth/signup', {
        first_name: 'Weak', email: `weak-${password}@example.com`, password,
        date_of_birth: '1998-02-02', accept_terms: true,
      });
      assert.equal(res.status, 400, `expected ${password} to be refused`);
    }
  });

  test('refuses a duplicate email', async () => {
    const first = await signIn(server.base, { email: 'dupe@example.com' });
    const c = client(server.base);
    const res = await c.post('/api/auth/signup', {
      first_name: 'Copy', email: 'dupe@example.com', password: 'test-password-1',
      date_of_birth: '1998-02-02', accept_terms: true,
    });
    assert.equal(res.status, 409);
    assert.ok(first.id);
  });

  test('never stores the password in plaintext', async () => {
    const { id, password } = await signIn(server.base);
    const row = get(`SELECT password_hash, password_salt FROM users WHERE id = :id`, { id });
    assert.ok(row.password_hash.length >= 64);
    assert.ok(!row.password_hash.includes(password));
    assert.notEqual(row.password_hash, password);
  });

  test('gives the same error for a wrong password and an unknown account', async () => {
    const { email } = await signIn(server.base);
    const c = client(server.base);
    const wrongPassword = await c.post('/api/auth/login', { identifier: email, password: 'not-the-password' });
    const noAccount = await c.post('/api/auth/login', { identifier: 'ghost@example.com', password: 'not-the-password' });

    assert.equal(wrongPassword.status, 401);
    assert.equal(noAccount.status, 401);
    assert.equal(wrongPassword.body.error.message, noAccount.body.error.message,
      'differing messages would let anyone enumerate accounts');
  });

  test('logout revokes the session', async () => {
    const { client: c } = await signIn(server.base);
    assert.equal((await c.get('/api/me')).status, 200);
    await c.post('/api/auth/logout');
    assert.equal((await c.get('/api/me')).status, 401);
  });

  test('verification confirms with the issued code and rejects a wrong one', async () => {
    const c = client(server.base);
    const signup = await c.post('/api/auth/signup', {
      first_name: 'Verifier', email: 'verify@example.com', password: 'test-password-1',
      date_of_birth: '1997-03-03', accept_terms: true,
    });
    const code = signup.body.verification.dev_code;
    assert.match(code, /^\d{6}$/);

    const wrong = await c.post('/api/auth/verify/confirm', { code: code === '000000' ? '111111' : '000000' });
    assert.equal(wrong.status, 400);

    const right = await c.post('/api/auth/verify/confirm', { code });
    assert.equal(right.status, 200);
    assert.equal(right.body.user.verified, true);
  });

  test('/api/me exposes contact details only to the account itself', async () => {
    const me = await signIn(server.base, { email: 'mine@example.com' });
    const other = await signIn(server.base);
    await me.client.patch('/api/me/privacy', { profile_visibility: 'everyone' });

    assert.equal((await me.client.get('/api/me')).body.user.email, 'mine@example.com');
    const seen = await other.client.get(`/api/users/${me.id}`);
    assert.equal(seen.status, 200);
    assert.ok(!('email' in seen.body.user));
  });
});

describe('Venue authorization', () => {
  test('VENUE_ADMIN is scoped to the venues they manage', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 1);

    assert.equal((await owner.client.get('/api/venue/1/dashboard')).status, 200);
    const other = await owner.client.get('/api/venue/2/dashboard');
    assert.equal(other.status, 403, 'a Mavericks manager must not see Backyard');
  });

  test('a regular user gets no dashboard at all', async () => {
    const { client: c } = await signIn(server.base);
    assert.equal((await c.get('/api/venue/1/dashboard')).status, 403);
  });

  test('the dashboard reports tonight\'s count, rank and leaderboard', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 3);
    for (let i = 0; i < 3; i++) {
      const { client: c } = await signIn(server.base);
      await c.post('/api/rsvps', { venue_id: 3 });
    }

    const res = await owner.client.get(`/api/venue/3/dashboard?night=${TONIGHT}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.tonight.going, countGoing(3));
    assert.ok(res.body.tonight.rank >= 1);
    assert.ok(res.body.leaderboard.some((row) => row.is_you));
  });

  test('promotions require a verified venue', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 2, { verified: false });

    const payload = {
      title: 'Ladies Night',
      starts_at: new Date().toISOString(),
      ends_at: new Date(Date.now() + 3600_000).toISOString(),
      audience: ['venue_page'],
    };
    const refused = await owner.client.post('/api/venue/2/promotions', payload);
    assert.equal(refused.status, 403);

    run(`UPDATE venues SET verification_status = 'verified' WHERE id = 2`);
    const allowed = await owner.client.post('/api/venue/2/promotions', payload);
    assert.equal(allowed.status, 201);
    assert.equal(allowed.body.promotion.title, 'Ladies Night');
  });

  test('a live promotion surfaces on the feed card', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 4);
    await owner.client.post('/api/venue/4/promotions', {
      title: '$5 Tequila Shots',
      starts_at: new Date(Date.now() - 60_000).toISOString(),
      ends_at: new Date(Date.now() + 3600_000).toISOString(),
      audience: ['home_feed'],
    });

    const feed = await (await fetch(`${server.base}/api/feed?neighborhood=gaslamp`)).json();
    assert.equal(feed.venues.find((v) => v.id === 4).promotion.title, '$5 Tequila Shots');
  });

  test('a promotion must end after it starts', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 1);
    const res = await owner.client.post('/api/venue/1/promotions', {
      title: 'Backwards',
      starts_at: new Date(Date.now() + 3600_000).toISOString(),
      ends_at: new Date().toISOString(),
    });
    assert.equal(res.status, 400);
  });

  test('a verified venue gets 2 announcements per night, then no more', async () => {
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 3);
    await owner.client.post('/api/rsvps', { venue_id: 3 });

    for (let i = 0; i < 2; i++) {
      const res = await owner.client.post(`/api/chats/3/${TONIGHT}/messages`, { body: `announcement ${i}`, as_venue: true });
      assert.equal(res.status, 201);
    }
    const third = await owner.client.post(`/api/chats/3/${TONIGHT}/messages`, { body: 'one more', as_venue: true });
    assert.equal(third.status, 403);
    assert.match(third.body.error.message, /2 announcements/);
  });
});

describe('Venue verification', () => {
  // Fresh venues, so a suite that ran earlier cannot have already verified them.
  const claimBase = {
    business_name: 'Backyard PB LLC',
    address: '832 Garnet Ave',
    business_phone: '+18585550142',
    business_email: 'riley@backyardpb.example',
    license_number: 'SD-2024-88104',
    contact_name: 'Riley Vance',
    contact_role: 'General Manager',
  };

  test('a claim moves the venue to pending and reaches the admin queue', async () => {
    const venueId = createVenue('Claimable One');
    const claimant = await signIn(server.base);
    const res = await claimant.client.post('/api/venue-claims', { ...claimBase, venue_id: venueId });
    assert.equal(res.status, 201);
    assert.equal(get(`SELECT verification_status AS s FROM venues WHERE id = :id`, { id: venueId }).s, 'pending');

    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    const queue = await admin.client.get('/api/admin/claims?status=pending');
    assert.ok(queue.body.claims.some((c) => c.venue_id === venueId));
  });

  test('refuses a second pending claim on the same venue', async () => {
    const venueId = createVenue('Claimable Two');
    const first = await signIn(server.base);
    assert.equal((await first.client.post('/api/venue-claims', { ...claimBase, venue_id: venueId })).status, 201);

    const second = await signIn(server.base);
    const res = await second.client.post('/api/venue-claims', { ...claimBase, venue_id: venueId });
    assert.equal(res.status, 409);
  });

  test('refuses a claim on an already-verified venue', async () => {
    const venueId = createVenue('Already Verified');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    const opportunist = await signIn(server.base);
    const res = await opportunist.client.post('/api/venue-claims', { ...claimBase, venue_id: venueId });
    assert.equal(res.status, 409);
    assert.match(res.body.error.message, /already verified/i);
  });

  test('approval grants the badge, the dashboard, and VENUE_ADMIN', async () => {
    const venueId = createVenue('Claimable Three');
    const claimant = await signIn(server.base);
    await claimant.client.post('/api/venue-claims', { ...claimBase, venue_id: venueId });
    const claim = get(`SELECT id FROM venue_claims WHERE venue_id = :v AND status = 'pending'`, { v: venueId });

    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    const decided = await admin.client.post(`/api/admin/claims/${claim.id}/decide`, { decision: 'approve' });
    assert.equal(decided.status, 200);

    const venue = get(`SELECT verification_status AS s, owner_user_id AS o FROM venues WHERE id = :id`, { id: venueId });
    assert.equal(venue.s, 'verified');
    assert.equal(venue.o, claimant.id);
    assert.equal(get(`SELECT role AS r FROM users WHERE id = :id`, { id: claimant.id }).r, 'VENUE_ADMIN');
    assert.equal((await claimant.client.get(`/api/venue/${venueId}/dashboard`)).status, 200);

    const inbox = await claimant.client.get('/api/notifications');
    assert.ok(inbox.body.notifications.some((n) => n.type === 'venue_claim_update'));
  });

  test('rejection returns the venue to unclaimed and notifies the claimant', async () => {
    const venueId = createVenue('Claimable Four');
    const claimant = await signIn(server.base);
    await claimant.client.post('/api/venue-claims', { ...claimBase, venue_id: venueId });
    const claim = get(`SELECT id FROM venue_claims WHERE venue_id = :v AND status = 'pending'`, { v: venueId });

    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    await admin.client.post(`/api/admin/claims/${claim.id}/decide`, {
      decision: 'reject', notes: 'Licence number did not match the state register.',
    });

    assert.equal(get(`SELECT verification_status AS s FROM venues WHERE id = :id`, { id: venueId }).s, 'unclaimed');
    assert.equal(get(`SELECT role AS r FROM users WHERE id = :id`, { id: claimant.id }).r, 'USER');
  });

  test('only a platform admin can decide a claim', async () => {
    const venueId = createVenue('Claimable Five');
    const claimant = await signIn(server.base);
    await claimant.client.post('/api/venue-claims', { ...claimBase, venue_id: venueId });
    const claim = get(`SELECT id FROM venue_claims WHERE venue_id = :v AND status = 'pending'`, { v: venueId });

    const bystander = await signIn(server.base);
    const res = await bystander.client.post(`/api/admin/claims/${claim.id}/decide`, { decision: 'approve' });
    assert.equal(res.status, 403);
  });

  test('every decision writes an audit row naming the acting admin', async () => {
    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    const audit = await admin.client.get('/api/admin/audit');
    assert.ok(audit.body.actions.length > 0);
    assert.ok(audit.body.actions.every((a) => a.admin_user_id && a.action));
  });
});

describe('Moderation enforcement', () => {
  test('a ban revokes sessions and withdraws the banned user\'s RSVPs', async () => {
    const offender = await signIn(server.base);
    await offender.client.post('/api/rsvps', { venue_id: 1 });
    const before = countGoing(1);

    const reporter = await signIn(server.base);
    await reporter.client.post('/api/reports', {
      target_type: 'user', target_id: offender.id, reason: 'harassment',
    });
    const report = get(`SELECT id FROM reports WHERE target_id = :id AND status = 'open'`, { id: offender.id });

    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    const res = await admin.client.post(`/api/admin/reports/${report.id}/decide`, { decision: 'ban_user' });
    assert.equal(res.status, 200);

    assert.equal(countGoing(1), before - 1, 'a ban that leaves the count inflated is not a ban');
    assert.equal((await offender.client.get('/api/me')).status, 401, 'sessions must be revoked');
  });

  test('removing a message hides it without deleting the record', async () => {
    const author = await signIn(server.base);
    await author.client.post('/api/rsvps', { venue_id: 1 });
    const posted = await author.client.post(`/api/chats/1/${TONIGHT}/messages`, { body: 'buy followers at spam.example' });
    const messageId = posted.body.message.id;

    const reporter = await signIn(server.base);
    await reporter.client.post('/api/reports', { target_type: 'message', target_id: messageId, reason: 'spam' });
    const report = get(`SELECT id FROM reports WHERE target_type = 'message' AND target_id = :id`, { id: messageId });

    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    await admin.client.post(`/api/admin/reports/${report.id}/decide`, { decision: 'remove_content' });

    const row = get(`SELECT body, moderation_status AS s FROM chat_messages WHERE id = :id`, { id: messageId });
    assert.equal(row.s, 'removed');
    assert.equal(row.body, 'buy followers at spam.example', 'removal is soft, so it stays auditable');

    const history = await author.client.get(`/api/chats/1/${TONIGHT}/messages`);
    const shown = history.body.messages.find((m) => m.id === messageId);
    assert.equal(shown.removed, true);
    assert.equal(shown.body, '[removed by moderator]');
  });

  test('an admin cannot decide a report they filed', async () => {
    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    const target = await signIn(server.base);
    await admin.client.post('/api/reports', { target_type: 'user', target_id: target.id, reason: 'spam' });
    const report = get(`SELECT id FROM reports WHERE reporter_id = :id AND status = 'open'`, { id: admin.id });

    const res = await admin.client.post(`/api/admin/reports/${report.id}/decide`, { decision: 'dismiss' });
    assert.equal(res.status, 400);
  });

  test('suspending a venue hides it from the feed and kills its promotions', async () => {
    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    await admin.client.post('/api/admin/venues/4/status', { status: 'suspended', reason: 'promotion abuse' });

    const feed = await (await fetch(`${server.base}/api/feed?neighborhood=gaslamp`)).json();
    assert.ok(!feed.venues.some((v) => v.id === 4));
    assert.equal(get(`SELECT COUNT(*) AS n FROM promotions WHERE venue_id = 4 AND active = 1`).n, 0);
  });

  test('the overview reports the north-star metric', async () => {
    const admin = await signIn(server.base, { role: 'PLATFORM_ADMIN' });
    const res = await admin.client.get('/api/admin/overview');
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.users.weekly_active_rsvps, 'number');
    assert.ok(res.body.users.weekly_active_rsvps > 0);
  });
});

describe('Notifications', () => {
  test('promotions are opt-in, so a default account is not notified', async () => {
    const attendee = await signIn(server.base);
    await attendee.client.post('/api/rsvps', { venue_id: 1 });

    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 1);
    const res = await owner.client.post('/api/venue/1/promotions', {
      title: 'Half off wells',
      starts_at: new Date().toISOString(),
      ends_at: new Date(Date.now() + 3600_000).toISOString(),
      audience: ['rsvp_users'],
    });

    assert.equal(res.status, 201);
    const inbox = await attendee.client.get('/api/notifications');
    assert.ok(!inbox.body.notifications.some((n) => n.type === 'promotion'),
      'promotions default off — an unrequested push is how you lose the permission');
  });

  test('opting in delivers the promotion to the inbox', async () => {
    const attendee = await signIn(server.base);
    await attendee.client.patch('/api/me/privacy', { notify_promotions: true });
    await attendee.client.post('/api/rsvps', { venue_id: 2 });

    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, 2);
    await owner.client.post('/api/venue/2/promotions', {
      title: 'Free entry before 10',
      starts_at: new Date().toISOString(),
      ends_at: new Date(Date.now() + 3600_000).toISOString(),
      audience: ['rsvp_users'],
    });

    const inbox = await attendee.client.get('/api/notifications');
    assert.ok(inbox.body.notifications.some((n) => n.title.includes('Free entry before 10')));
    assert.ok(inbox.body.unread > 0);
  });

  test('marking read clears the unread count', async () => {
    const user = await signIn(server.base);
    run(`INSERT INTO notifications (user_id, type, title, created_at) VALUES (:u, 'moderation', 'Test', :at)`,
      { u: user.id, at: now() });

    assert.ok((await user.client.get('/api/notifications')).body.unread > 0);
    const res = await user.client.post('/api/notifications/read', { all: true });
    assert.equal(res.body.unread, 0);
  });

  test('one user cannot read another\'s inbox', async () => {
    const a = await signIn(server.base);
    const b = await signIn(server.base);
    run(`INSERT INTO notifications (user_id, type, title, created_at) VALUES (:u, 'moderation', 'For A only', :at)`,
      { u: a.id, at: now() });

    const inbox = await b.client.get('/api/notifications');
    assert.ok(!inbox.body.notifications.some((n) => n.title === 'For A only'));
  });
});
