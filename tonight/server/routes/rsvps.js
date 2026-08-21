// The RSVP — the one action the whole product is built around.
import { all, get, run, transaction } from '../db.js';
import { validate } from '../lib/validate.js';
import { now, nightDateFor, isValidNightDate, nightLabel } from '../lib/time.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireVerifiedUser } from '../auth.js';
import { publish, T } from '../realtime.js';
import { venueCount, venueRank } from '../ranking.js';
import { maybeEmitMilestone, notifyFollowersOfRsvp } from '../notifications.js';
import { serializeVenue } from '../serialize.js';

const RSVP_SCHEMA = {
  venue_id: { type: 'int', required: true, min: 1 },
  night_date: { type: 'date' },
};

/** POST /api/rsvps — "I'm Going". Idempotent. */
export async function create(ctx) {
  const user = requireVerifiedUser(ctx);
  const input = validate(ctx.body, RSVP_SCHEMA);
  const night = input.night_date || nightDateFor();
  assertNightIsBookable(night);

  const venue = loadActiveVenue(input.venue_id);
  const at = now();

  const wasGoing = get(
    `SELECT status FROM rsvps WHERE user_id = :uid AND venue_id = :vid AND night_date = :night`,
    { uid: user.id, vid: venue.id, night },
  )?.status === 'going';

  transaction(() => {
    // The UNIQUE(user_id, venue_id, night_date) index is what makes the count
    // trustworthy — a double tap can never become two people.
    run(
      `INSERT INTO rsvps (user_id, venue_id, night_date, status, created_at, updated_at)
       VALUES (:uid, :vid, :night, 'going', :at, :at)
       ON CONFLICT (user_id, venue_id, night_date)
       DO UPDATE SET status = 'going', updated_at = :at`,
      { uid: user.id, vid: venue.id, night, at },
    );
    ensureChatRoom(venue.id, night, at);
  });

  const count = venueCount(venue.id, night);
  broadcastCount(venue, night, count);

  if (!wasGoing) {
    maybeEmitMilestone(venue, night, count);
    notifyFollowersOfRsvp(user, venue, night);
  }

  return {
    status: 201,
    body: {
      rsvp: { venue_id: venue.id, night_date: night, status: 'going' },
      going: count,
      chat: { venue_id: venue.id, night_date: night, unlocked: true },
    },
  };
}

/** DELETE /api/rsvps — "Not Going". Flips status; the row stays for the audit trail. */
export async function cancel(ctx) {
  const user = requireVerifiedUser(ctx);
  const input = validate(ctx.body, RSVP_SCHEMA);
  const night = input.night_date || nightDateFor();
  const venue = loadActiveVenue(input.venue_id);

  const existing = get(
    `SELECT * FROM rsvps WHERE user_id = :uid AND venue_id = :vid AND night_date = :night`,
    { uid: user.id, vid: venue.id, night },
  );
  if (!existing) throw notFound('You have not RSVPd to that night.');

  run(`UPDATE rsvps SET status = 'not_going', updated_at = :at WHERE id = :id`,
    { at: now(), id: existing.id });

  const count = venueCount(venue.id, night);
  broadcastCount(venue, night, count);

  return { rsvp: { venue_id: venue.id, night_date: night, status: 'not_going' }, going: count };
}

/** GET /api/rsvps/mine — the Activity tab's "your nights". */
export async function mine(ctx) {
  const user = requireVerifiedUser(ctx);
  const rows = all(
    `SELECT r.night_date, r.status, r.created_at,
            v.*, n.name AS neighborhood_name, c.name AS city_name
       FROM rsvps r
       JOIN venues v ON v.id = r.venue_id
       JOIN neighborhoods n ON n.id = v.neighborhood_id
       JOIN cities c ON c.id = n.city_id
      WHERE r.user_id = :uid AND r.status = 'going' AND r.night_date >= :today
      ORDER BY r.night_date ASC, v.name ASC`,
    { uid: user.id, today: nightDateFor() },
  );

  return {
    rsvps: rows.map((row) => ({
      night_date: row.night_date,
      label: nightLabel(row.night_date),
      created_at: row.created_at,
      going: venueCount(row.id, row.night_date),
      rank: venueRank(row.id, row.night_date)?.rank ?? null,
      venue: serializeVenue(row),
    })),
  };
}

/** Rooms are created on the first RSVP, not up front for every venue-night. */
export function ensureChatRoom(venueId, nightDate, at = now()) {
  run(`INSERT OR IGNORE INTO chats (venue_id, night_date, created_at) VALUES (:vid, :night, :at)`,
    { vid: venueId, night: nightDate, at });
  return get(`SELECT * FROM chats WHERE venue_id = :vid AND night_date = :night`,
    { vid: venueId, night: nightDate });
}

/** 327 → 328 on every open client, plus the reordered leaderboard. */
function broadcastCount(venue, night, count) {
  const rank = venueRank(venue.id, night);
  const payload = {
    venue_id: venue.id,
    venue_name: venue.name,
    night_date: night,
    going: count,
    rank: rank?.rank ?? null,
    last_hour: rank?.last_hour ?? 0,
  };
  publish(T.venue(venue.id, night), 'rsvp_count', payload);
  publish(T.neighborhood(venue.neighborhood_id, night), 'rsvp_count', payload);
}

function loadActiveVenue(venueId) {
  const venue = get(`SELECT * FROM venues WHERE id = :id`, { id: venueId });
  if (!venue) throw notFound('That venue does not exist.');
  if (venue.status !== 'active') throw notFound('That venue is not available.');
  return venue;
}

/** No RSVPs into the past, and a 60-day horizon keeps the data honest. */
function assertNightIsBookable(night) {
  if (!isValidNightDate(night)) throw badRequest('Invalid night.', { night_date: 'Use YYYY-MM-DD.' });
  const today = nightDateFor();
  if (night < today) throw badRequest('That night has already passed.', { night_date: 'Pick tonight or later.' });
  const horizon = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  if (night > horizon) throw badRequest('That is too far out.', { night_date: 'Within the next 60 days.' });
}
