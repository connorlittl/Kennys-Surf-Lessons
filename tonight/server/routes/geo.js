import { all, get } from '../db.js';
import { distanceMiles, neighborhoodTotals } from '../ranking.js';
import { nightDateFor, nightStrip, nightLabel, isValidNightDate } from '../lib/time.js';
import { badRequest } from '../lib/errors.js';

export async function listCities() {
  return {
    cities: all(
      `SELECT c.id, c.name, c.slug, c.timezone, c.latitude, c.longitude,
              r.name AS region, co.code AS country,
              (SELECT COUNT(*) FROM neighborhoods n WHERE n.city_id = c.id AND n.active = 1) AS neighborhood_count
         FROM cities c
         JOIN regions r ON r.id = c.region_id
         JOIN countries co ON co.id = r.country_id
        WHERE c.active = 1
        ORDER BY c.name`,
    ),
  };
}

/**
 * Neighborhoods for the location step. With lat/lng the list comes back
 * nearest-first — that is the only thing GPS is ever used for
 * (docs/07-moderation.md#the-location-guarantee).
 */
export async function listNeighborhoods(ctx) {
  const citySlug = ctx.query.city;
  const city = citySlug ? get(`SELECT * FROM cities WHERE slug = :slug`, { slug: citySlug }) : null;
  const night = resolveNight(ctx.query.night);

  let rows = neighborhoodTotals(night, city?.id ?? null);

  const lat = Number(ctx.query.lat);
  const lng = Number(ctx.query.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    rows = rows
      .map((n) => ({ ...n, distance_miles: distanceMiles(lat, lng, n.latitude, n.longitude) }))
      .sort((a, b) => (a.distance_miles ?? 1e9) - (b.distance_miles ?? 1e9));
  }

  return { night_date: night, neighborhoods: rows };
}

/** The night strip at the top of the home screen. */
export async function nights(ctx) {
  const tz = ctx.query.timezone || 'America/Los_Angeles';
  const strip = nightStrip(7, new Date(), tz);
  return {
    nights: strip.map((n) => ({ ...n, label: nightLabel(n.night_date, strip[0].night_date) })),
    tonight: strip[0].night_date,
  };
}

export function resolveNight(value) {
  if (value === undefined || value === '') return nightDateFor();
  if (!isValidNightDate(value)) throw badRequest('Invalid night.', { night: 'Use YYYY-MM-DD.' });
  return value;
}
