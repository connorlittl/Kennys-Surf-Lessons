import { validate } from '../lib/validate.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireVenueAdmin } from '../auth.js';
import { get } from '../db.js';
import { seriesForVenue, createSeries, updateSeries } from '../series.js';

/** GET /api/venues/:id/series — a venue's signature nights, public. */
export async function listPublic(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  if (!get(`SELECT 1 AS ok FROM venues WHERE id = :id`, { id: venueId })) throw notFound('No such venue.');
  return { series: seriesForVenue(venueId) };
}

/** GET /api/venue/:id/series — including paused ones, for the owner. */
export async function listForOwner(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  requireVenueAdmin(ctx, venueId);
  return { series: seriesForVenue(venueId, { activeOnly: false }) };
}

export async function create(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  const user = requireVenueAdmin(ctx, venueId);

  const input = validate(ctx.body, {
    title: { type: 'string', required: true, min: 2, max: 60 },
    tagline: { type: 'string', max: 120 },
    description: { type: 'string', max: 600 },
    weekday: { type: 'int', required: true, min: 0, max: 6 },
    starts_at_local: { type: 'string', max: 5, pattern: /^\d{2}:\d{2}$/, message: 'Use HH:MM.' },
    image_url: { type: 'string', max: 500 },
  });

  return { status: 201, body: { series: createSeries(venueId, user.id, input) } };
}

export async function update(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  requireVenueAdmin(ctx, venueId);

  const input = validate(ctx.body, {
    title: { type: 'string', min: 2, max: 60 },
    tagline: { type: 'string', max: 120 },
    description: { type: 'string', max: 600 },
    weekday: { type: 'int', min: 0, max: 6 },
    starts_at_local: { type: 'string', max: 5, pattern: /^\d{2}:\d{2}$/, message: 'Use HH:MM.' },
    image_url: { type: 'string', max: 500 },
    active: { type: 'bool' },
  });

  const updated = updateSeries(Number(ctx.params.seriesId) || 0, venueId, input);
  if (!updated) throw notFound('No such signature night.');
  return { series: updated };
}
