// The ranking service — this is the home screen.
//
// One indexed aggregate answers "where is everyone going tonight": the total
// HEADCOUNT per venue for the night, plus the 60-minute velocity that drives
// the HOT badge. Promoted placement exists behind a flag and is OFF for MVP so
// the order stays trustworthy (docs/00-product-requirements.md §9).
//
// An RSVP row is a party, not a person: headcount is SUM(1 + guests). `parties`
// is kept alongside it because the venue dashboard needs both — 180 groups
// totalling 327 people is a different night from 327 solo arrivals.
import { all, get } from './db.js';
import { minutesAgo } from './lib/time.js';
import { serializeVenue, serializePromotion } from './serialize.js';

export const HOT_VELOCITY_THRESHOLD = 20;   // people added in the last 60 minutes
const VELOCITY_WINDOW_MIN = 60;

/** SQL fragment: headcount of the joined rsvps rows, 0 when none matched. */
const HEADCOUNT = `COALESCE(SUM(CASE WHEN r.id IS NULL THEN 0 ELSE 1 + r.guests END), 0)`;

export function rankVenues({ neighborhoodId, nightDate, viewerId = null, limit = 50, venueIds = null }) {
  const hourAgo = minutesAgo(VELOCITY_WINDOW_MIN);

  const rows = all(
    `SELECT v.*, n.name AS neighborhood_name, c.name AS city_name,
            ${HEADCOUNT} AS going,
            COUNT(r.id) AS parties,
            COALESCE(SUM(CASE WHEN r.created_at >= :hour_ago THEN 1 + r.guests ELSE 0 END), 0) AS last_hour
       FROM venues v
       JOIN neighborhoods n ON n.id = v.neighborhood_id
       JOIN cities c        ON c.id = n.city_id
       LEFT JOIN rsvps r
              ON r.venue_id = v.id AND r.night_date = :night AND r.status = 'going'
      WHERE v.status = 'active'
        AND (:nid IS NULL OR v.neighborhood_id = :nid)
      GROUP BY v.id
      ORDER BY going DESC, last_hour DESC, v.name ASC
      LIMIT :limit`,
    { nid: neighborhoodId ?? null, night: nightDate, hour_ago: hourAgo, limit },
  );

  const filtered = venueIds ? rows.filter((r) => venueIds.has(r.id)) : rows;

  const mine = viewerId
    ? new Set(all(
        `SELECT venue_id FROM rsvps WHERE user_id = :uid AND night_date = :night AND status = 'going'`,
        { uid: viewerId, night: nightDate },
      ).map((r) => r.venue_id))
    : new Set();

  // HOT goes to the single fastest-growing venue that cleared the threshold —
  // if everything is hot, nothing is.
  let hottestId = null;
  let hottestVelocity = HOT_VELOCITY_THRESHOLD - 1;
  for (const row of filtered) {
    if ((row.last_hour || 0) > hottestVelocity) {
      hottestVelocity = row.last_hour;
      hottestId = row.id;
    }
  }

  const promos = livePromotionsByVenue(nightDate, 'home_feed');

  return filtered.map((row, index) => serializeVenue(row, {
    rank: index + 1,
    going: row.going || 0,
    parties: row.parties || 0,
    last_hour: row.last_hour || 0,
    hot: row.id === hottestId,
    trending_label: row.id === hottestId ? `+${row.last_hour} people in the last hour` : null,
    viewer_going: mine.has(row.id),
    promotion: promos.get(row.id) || null,
  }));
}

/** Live promotion per venue for a given audience channel. */
export function livePromotionsByVenue(nightDate, audience) {
  const nowIso = new Date().toISOString();
  const rows = all(
    `SELECT p.*, v.name AS venue_name
       FROM promotions p JOIN venues v ON v.id = p.venue_id
      WHERE p.active = 1
        AND v.status = 'active'
        AND p.starts_at <= :now AND p.ends_at >= :now
        AND (p.night_date IS NULL OR p.night_date = :night)
      ORDER BY p.created_at DESC`,
    { now: nowIso, night: nightDate },
  );
  const map = new Map();
  for (const row of rows) {
    const audiences = safeAudience(row.audience_json);
    if (audience && !audiences.includes(audience)) continue;
    if (!map.has(row.venue_id)) map.set(row.venue_id, serializePromotion(row));
  }
  return map;
}

/** Headcount for one venue on one night — the number the whole product shows. */
export function venueCount(venueId, nightDate) {
  const row = get(
    `SELECT COALESCE(SUM(1 + guests), 0) AS going FROM rsvps
      WHERE venue_id = :vid AND night_date = :night AND status = 'going'`,
    { vid: venueId, night: nightDate },
  );
  return row?.going ?? 0;
}

/** Headcount and party count together, for the venue dashboard. */
export function venueTotals(venueId, nightDate) {
  const row = get(
    `SELECT COALESCE(SUM(1 + guests), 0) AS going,
            COUNT(*) AS parties,
            COALESCE(SUM(guests), 0) AS guests
       FROM rsvps
      WHERE venue_id = :vid AND night_date = :night AND status = 'going'`,
    { vid: venueId, night: nightDate },
  );
  return {
    going: row?.going ?? 0,
    parties: row?.parties ?? 0,
    guests: row?.guests ?? 0,
    avg_party_size: row?.parties ? Math.round((row.going / row.parties) * 10) / 10 : 0,
  };
}

/** A venue's position in its own neighborhood, for the dashboard and badges. */
export function venueRank(venueId, nightDate) {
  const venue = get(`SELECT neighborhood_id FROM venues WHERE id = :vid`, { vid: venueId });
  if (!venue) return null;
  const board = rankVenues({ neighborhoodId: venue.neighborhood_id, nightDate });
  const entry = board.find((v) => v.id === venueId);
  return entry
    ? { rank: entry.rank, of: board.length, going: entry.going, parties: entry.parties, last_hour: entry.last_hour }
    : null;
}

/** Neighborhood totals for the Discover screen. */
export function neighborhoodTotals(nightDate, cityId = null) {
  return all(
    `SELECT n.id, n.name, n.slug, n.latitude, n.longitude,
            ${HEADCOUNT} AS going,
            COUNT(DISTINCT v.id) AS venue_count
       FROM neighborhoods n
       LEFT JOIN venues v ON v.neighborhood_id = n.id AND v.status = 'active'
       LEFT JOIN rsvps r ON r.venue_id = v.id AND r.night_date = :night AND r.status = 'going'
      WHERE n.active = 1 AND (:cid IS NULL OR n.city_id = :cid)
      GROUP BY n.id
      ORDER BY going DESC, n.name ASC`,
    { night: nightDate, cid: cityId ?? null },
  ).map((r) => ({ ...r, going: r.going || 0 }));
}

/** Great-circle distance in miles — used for the "0.3 mi" line on each card. */
export function distanceMiles(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => typeof v !== 'number' || Number.isNaN(v))) return null;
  const R = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.asin(Math.sqrt(a)) * 10) / 10;
}

function safeAudience(json) {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : ['venue_page'];
  } catch { return ['venue_page']; }
}
