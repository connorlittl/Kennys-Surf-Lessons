/**
 * Signature nights — a venue's recurring identity.
 *
 * "Fish races on Wednesdays" is not an event, it is what the bar *is* on a
 * Wednesday. Stored by weekday and projected onto whichever night is being
 * viewed, so a venue writes it once and it shows every week without anyone
 * remembering to re-post it.
 */
import { all, get, run } from './db.js';
import { now } from './lib/time.js';

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Weekday index (0 = Sunday) for a YYYY-MM-DD night. */
export function weekdayOf(nightDate) {
  const [y, m, d] = nightDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function serializeSeries(row) {
  return {
    id: row.id,
    venue_id: row.venue_id,
    venue_name: row.venue_name ?? null,
    title: row.title,
    tagline: row.tagline,
    description: row.description,
    weekday: row.weekday,
    weekday_name: WEEKDAYS[row.weekday],
    starts_at_local: row.starts_at_local,
    image_url: row.image_url,
    active: Boolean(row.active),
  };
}

/** venueId -> the signature night running on this date, if any. */
export function seriesByVenueForNight(nightDate) {
  const rows = all(
    `SELECT s.*, v.name AS venue_name
       FROM venue_series s
       JOIN venues v ON v.id = s.venue_id AND v.status = 'active'
      WHERE s.active = 1 AND s.weekday = :wd
      ORDER BY s.created_at`,
    { wd: weekdayOf(nightDate) },
  );
  const map = new Map();
  for (const row of rows) if (!map.has(row.venue_id)) map.set(row.venue_id, serializeSeries(row));
  return map;
}

/** Every signature night a venue runs, for its own page and dashboard. */
export function seriesForVenue(venueId, { activeOnly = true } = {}) {
  return all(
    `SELECT * FROM venue_series
      WHERE venue_id = :vid ${activeOnly ? 'AND active = 1' : ''}
      ORDER BY weekday, created_at`,
    { vid: venueId },
  ).map(serializeSeries);
}

export function createSeries(venueId, userId, input) {
  const result = run(
    `INSERT INTO venue_series (venue_id, title, tagline, description, weekday,
                               starts_at_local, image_url, created_by, created_at)
     VALUES (:vid, :title, :tagline, :desc, :wd, :starts, :img, :uid, :at)`,
    {
      vid: venueId, title: input.title, tagline: input.tagline ?? null,
      desc: input.description ?? null, wd: input.weekday,
      starts: input.starts_at_local ?? null, img: input.image_url ?? null,
      uid: userId, at: now(),
    },
  );
  return serializeSeries(get(`SELECT * FROM venue_series WHERE id = :id`, { id: Number(result.lastInsertRowid) }));
}

export function updateSeries(seriesId, venueId, patch) {
  const fields = Object.keys(patch).filter((k) => patch[k] !== undefined);
  if (!fields.length) return null;
  const setters = fields.map((f) => `${f} = :${f}`).join(', ');
  run(`UPDATE venue_series SET ${setters} WHERE id = :id AND venue_id = :vid`,
    { ...Object.fromEntries(fields.map((f) => [f, patch[f]])), id: seriesId, vid: venueId });
  const row = get(`SELECT * FROM venue_series WHERE id = :id AND venue_id = :vid`, { id: seriesId, vid: venueId });
  return row ? serializeSeries(row) : null;
}
