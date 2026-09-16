// The RSVP — the one action the whole product is built around.
//
// An RSVP is a PARTY: the user plus the guests they say they're bringing. The
// venue count is the sum of those headcounts, because a bar cares how many
// bodies arrive, not how many of them installed the app.
//
// One venue per night. "Where are you going tonight" has a single answer, so
// RSVPing somewhere new moves you rather than adding you — otherwise one
// account could sit in three venues' counts at once and every number would be
// soft. Switching is the common case, not an edge case.
import { all, get, run, transaction } from '../db.js';
import { validate } from '../lib/validate.js';
import { now, nightDateFor, isValidNightDate, nightLabel } from '../lib/time.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireVerifiedUser } from '../auth.js';
import { publish, T } from '../realtime.js';
import { venueCount, venueRank } from '../ranking.js';
import { maybeEmitMilestone, notifyFollowersOfRsvp } from '../notifications.js';
import { serializeVenue } from '../serialize.js';

/**
 * Guests are self-reported and unverifiable, so the contribution of any one
 * account is capped. "5+" is stored as 5 with guests_plus set: the label says
 * "5+", the count only ever credits 6 people. That bound is the whole reason
 * one person cannot inflate a venue on their own.
 */
export const MAX_GUESTS = 5;

const RSVP_SCHEMA = {
  venue_id: { type: 'int', required: true, min: 1 },
  night_date: { type: 'date' },
  guests: { type: 'int', min: 0, max: MAX_GUESTS, default: 0 },
  guests_plus: { type: 'bool', default: false },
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

  // "5+" always means exactly MAX_GUESTS worth of headcount.
  const guests = input.guests_plus ? MAX_GUESTS : input.guests;

  // Any other venue this user had called for the night is vacated.
  const previous = get(
    `SELECT r.id, r.venue_id, v.neighborhood_id, v.name
       FROM rsvps r JOIN venues v ON v.id = r.venue_id
      WHERE r.user_id = :uid AND r.night_date = :night
        AND r.status = 'going' AND r.venue_id <> :vid`,
    { uid: user.id, night, vid: venue.id },
  );

  transaction(() => {
    if (previous) {
      run(`UPDATE rsvps SET status = 'not_going', guests = 0, guests_plus = 0, updated_at = :at WHERE id = :id`,
        { at, id: previous.id });
    }
    // The UNIQUE(user_id, venue_id, night_date) index is what makes the count
    // trustworthy — a double tap can never become two parties. Re-tapping with
    // a different party size updates the row rather than adding one.
    run(
      `INSERT INTO rsvps (user_id, venue_id, night_date, status, guests, guests_plus, created_at, updated_at)
       VALUES (:uid, :vid, :night, 'going', :guests, :plus, :at, :at)
       ON CONFLICT (user_id, venue_id, night_date)
       DO UPDATE SET status = 'going', guests = :guests, guests_plus = :plus, updated_at = :at`,
      { uid: user.id, vid: venue.id, night, guests, plus: input.guests_plus, at },
    );
    ensureChatRoom(venue.id, night, at);
  });

  const count = venueCount(venue.id, night);
  broadcastCount(venue, night, count);

  // The venue they left has to drop on every open client too, or the old
  // number sits there looking authoritative.
  if (previous) {
    broadcastCount(
      { id: previous.venue_id, name: previous.name, neighborhood_id: previous.neighborhood_id },
      night,
      venueCount(previous.venue_id, night),
    );
  }

  if (!wasGoing) {
    maybeEmitMilestone(venue, night, count);
    notifyFollowersOfRsvp(user, venue, night);
  }

  return {
    status: 201,
    body: {
      rsvp: {
        venue_id: venue.id, night_date: night, status: 'going',
        guests, guests_plus: input.guests_plus,
        party_size: 1 + guests,
        party_label: partyLabel(guests, input.guests_plus),
      },
      going: count,
      chat: { venue_id: venue.id, night_date: night, unlocked: true },
      // Non-null when this RSVP moved the user off another venue, so the client
      // can update that card (and drop its chat) without a refetch.
      switched_from: previous
        ? { venue_id: previous.venue_id, name: previous.name, going: venueCount(previous.venue_id, night) }
        : null,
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

  // Guests are zeroed on cancel so a stale party size can never be resurrected
  // by a later re-tap that does not send one.
  run(`UPDATE rsvps SET status = 'not_going', guests = 0, guests_plus = 0, updated_at = :at WHERE id = :id`,
    { at: now(), id: existing.id });

  const count = venueCount(venue.id, night);
  broadcastCount(venue, night, count);

  return { rsvp: { venue_id: venue.id, night_date: night, status: 'not_going' }, going: count };
}

/** GET /api/rsvps/mine — the Activity tab's "your nights". */
export async function mine(ctx) {
  const user = requireVerifiedUser(ctx);
  const rows = all(
    `SELECT r.night_date, r.status, r.created_at, r.guests, r.guests_plus,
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
      guests: row.guests,
      party_size: 1 + row.guests,
      party_label: partyLabel(row.guests, Boolean(row.guests_plus)),
      going: venueCount(row.id, row.night_date),
      rank: venueRank(row.id, row.night_date)?.rank ?? null,
      venue: serializeVenue(row),
    })),
  };
}

/** "+2" / "5+" / "" — what the button and the People Going badge show. */
export function partyLabel(guests, plus) {
  if (!guests) return '';
  return plus ? `${MAX_GUESTS}+` : `+${guests}`;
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
