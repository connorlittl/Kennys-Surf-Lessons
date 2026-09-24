// The business side: claims, dashboard, promotions, venue profile editing.
import { all, get, run, transaction } from '../db.js';
import { validate, EMAIL_RE } from '../lib/validate.js';
import { now, nightDateFor, minutesAgo, nightLabel } from '../lib/time.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireVerifiedUser, requireVenueAdmin, requireUser } from '../auth.js';
import { venueCount, venueTotals, venueRank, rankVenues } from '../ranking.js';
import { publish, T } from '../realtime.js';
import { notifyPromotion } from '../notifications.js';
import { serializeVenue, serializePromotion } from '../serialize.js';
import { feedbackSummary } from '../feedback.js';
import { seriesForVenue } from '../series.js';
import { bookingsForVenue } from '../performers.js';
import { loadVenue } from './venues.js';

const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com']);
const AUDIENCES = ['venue_page', 'home_feed', 'rsvp_users', 'nearby_users', 'venue_chat'];

/** POST /api/venue-claims — "Own a bar? Claim your venue." */
export async function submitClaim(ctx) {
  const user = requireVerifiedUser(ctx);
  const input = validate(ctx.body, {
    venue_id: { type: 'int', min: 1 },
    business_name: { type: 'string', required: true, min: 2, max: 120 },
    address: { type: 'string', required: true, min: 5, max: 200 },
    business_phone: { type: 'string', required: true, min: 10, max: 20 },
    business_email: { type: 'string', required: true, max: 200 },
    website: { type: 'string', max: 300 },
    license_number: { type: 'string', required: true, min: 3, max: 60 },
    contact_name: { type: 'string', required: true, min: 2, max: 100 },
    contact_role: { type: 'string', max: 60 },
    proof_url: { type: 'string', max: 500 },
  });

  if (!EMAIL_RE.test(input.business_email)) {
    throw badRequest('Check the business email.', { business_email: 'Invalid email.' });
  }

  // If the address already matches a venue, attach to it rather than creating
  // a duplicate listing (docs/06-venue-verification.md#submission).
  let venue = input.venue_id
    ? get(`SELECT * FROM venues WHERE id = :id`, { id: input.venue_id })
    : get(`SELECT * FROM venues WHERE lower(address) = lower(:a)`, { a: input.address });
  if (input.venue_id && !venue) throw notFound('That venue does not exist.');

  if (venue) {
    if (venue.verification_status === 'verified') throw conflict('That venue is already verified. Contact support to transfer ownership.');
    const pending = get(`SELECT 1 AS ok FROM venue_claims WHERE venue_id = :vid AND status = 'pending'`, { vid: venue.id });
    if (pending) throw conflict('There is already a pending claim on that venue.');
  }

  const domain = input.business_email.split('@')[1]?.toLowerCase();
  const flagged = FREE_MAIL.has(domain) ? 'Free-mail business address — verify by phone callback.' : null;
  const at = now();

  const claimId = transaction(() => {
    const result = run(
      `INSERT INTO venue_claims (venue_id, submitted_by, business_name, address, business_phone,
                                 business_email, website, license_number, contact_name, contact_role,
                                 proof_url, admin_notes, created_at)
       VALUES (:vid, :uid, :name, :addr, :phone, :email, :web, :lic, :contact, :role, :proof, :notes, :at)`,
      {
        vid: venue?.id ?? null, uid: user.id, name: input.business_name, addr: input.address,
        phone: input.business_phone, email: input.business_email, web: input.website ?? null,
        lic: input.license_number, contact: input.contact_name, role: input.contact_role ?? null,
        proof: input.proof_url ?? null, notes: flagged, at,
      },
    );
    if (venue) {
      run(`UPDATE venues SET verification_status = 'pending' WHERE id = :id`, { id: venue.id });
    }
    return Number(result.lastInsertRowid);
  });

  return {
    status: 201,
    body: {
      claim: { id: claimId, status: 'pending', venue_id: venue?.id ?? null },
      message: 'Submitted. Verification usually takes 2 business days.',
    },
  };
}

export async function myClaims(ctx) {
  const user = requireUser(ctx);
  const rows = all(
    `SELECT c.*, v.name AS venue_name FROM venue_claims c
       LEFT JOIN venues v ON v.id = c.venue_id
      WHERE c.submitted_by = :uid ORDER BY c.created_at DESC`,
    { uid: user.id },
  );
  return {
    claims: rows.map((c) => ({
      id: c.id, venue_id: c.venue_id, venue_name: c.venue_name, business_name: c.business_name,
      status: c.status, admin_notes: c.status === 'info_requested' ? c.admin_notes : null,
      created_at: c.created_at, reviewed_at: c.reviewed_at,
    })),
  };
}

/** The venues this user manages — drives the dashboard picker. */
export async function myVenues(ctx) {
  const user = requireUser(ctx);
  const rows = all(
    `SELECT v.*, n.name AS neighborhood_name, c.name AS city_name
       FROM venue_admins va
       JOIN venues v ON v.id = va.venue_id
       JOIN neighborhoods n ON n.id = v.neighborhood_id
       JOIN cities c ON c.id = n.city_id
      WHERE va.user_id = :uid ORDER BY v.name`,
    { uid: user.id },
  );
  return { venues: rows.map((v) => serializeVenue(v)) };
}

/** GET /api/venue/:id/dashboard — tonight's numbers for the bar. */
export async function dashboard(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  requireVenueAdmin(ctx, venueId);
  const venue = loadVenue(venueId);
  const night = ctx.query.night || nightDateFor();

  const totals = venueTotals(venue.id, night);
  const going = totals.going;
  const rank = venueRank(venue.id, night);
  const hourAgo = minutesAgo(60);

  // People added in the last hour, not rows — a party of four arriving is four.
  const newRsvps = get(
    `SELECT COALESCE(SUM(1 + guests), 0) AS n FROM rsvps
      WHERE venue_id = :vid AND night_date = :night AND status = 'going' AND created_at >= :since`,
    { vid: venue.id, night, since: hourAgo },
  )?.n ?? 0;

  const cancels = get(
    `SELECT COUNT(*) AS n FROM rsvps
      WHERE venue_id = :vid AND night_date = :night AND status = 'not_going' AND updated_at >= :since`,
    { vid: venue.id, night, since: hourAgo },
  )?.n ?? 0;

  // Same weekday, seven days back — the only fair comparison in nightlife,
  // where a Tuesday and a Saturday have nothing to say to each other.
  const lastWeekNight = new Date(Date.parse(night) - 7 * 86_400_000).toISOString().slice(0, 10);
  const lastWeek = venueCount(venue.id, lastWeekNight);

  const chatJoins = get(
    `SELECT COUNT(DISTINCT m.user_id) AS n FROM chat_messages m
       JOIN chats ch ON ch.id = m.chat_id
      WHERE ch.venue_id = :vid AND ch.night_date = :night`,
    { vid: venue.id, night },
  )?.n ?? 0;

  const promoViews = get(
    `SELECT COUNT(*) AS n FROM promotion_views pv
       JOIN promotions p ON p.id = pv.promotion_id
      WHERE p.venue_id = :vid AND pv.created_at >= :since`,
    { vid: venue.id, since: minutesAgo(24 * 60) },
  )?.n ?? 0;

  const board = rankVenues({ neighborhoodId: venue.neighborhood_id, nightDate: night, limit: 10 });
  const priorHour = Math.max(going - newRsvps, 0);

  return {
    venue: serializeVenue(venue),
    night_date: night,
    label: nightLabel(night),
    tonight: {
      going,
      parties: totals.parties,
      guests: totals.guests,
      avg_party_size: totals.avg_party_size,
      rank: rank?.rank ?? null,
      of: rank?.of ?? 0,
      growth_last_hour: newRsvps,
      // Percentage growth against the count an hour ago; 0 → new arrivals only.
      growth_percent: priorHour > 0 ? Math.round((newRsvps / priorHour) * 100) : (newRsvps > 0 ? 100 : 0),
      cancellations_last_hour: cancels,
      last_week: lastWeek,
      // null rather than a fake number when there is no comparable night yet.
      growth_vs_last_week: lastWeek > 0 ? Math.round(((going - lastWeek) / lastWeek) * 100) : null,
      chat_participants: chatJoins,
      promotion_views_24h: promoViews,
    },
    leaderboard: board.map((v) => ({
      rank: v.rank, venue_id: v.id, name: v.name, going: v.going, parties: v.parties,
      is_you: v.id === venue.id,
    })),
    promotions: all(
      `SELECT p.*, v.name AS venue_name FROM promotions p JOIN venues v ON v.id = p.venue_id
        WHERE p.venue_id = :vid ORDER BY p.created_at DESC LIMIT 10`,
      { vid: venue.id },
    ).map(serializePromotion),
    // The three things a manager acts on, on one screen: what the crowd said,
    // what the venue is known for, and who is booked.
    feedback: feedbackSummary(venue.id, { days: 30 }),
    signature_nights: seriesForVenue(venue.id, { activeOnly: false }),
    bookings: bookingsForVenue(venue.id),
  };
}

export async function createPromotion(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  const user = requireVenueAdmin(ctx, venueId);
  const venue = loadVenue(venueId);

  // Notification rights are what the badge buys — unverified venues get none.
  if (venue.verification_status !== 'verified') {
    throw forbidden('Promotions require a verified venue.');
  }

  const input = validate(ctx.body, {
    title: { type: 'string', required: true, min: 3, max: 80 },
    description: { type: 'string', max: 500 },
    night_date: { type: 'date' },
    starts_at: { type: 'string', required: true, max: 40 },
    ends_at: { type: 'string', required: true, max: 40 },
    image_url: { type: 'string', max: 500 },
    audience: { type: 'array', values: AUDIENCES, max: 5, default: ['venue_page', 'home_feed'] },
  });

  const start = new Date(input.starts_at);
  const end = new Date(input.ends_at);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw badRequest('Check the times.', { starts_at: 'Use an ISO timestamp.' });
  }
  if (end <= start) throw badRequest('The promotion must end after it starts.', { ends_at: 'Must be after the start.' });

  const audience = input.audience.length ? input.audience : ['venue_page'];
  const night = input.night_date || nightDateFor();
  const at = now();

  const result = run(
    `INSERT INTO promotions (venue_id, title, description, night_date, starts_at, ends_at,
                             image_url, audience_json, created_by, created_at)
     VALUES (:vid, :title, :desc, :night, :starts, :ends, :img, :aud, :uid, :at)`,
    {
      vid: venue.id, title: input.title, desc: input.description ?? null, night,
      starts: start.toISOString(), ends: end.toISOString(), img: input.image_url ?? null,
      aud: JSON.stringify(audience), uid: user.id, at,
    },
  );

  const promo = get(
    `SELECT p.*, v.name AS venue_name FROM promotions p JOIN venues v ON v.id = p.venue_id WHERE p.id = :id`,
    { id: Number(result.lastInsertRowid) },
  );
  const payload = serializePromotion(promo);

  const notified = notifyPromotion(venue, promo, audience, night);
  if (audience.includes('home_feed')) {
    publish(T.neighborhood(venue.neighborhood_id, night), 'promotion', payload);
  }
  publish(T.venue(venue.id, night), 'promotion', payload);
  if (audience.includes('venue_chat')) {
    publish(T.chat(venue.id, night), 'promotion', payload);
  }

  return { status: 201, body: { promotion: payload, notified } };
}

export async function updatePromotion(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  requireVenueAdmin(ctx, venueId);
  const promoId = Number(ctx.params.promotionId) || 0;

  const promo = get(`SELECT * FROM promotions WHERE id = :id AND venue_id = :vid`, { id: promoId, vid: venueId });
  if (!promo) throw notFound('No such promotion.');

  const input = validate(ctx.body, {
    title: { type: 'string', min: 3, max: 80 },
    description: { type: 'string', max: 500 },
    active: { type: 'bool' },
    ends_at: { type: 'string', max: 40 },
  });

  const fields = Object.keys(input).filter((k) => input[k] !== undefined);
  if (!fields.length) throw badRequest('Nothing to update.');
  const setters = fields.map((f) => `${f} = :${f}`).join(', ');
  run(`UPDATE promotions SET ${setters} WHERE id = :id`,
    { ...Object.fromEntries(fields.map((f) => [f, input[f]])), id: promoId });

  const updated = get(
    `SELECT p.*, v.name AS venue_name FROM promotions p JOIN venues v ON v.id = p.venue_id WHERE p.id = :id`,
    { id: promoId },
  );
  return { promotion: serializePromotion(updated) };
}

export async function updateVenue(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  requireVenueAdmin(ctx, venueId);

  const input = validate(ctx.body, {
    description: { type: 'string', max: 1000 },
    photo_url: { type: 'string', max: 500 },
    category: { type: 'string', max: 40 },
    music: { type: 'string', max: 60 },
    website: { type: 'string', max: 300 },
    instagram: { type: 'string', max: 60 },
    phone: { type: 'string', max: 20 },
    age_restriction: { type: 'int', min: 0, max: 30 },
    hours_json: { type: 'string', max: 2000 },
  });

  const fields = Object.keys(input).filter((k) => input[k] !== undefined);
  if (!fields.length) throw badRequest('Nothing to update.');
  const setters = fields.map((f) => `${f} = :${f}`).join(', ');
  run(`UPDATE venues SET ${setters} WHERE id = :id`,
    { ...Object.fromEntries(fields.map((f) => [f, input[f]])), id: venueId });

  return { venue: serializeVenue(loadVenue(venueId)) };
}
