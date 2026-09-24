/**
 * Performers — DJs and acts.
 *
 * The loop this exists to close: people vote for who they want to see, that
 * demand is visible to venues, and a venue books against it. A booking a bar
 * makes because 200 people asked for it is a better booking than one made on a
 * hunch, and it is the reason the votes are public.
 */
import { all, get, run } from './db.js';
import { now, minutesAgo, nightDateFor } from './lib/time.js';

export function serializePerformer(row, extra = {}) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    bio: row.bio,
    genres: row.genres ? row.genres.split(',').map((g) => g.trim()).filter(Boolean) : [],
    photo_url: row.photo_url,
    instagram: row.instagram,
    verified: row.verification_status === 'verified',
    verification_status: row.verification_status,
    status: row.status,
    ...extra,
  };
}

/**
 * Ranked by total votes, with a 7-day velocity so someone breaking out is not
 * buried under an act that has been accumulating votes for a year.
 */
export function rankPerformers({ cityId = null, viewerId = null, q = null, limit = 50 } = {}) {
  const weekAgo = minutesAgo(7 * 24 * 60);
  const rows = all(
    `SELECT p.*,
            COUNT(v.user_id) AS votes,
            COALESCE(SUM(CASE WHEN v.created_at >= :week THEN 1 ELSE 0 END), 0) AS votes_week
       FROM performers p
       LEFT JOIN performer_votes v ON v.performer_id = p.id
      WHERE p.status = 'active'
        AND (:cid IS NULL OR p.city_id = :cid)
        AND (:q IS NULL OR lower(p.name) LIKE :like OR lower(COALESCE(p.genres,'')) LIKE :like)
      GROUP BY p.id
      ORDER BY votes DESC, votes_week DESC, p.name ASC
      LIMIT :limit`,
    {
      cid: cityId, q: q ? q.toLowerCase() : null,
      like: q ? `%${q.toLowerCase()}%` : '%', week: weekAgo, limit,
    },
  );

  const mine = viewerId
    ? new Set(all(`SELECT performer_id FROM performer_votes WHERE user_id = :uid`, { uid: viewerId })
        .map((r) => r.performer_id))
    : new Set();

  const upcoming = upcomingByPerformer();

  return rows.map((row, i) => serializePerformer(row, {
    rank: i + 1,
    votes: row.votes,
    votes_week: row.votes_week,
    viewer_voted: mine.has(row.id),
    next_booking: upcoming.get(row.id) ?? null,
  }));
}

/** performerId -> their next confirmed night, so a vote can become a plan. */
function upcomingByPerformer() {
  const rows = all(
    `SELECT b.performer_id, b.night_date, v.id AS venue_id, v.name AS venue_name
       FROM performer_bookings b
       JOIN venues v ON v.id = b.venue_id AND v.status = 'active'
      WHERE b.status = 'confirmed' AND b.night_date >= :today
      ORDER BY b.night_date ASC`,
    { today: nightDateFor() },
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.performer_id)) {
      map.set(r.performer_id, { night_date: r.night_date, venue_id: r.venue_id, venue_name: r.venue_name });
    }
  }
  return map;
}

export function performerDetail(idOrSlug, viewerId = null) {
  const row = get(
    `SELECT * FROM performers WHERE (id = :id OR slug = :slug) AND status = 'active'`,
    { id: Number(idOrSlug) || 0, slug: String(idOrSlug) },
  );
  if (!row) return null;

  const votes = get(`SELECT COUNT(*) AS n FROM performer_votes WHERE performer_id = :id`, { id: row.id })?.n ?? 0;
  const voted = viewerId
    ? Boolean(get(`SELECT 1 AS ok FROM performer_votes WHERE performer_id = :id AND user_id = :uid`,
        { id: row.id, uid: viewerId }))
    : false;

  const upcoming = all(
    `SELECT b.night_date, b.status, v.id AS venue_id, v.name AS venue_name
       FROM performer_bookings b
       JOIN venues v ON v.id = b.venue_id AND v.status = 'active'
      WHERE b.performer_id = :id AND b.status = 'confirmed' AND b.night_date >= :today
      ORDER BY b.night_date ASC LIMIT 10`,
    { id: row.id, today: nightDateFor() },
  );

  return serializePerformer(row, { votes, viewer_voted: voted, upcoming });
}

/** Toggle a vote. Returns the new state and count. */
export function toggleVote(performerId, userId) {
  const existing = get(
    `SELECT 1 AS ok FROM performer_votes WHERE performer_id = :pid AND user_id = :uid`,
    { pid: performerId, uid: userId },
  );
  if (existing) {
    run(`DELETE FROM performer_votes WHERE performer_id = :pid AND user_id = :uid`,
      { pid: performerId, uid: userId });
  } else {
    run(`INSERT INTO performer_votes (performer_id, user_id, created_at) VALUES (:pid, :uid, :at)`,
      { pid: performerId, uid: userId, at: now() });
  }
  const votes = get(`SELECT COUNT(*) AS n FROM performer_votes WHERE performer_id = :pid`,
    { pid: performerId })?.n ?? 0;
  return { voted: !existing, votes };
}

export function serializeBooking(row) {
  return {
    id: row.id,
    performer_id: row.performer_id,
    performer_name: row.performer_name ?? null,
    venue_id: row.venue_id,
    venue_name: row.venue_name ?? null,
    night_date: row.night_date,
    status: row.status,
    message: row.message,
    created_at: row.created_at,
    responded_at: row.responded_at,
  };
}

/** A venue asks a performer for a night. Idempotent per (performer, venue, night). */
export function requestBooking(venueId, performerId, nightDate, userId, message) {
  const existing = get(
    `SELECT * FROM performer_bookings WHERE performer_id = :pid AND venue_id = :vid AND night_date = :night`,
    { pid: performerId, vid: venueId, night: nightDate },
  );
  if (existing && existing.status !== 'declined' && existing.status !== 'cancelled') {
    return { booking: bookingById(existing.id), created: false };
  }

  const at = now();
  if (existing) {
    // A previous decline does not bar asking again for a different night, and
    // re-asking for the same one resets the conversation.
    run(`UPDATE performer_bookings SET status = 'requested', message = :msg,
            requested_by = :uid, responded_at = NULL, created_at = :at WHERE id = :id`,
      { msg: message ?? null, uid: userId, at, id: existing.id });
    return { booking: bookingById(existing.id), created: true };
  }

  const res = run(
    `INSERT INTO performer_bookings (performer_id, venue_id, night_date, message, requested_by, created_at)
     VALUES (:pid, :vid, :night, :msg, :uid, :at)`,
    { pid: performerId, vid: venueId, night: nightDate, msg: message ?? null, uid: userId, at },
  );
  return { booking: bookingById(Number(res.lastInsertRowid)), created: true };
}

export function bookingById(id) {
  const row = get(
    `SELECT b.*, p.name AS performer_name, v.name AS venue_name
       FROM performer_bookings b
       JOIN performers p ON p.id = b.performer_id
       JOIN venues v ON v.id = b.venue_id
      WHERE b.id = :id`,
    { id },
  );
  return row ? serializeBooking(row) : null;
}

/** Only the person who claimed the profile can answer for it. */
export function respondToBooking(bookingId, userId, action) {
  const row = get(
    `SELECT b.*, p.claimed_by
       FROM performer_bookings b JOIN performers p ON p.id = b.performer_id
      WHERE b.id = :id`,
    { id: bookingId },
  );
  if (!row || row.claimed_by !== userId || row.status !== 'requested') return null;

  run(`UPDATE performer_bookings SET status = :s, responded_at = :at WHERE id = :id`,
    { s: action === 'confirm' ? 'confirmed' : 'declined', at: now(), id: bookingId });
  return bookingById(bookingId);
}

export function bookingsForVenue(venueId) {
  return all(
    `SELECT b.*, p.name AS performer_name, v.name AS venue_name
       FROM performer_bookings b
       JOIN performers p ON p.id = b.performer_id
       JOIN venues v ON v.id = b.venue_id
      WHERE b.venue_id = :vid AND b.status IN ('requested','confirmed')
      ORDER BY b.night_date ASC`,
    { vid: venueId },
  ).map(serializeBooking);
}

export function bookingsForPerformerOwner(userId) {
  return all(
    `SELECT b.*, p.name AS performer_name, v.name AS venue_name
       FROM performer_bookings b
       JOIN performers p ON p.id = b.performer_id AND p.claimed_by = :uid
       JOIN venues v ON v.id = b.venue_id
      WHERE b.status IN ('requested','confirmed')
      ORDER BY b.night_date ASC`,
    { uid: userId },
  ).map(serializeBooking);
}

/** venueId -> confirmed acts playing that night, for the feed and venue page. */
export function lineupByVenue(nightDate) {
  const rows = all(
    `SELECT b.venue_id, p.id, p.name, p.slug, p.genres, p.photo_url, p.verification_status
       FROM performer_bookings b
       JOIN performers p ON p.id = b.performer_id AND p.status = 'active'
      WHERE b.night_date = :night AND b.status = 'confirmed'
      ORDER BY p.name`,
    { night: nightDate },
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.venue_id)) map.set(r.venue_id, []);
    map.get(r.venue_id).push({
      id: r.id, name: r.name, slug: r.slug,
      genres: r.genres ? r.genres.split(',').map((g) => g.trim()) : [],
      photo_url: r.photo_url, verified: r.verification_status === 'verified',
    });
  }
  return map;
}
