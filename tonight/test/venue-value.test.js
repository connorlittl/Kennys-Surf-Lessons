// Signature nights, guest feedback, and the performer demand board.
// The feedback tests care most about anonymity — that is the property that
// makes managers trust it and guests answer honestly.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, signIn, makeVenueAdmin, createVenue, TONIGHT } from './helpers.js';
import { get, run } from '../server/db.js';
import { now } from '../server/lib/time.js';
import { MIN_RESPONSES } from '../server/feedback.js';
import { weekdayOf } from '../server/series.js';

let server;
before(async () => { server = await startTestServer(); });
after(async () => { await server.close(); });

const YESTERDAY = new Date(Date.parse(TONIGHT) - 86_400_000).toISOString().slice(0, 10);

/** RSVP straight into the table — the API refuses past nights. */
function attend(userId, venueId, night = YESTERDAY) {
  run(`INSERT OR IGNORE INTO rsvps (user_id, venue_id, night_date, status, created_at, updated_at)
       VALUES (:u, :v, :n, 'going', :at, :at)`, { u: userId, v: venueId, n: night, at: now() });
}

describe('Signature nights', () => {
  test('a verified venue can create one and it shows on its page', async () => {
    const venueId = createVenue('Shore Club');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    const res = await owner.client.post(`/api/venue/${venueId}/series`, {
      title: 'Fish Races',
      tagline: 'Wednesdays since 2011',
      weekday: 3,
      starts_at_local: '20:00',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.series.weekday_name, 'Wednesday');

    const pub = await owner.client.get(`/api/venues/${venueId}/series`);
    assert.equal(pub.body.series[0].title, 'Fish Races');
  });

  test('it lands on the feed only on its weekday', async () => {
    const venueId = createVenue('Weekday Test');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    const todayWeekday = weekdayOf(TONIGHT);
    await owner.client.post(`/api/venue/${venueId}/series`, {
      title: 'Tonight Only Thing', weekday: todayWeekday,
    });

    const onNight = (await owner.client.get(`/api/feed?night=${TONIGHT}`)).body
      .venues.find((v) => v.id === venueId);
    assert.equal(onNight.signature_night?.title, 'Tonight Only Thing');

    const otherNight = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    const offNight = (await owner.client.get(`/api/feed?night=${otherNight}`)).body
      .venues.find((v) => v.id === venueId);
    assert.equal(offNight.signature_night, null, 'a Wednesday thing must not show on Thursday');
  });

  test('pausing one removes it from the public list but keeps it for the owner', async () => {
    const venueId = createVenue('Pausable');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);
    const created = await owner.client.post(`/api/venue/${venueId}/series`,
      { title: 'Karaoke', weekday: 1 });
    const id = created.body.series.id;

    await owner.client.patch(`/api/venue/${venueId}/series/${id}`, { active: false });

    assert.equal((await owner.client.get(`/api/venues/${venueId}/series`)).body.series.length, 0);
    assert.equal((await owner.client.get(`/api/venue/${venueId}/series`)).body.series.length, 1);
  });

  test('someone else\'s venue is off limits', async () => {
    const venueId = createVenue('Not Yours');
    const stranger = await signIn(server.base);
    const res = await stranger.client.post(`/api/venue/${venueId}/series`, { title: 'Nope', weekday: 2 });
    assert.equal(res.status, 403);
  });

  test('rejects a weekday outside 0–6', async () => {
    const venueId = createVenue('Bad Weekday');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);
    assert.equal((await owner.client.post(`/api/venue/${venueId}/series`,
      { title: 'Eighth Day', weekday: 9 })).status, 400);
  });
});

describe('Guest feedback', () => {
  test('only someone who said they were going can rate the night', async () => {
    const venueId = createVenue('Feedback Bar');
    const stranger = await signIn(server.base);

    const refused = await stranger.client.post(`/api/venues/${venueId}/feedback`, {
      night_date: YESTERDAY, rating: 1, comment: 'never went but here is my opinion',
    });
    assert.equal(refused.status, 403);

    attend(stranger.id, venueId);
    const allowed = await stranger.client.post(`/api/venues/${venueId}/feedback`, {
      night_date: YESTERDAY, rating: 4,
    });
    assert.equal(allowed.status, 201);
  });

  test('a night that has not happened cannot be rated', async () => {
    const venueId = createVenue('Future Bar');
    const user = await signIn(server.base);
    const tomorrow = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    attend(user.id, venueId, tomorrow);

    const res = await user.client.post(`/api/venues/${venueId}/feedback`,
      { night_date: tomorrow, rating: 5 });
    assert.equal(res.status, 400);
  });

  test('answering twice edits rather than stacks', async () => {
    const venueId = createVenue('Edit Bar');
    const user = await signIn(server.base);
    attend(user.id, venueId);

    await user.client.post(`/api/venues/${venueId}/feedback`, { night_date: YESTERDAY, rating: 2 });
    const second = await user.client.post(`/api/venues/${venueId}/feedback`,
      { night_date: YESTERDAY, rating: 5, comment: 'actually it was great' });
    assert.equal(second.body.updated, true);

    const rows = get(`SELECT COUNT(*) AS n FROM venue_feedback WHERE venue_id = :v`, { v: venueId });
    assert.equal(rows.n, 1);
  });

  test('aspect scores must be known and in range', async () => {
    const venueId = createVenue('Scores Bar');
    const user = await signIn(server.base);
    attend(user.id, venueId);

    assert.equal((await user.client.post(`/api/venues/${venueId}/feedback`, {
      night_date: YESTERDAY, rating: 3, scores: { telepathy: 4 },
    })).status, 400);

    assert.equal((await user.client.post(`/api/venues/${venueId}/feedback`, {
      night_date: YESTERDAY, rating: 3, scores: { music: 9 },
    })).status, 400);

    assert.equal((await user.client.post(`/api/venues/${venueId}/feedback`, {
      night_date: YESTERDAY, rating: 3, scores: { music: 4, wait: 2 },
    })).status, 201);
  });

  test('the summary is withheld until enough people have answered', async () => {
    const venueId = createVenue('Quiet Bar');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    // One response: not enough to be anonymous.
    const lone = await signIn(server.base);
    attend(lone.id, venueId);
    await lone.client.post(`/api/venues/${venueId}/feedback`,
      { night_date: YESTERDAY, rating: 1, comment: 'the bathroom was filthy' });

    const early = await owner.client.get(`/api/venue/${venueId}/feedback`);
    assert.equal(early.body.enough, false);
    assert.equal(early.body.avg_rating, null);
    assert.deepEqual(early.body.comments, [], 'one comment identifies its author');
    assert.match(early.body.message, /identified/i);
  });

  test('the summary appears at the threshold, and never names anyone', async () => {
    const venueId = createVenue('Busy Bar');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    for (let i = 0; i < MIN_RESPONSES; i++) {
      const guest = await signIn(server.base, { first_name: `Guest${i}` });
      attend(guest.id, venueId);
      await guest.client.post(`/api/venues/${venueId}/feedback`, {
        night_date: YESTERDAY,
        rating: 3,
        comment: `comment ${i}`,
        scores: { music: 5, wait: 1, service: 4 },
      });
    }

    const res = await owner.client.get(`/api/venue/${venueId}/feedback`);
    assert.equal(res.body.enough, true);
    assert.equal(res.body.responses, MIN_RESPONSES);
    assert.equal(res.body.avg_rating, 3);

    // The whole point: actionable, and anonymous.
    assert.equal(res.body.weakest.aspect, 'wait', 'worst aspect leads');
    assert.equal(res.body.strongest.aspect, 'music');

    const serialized = JSON.stringify(res.body);
    assert.ok(!serialized.includes('user_id'), 'never expose who answered');
    assert.ok(!serialized.includes('Guest0'), 'never expose a name');
    for (const c of res.body.comments) {
      assert.deepEqual(Object.keys(c).sort(), ['comment', 'night_date', 'rating']);
    }
  });

  test('a manager cannot read another venue\'s feedback', async () => {
    const mine = createVenue('Mine');
    const theirs = createVenue('Theirs');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, mine);
    assert.equal((await owner.client.get(`/api/venue/${theirs}/feedback`)).status, 403);
  });

  test('pending prompts list nights you went to but have not rated', async () => {
    const venueId = createVenue('Prompt Bar');
    const user = await signIn(server.base);
    attend(user.id, venueId);

    const before_ = await user.client.get('/api/feedback/pending');
    assert.ok(before_.body.nights.some((n) => n.venue_id === venueId));

    await user.client.post(`/api/venues/${venueId}/feedback`, { night_date: YESTERDAY, rating: 4 });
    const after = await user.client.get('/api/feedback/pending');
    assert.ok(!after.body.nights.some((n) => n.venue_id === venueId), 'answered nights drop off');
  });
});

describe('Performers', () => {
  function makePerformer(name, opts = {}) {
    const res = run(
      `INSERT INTO performers (slug, name, genres, claimed_by, verification_status, created_at)
       VALUES (:slug, :name, :genres, :claimed, :vs, :at)`,
      {
        slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name, genres: opts.genres ?? 'house',
        claimed: opts.claimedBy ?? null,
        vs: opts.claimedBy ? 'verified' : 'unclaimed',
        at: now(),
      },
    );
    return Number(res.lastInsertRowid);
  }

  test('voting is a toggle and moves the count', async () => {
    const pid = makePerformer('DJ Toggle');
    const user = await signIn(server.base);

    const on = await user.client.post(`/api/performers/${pid}/vote`);
    assert.equal(on.body.voted, true);
    assert.equal(on.body.votes, 1);

    const off = await user.client.post(`/api/performers/${pid}/vote`);
    assert.equal(off.body.voted, false);
    assert.equal(off.body.votes, 0);
  });

  test('one account is one vote, however many times they tap', async () => {
    const pid = makePerformer('DJ Once');
    const user = await signIn(server.base);
    await user.client.post(`/api/performers/${pid}/vote`);
    await user.client.post(`/api/performers/${pid}/vote`);
    await user.client.post(`/api/performers/${pid}/vote`);

    const detail = await user.client.get(`/api/performers/${pid}`);
    assert.equal(detail.body.performer.votes, 1);
  });

  test('the board ranks by votes and reports the viewer\'s own', async () => {
    const popular = makePerformer('DJ Popular');
    const quiet = makePerformer('DJ Quiet');

    const voters = [];
    for (let i = 0; i < 3; i++) voters.push(await signIn(server.base));
    for (const v of voters) await v.client.post(`/api/performers/${popular}/vote`);
    await voters[0].client.post(`/api/performers/${quiet}/vote`);

    const board = (await voters[0].client.get('/api/performers')).body.performers;
    const p = board.find((x) => x.id === popular);
    const q = board.find((x) => x.id === quiet);
    assert.ok(p.rank < q.rank, 'more votes ranks higher');
    assert.equal(p.votes, 3);
    assert.equal(p.viewer_voted, true);
  });

  test('a verified venue can request a booking; an unverified one cannot', async () => {
    const pid = makePerformer('DJ Bookable');
    const venueId = createVenue('Booking Bar');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId, { verified: false });

    const tomorrow = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    const refused = await owner.client.post(`/api/venue/${venueId}/bookings`,
      { performer_id: pid, night_date: tomorrow });
    assert.equal(refused.status, 403);

    run(`UPDATE venues SET verification_status = 'verified' WHERE id = :id`, { id: venueId });
    const ok = await owner.client.post(`/api/venue/${venueId}/bookings`,
      { performer_id: pid, night_date: tomorrow, message: 'Saturday headline?' });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.booking.status, 'requested');
  });

  test('only the performer who claimed the profile can answer', async () => {
    const dj = await signIn(server.base, { first_name: 'Smith' });
    const pid = makePerformer('DJ Smith', { claimedBy: dj.id });
    const venueId = createVenue('Respond Bar');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    const tomorrow = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    const req = await owner.client.post(`/api/venue/${venueId}/bookings`,
      { performer_id: pid, night_date: tomorrow });
    const bookingId = req.body.booking.id;

    const imposter = await signIn(server.base);
    assert.equal((await imposter.client.post(`/api/performer-bookings/${bookingId}/respond`,
      { action: 'confirm' })).status, 404);

    const mine = await dj.client.get('/api/performer-bookings/mine');
    assert.equal(mine.body.bookings.length, 1);

    const confirmed = await dj.client.post(`/api/performer-bookings/${bookingId}/respond`,
      { action: 'confirm' });
    assert.equal(confirmed.body.booking.status, 'confirmed');
  });

  test('a confirmed booking becomes the venue\'s lineup that night', async () => {
    const dj = await signIn(server.base);
    const pid = makePerformer('DJ Lineup', { claimedBy: dj.id });
    const venueId = createVenue('Lineup Bar');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    const tomorrow = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    const req = await owner.client.post(`/api/venue/${venueId}/bookings`,
      { performer_id: pid, night_date: tomorrow });

    // Requested is not booked — nothing should show yet.
    let card = (await owner.client.get(`/api/feed?night=${tomorrow}`)).body
      .venues.find((v) => v.id === venueId);
    assert.deepEqual(card.lineup, []);

    await dj.client.post(`/api/performer-bookings/${req.body.booking.id}/respond`, { action: 'confirm' });

    card = (await owner.client.get(`/api/feed?night=${tomorrow}`)).body
      .venues.find((v) => v.id === venueId);
    assert.equal(card.lineup[0]?.name, 'DJ Lineup');
  });

  test('a declined booking stays off the lineup', async () => {
    const dj = await signIn(server.base);
    const pid = makePerformer('DJ Declines', { claimedBy: dj.id });
    const venueId = createVenue('Declined Bar');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);

    const tomorrow = new Date(Date.parse(TONIGHT) + 86_400_000).toISOString().slice(0, 10);
    const req = await owner.client.post(`/api/venue/${venueId}/bookings`,
      { performer_id: pid, night_date: tomorrow });
    await dj.client.post(`/api/performer-bookings/${req.body.booking.id}/respond`, { action: 'decline' });

    const card = (await owner.client.get(`/api/feed?night=${tomorrow}`)).body
      .venues.find((v) => v.id === venueId);
    assert.deepEqual(card.lineup, []);
  });

  test('a booking cannot be made for a night that has passed', async () => {
    const pid = makePerformer('DJ Past');
    const venueId = createVenue('Past Bar');
    const owner = await signIn(server.base);
    makeVenueAdmin(owner.id, venueId);
    assert.equal((await owner.client.post(`/api/venue/${venueId}/bookings`,
      { performer_id: pid, night_date: '2020-01-01' })).status, 400);
  });
});
