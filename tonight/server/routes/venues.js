import { all, get, run } from '../db.js';
import { rankVenues, venueCount, venueRank, distanceMiles } from '../ranking.js';
import { resolveNight } from './geo.js';
import { partyLabel } from './rsvps.js';
import { friendsGoingByVenue } from './social.js';
import { seriesByVenueForNight, seriesForVenue } from '../series.js';
import { lineupByVenue } from '../performers.js';
import { nightLabel, nightDateFor, now } from '../lib/time.js';
import { notFound } from '../lib/errors.js';
import {
  serializeVenue, serializePublicUser, serializePromotion,
  blockedIdsFor, canViewProfile,
} from '../serialize.js';

/**
 * GET /api/feed — the home screen.
 * "Where is everyone going tonight?" in one request.
 */
export async function feed(ctx) {
  const night = resolveNight(ctx.query.night);
  const neighborhood = resolveNeighborhood(ctx);
  const viewer = ctx.user;

  const venues = rankVenues({
    neighborhoodId: neighborhood?.id ?? null,
    nightDate: night,
    viewerId: viewer?.id ?? null,
  });

  const lat = Number(ctx.query.lat);
  const lng = Number(ctx.query.lng);
  const withDistance = Number.isFinite(lat) && Number.isFinite(lng)
    ? venues.map((v) => ({ ...v, distance_miles: distanceMiles(lat, lng, v.latitude, v.longitude) }))
    : venues;

  // "3 friends going", tonight's signature night, and who's playing all belong
  // on the card — they are the reasons to pick one bar over another, and a
  // second round trip per venue would make the feed feel dead.
  const friends = friendsGoingByVenue(viewer?.id, night);
  const series = seriesByVenueForNight(night);
  const lineups = lineupByVenue(night);
  const withFriends = withDistance.map((v) => ({
    ...v,
    friends_going: friends.get(v.id)?.length ?? 0,
    friends: friends.get(v.id)?.slice(0, 3) ?? [],
    signature_night: series.get(v.id) ?? null,
    lineup: lineups.get(v.id) ?? [],
  }));

  return {
    night_date: night,
    label: nightLabel(night),
    neighborhood: neighborhood
      ? { id: neighborhood.id, name: neighborhood.name, slug: neighborhood.slug }
      : null,
    total_going: withFriends.reduce((sum, v) => sum + v.going, 0),
    venues: withFriends,
  };
}

/** The neighborhood leaderboard — same data, shaped for the venue dashboard. */
export async function leaderboard(ctx) {
  const night = resolveNight(ctx.query.night);
  const neighborhood = resolveNeighborhood(ctx);
  const board = rankVenues({ neighborhoodId: neighborhood?.id ?? null, nightDate: night, limit: 25 });
  return {
    night_date: night,
    neighborhood: neighborhood ? { id: neighborhood.id, name: neighborhood.name } : null,
    leaderboard: board.map((v) => ({
      rank: v.rank, venue_id: v.id, name: v.name, going: v.going,
      last_hour: v.last_hour, hot: v.hot, verified: v.verified,
    })),
  };
}

export async function venueDetail(ctx) {
  const night = resolveNight(ctx.query.night);
  const venue = loadVenue(ctx.params.id);
  const viewer = ctx.user;

  const going = venueCount(venue.id, night);
  const rank = venueRank(venue.id, night);
  const myRsvp = viewer
    ? get(`SELECT status FROM rsvps WHERE user_id = :uid AND venue_id = :vid AND night_date = :night`,
        { uid: viewer.id, vid: venue.id, night })
    : null;

  const promos = all(
    `SELECT p.*, v.name AS venue_name FROM promotions p JOIN venues v ON v.id = p.venue_id
      WHERE p.venue_id = :vid AND p.active = 1 AND p.ends_at >= :now
      ORDER BY p.starts_at`,
    { vid: venue.id, now: now() },
  ).map(serializePromotion);

  // Promotion views drive the venue dashboard's engagement number.
  if (viewer && promos.length) {
    run(`INSERT INTO promotion_views (promotion_id, user_id, created_at) VALUES (:pid, :uid, :at)`,
      { pid: promos[0].id, uid: viewer.id, at: now() });
  }

  const events = all(
    `SELECT id, title, description, night_date, starts_at FROM venue_events
      WHERE venue_id = :vid AND night_date >= :today ORDER BY night_date LIMIT 5`,
    { vid: venue.id, today: nightDateFor() },
  );

  const signatureNight = seriesByVenueForNight(night).get(venue.id) ?? null;

  return {
    venue: serializeVenue(venue, {
      going,
      rank: rank?.rank ?? null,
      last_hour: rank?.last_hour ?? 0,
      viewer_going: myRsvp?.status === 'going',
      night_date: night,
      label: nightLabel(night),
      promotions: promos,
      events,
      signature_night: signatureNight,
      series: seriesForVenue(venue.id),
      lineup: lineupByVenue(night).get(venue.id) ?? [],
    }),
  };
}

/**
 * People Going — the most privacy-sensitive list in the product.
 * A user appears only if they opted in, are not blocked either way, and their
 * profile visibility admits the viewer.
 */
export async function peopleGoing(ctx) {
  const night = resolveNight(ctx.query.night);
  const venue = loadVenue(ctx.params.id);
  const viewer = ctx.user;

  const total = venueCount(venue.id, night);

  const rows = all(
    `SELECT u.id, u.first_name, u.date_of_birth, u.profile_photo_url, u.gender, u.bio,
            r.guests, r.guests_plus
       FROM rsvps r
       JOIN users u ON u.id = r.user_id
       JOIN privacy_settings p ON p.user_id = u.id
      WHERE r.venue_id = :vid AND r.night_date = :night AND r.status = 'going'
        AND u.status = 'active'
        AND p.show_in_people_going = 1
        AND p.profile_visibility <> 'nobody'
      ORDER BY r.created_at DESC
      LIMIT 100`,
    { vid: venue.id, night },
  );

  const blocked = blockedIdsFor(viewer?.id);
  const people = rows
    .filter((r) => !blocked.has(r.id))
    .filter((r) => (viewer && r.id === viewer.id) || canViewProfile(r.id, viewer))
    .map((r) => ({
      ...serializePublicUser(r, viewer),
      // The guests themselves have no account, so they appear as a badge on
      // the person who is bringing them rather than as faces of their own.
      guests: r.guests,
      party_size: 1 + r.guests,
      party_label: partyLabel(r.guests, Boolean(r.guests_plus)),
    }));

  return {
    venue_id: venue.id,
    night_date: night,
    total_going: total,
    // total_going is headcount; the list holds account-holders only. The gap is
    // opt-outs plus un-named guests — the count is always honest, the list is
    // always consenting.
    visible: people.length,
    visible_headcount: people.reduce((sum, p) => sum + p.party_size, 0),
    people,
  };
}

/** Discover: search + filters. */
export async function searchVenues(ctx) {
  const night = resolveNight(ctx.query.night);
  const neighborhood = resolveNeighborhood(ctx, { optional: true });
  const q = (ctx.query.q || '').trim().toLowerCase();

  let venues = rankVenues({
    neighborhoodId: neighborhood?.id ?? null,
    nightDate: night,
    viewerId: ctx.user?.id ?? null,
    limit: 200,
  });

  if (q) {
    venues = venues.filter((v) =>
      v.name.toLowerCase().includes(q) ||
      (v.category || '').toLowerCase().includes(q) ||
      (v.music || '').toLowerCase().includes(q) ||
      (v.neighborhood || '').toLowerCase().includes(q));
  }
  if (ctx.query.music) venues = venues.filter((v) => (v.music || '').toLowerCase().includes(ctx.query.music.toLowerCase()));
  if (ctx.query.category) venues = venues.filter((v) => (v.category || '').toLowerCase() === ctx.query.category.toLowerCase());
  if (ctx.query.has_promo === 'true') venues = venues.filter((v) => v.promotion);
  if (ctx.query.min_going) venues = venues.filter((v) => v.going >= Number(ctx.query.min_going));
  if (ctx.query.age) venues = venues.filter((v) => v.age_restriction <= Number(ctx.query.age));

  const lat = Number(ctx.query.lat);
  const lng = Number(ctx.query.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    venues = venues.map((v) => ({ ...v, distance_miles: distanceMiles(lat, lng, v.latitude, v.longitude) }));
    const max = Number(ctx.query.max_distance);
    if (Number.isFinite(max)) venues = venues.filter((v) => (v.distance_miles ?? 1e9) <= max);
    if (ctx.query.sort === 'distance') venues.sort((a, b) => (a.distance_miles ?? 1e9) - (b.distance_miles ?? 1e9));
  }
  if (ctx.query.sort === 'name') venues.sort((a, b) => a.name.localeCompare(b.name));

  return { night_date: night, count: venues.length, venues: venues.slice(0, 60) };
}

export function loadVenue(idOrSlug) {
  const venue = get(
    `SELECT v.*, n.name AS neighborhood_name, c.name AS city_name
       FROM venues v
       JOIN neighborhoods n ON n.id = v.neighborhood_id
       JOIN cities c ON c.id = n.city_id
      WHERE (v.id = :id OR v.slug = :slug)`,
    { id: Number(idOrSlug) || 0, slug: String(idOrSlug) },
  );
  if (!venue) throw notFound('That venue does not exist.');
  return venue;
}

export function resolveNeighborhood(ctx, { optional = false } = {}) {
  const key = ctx.query.neighborhood;
  if (key) {
    const row = get(`SELECT * FROM neighborhoods WHERE slug = :k OR id = :id`,
      { k: String(key), id: Number(key) || 0 });
    if (!row && !optional) throw notFound('Unknown neighborhood.');
    return row || null;
  }
  if (ctx.user?.home_neighborhood_id) {
    return get(`SELECT * FROM neighborhoods WHERE id = :id`, { id: ctx.user.home_neighborhood_id });
  }
  return null;
}

