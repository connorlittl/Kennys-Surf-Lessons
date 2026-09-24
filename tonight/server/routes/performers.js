import { validate } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { requireUser, requireVerifiedUser, requireVenueAdmin } from '../auth.js';
import { nightDateFor, isValidNightDate } from '../lib/time.js';
import { get } from '../db.js';
import {
  rankPerformers, performerDetail, toggleVote, requestBooking,
  respondToBooking, bookingsForVenue, bookingsForPerformerOwner,
} from '../performers.js';
import { emit } from '../notifications.js';

/** GET /api/performers — the demand board, ranked by votes. */
export async function list(ctx) {
  const q = (ctx.query.q || '').trim() || null;
  return {
    performers: rankPerformers({ viewerId: ctx.user?.id ?? null, q, limit: 60 }),
  };
}

export async function detail(ctx) {
  const performer = performerDetail(ctx.params.id, ctx.user?.id ?? null);
  if (!performer) throw notFound('No such performer.');
  return { performer };
}

/** POST /api/performers/:id/vote — "I want to see them." Toggles. */
export async function vote(ctx) {
  const user = requireVerifiedUser(ctx);
  const id = Number(ctx.params.id) || 0;
  const row = get(`SELECT id, name FROM performers WHERE id = :id AND status = 'active'`, { id });
  if (!row) throw notFound('No such performer.');

  const result = toggleVote(id, user.id);
  return { performer_id: id, ...result };
}

/** POST /api/venue/:id/bookings — a venue asks a performer for a night. */
export async function requestForVenue(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  const user = requireVenueAdmin(ctx, venueId);

  const venue = get(`SELECT id, name, verification_status FROM venues WHERE id = :id`, { id: venueId });
  if (!venue) throw notFound('No such venue.');
  // Booking reaches a real person, so it needs the same bar as promotions.
  if (venue.verification_status !== 'verified') {
    throw forbidden('Booking requires a verified venue.');
  }

  const input = validate(ctx.body, {
    performer_id: { type: 'int', required: true, min: 1 },
    night_date: { type: 'date', required: true },
    message: { type: 'string', max: 500 },
  });
  if (input.night_date < nightDateFor()) {
    throw badRequest('That night has passed.', { night_date: 'Pick a future night.' });
  }

  const performer = get(
    `SELECT id, name, claimed_by FROM performers WHERE id = :id AND status = 'active'`,
    { id: input.performer_id },
  );
  if (!performer) throw notFound('No such performer.');

  const { booking, created } = requestBooking(
    venueId, performer.id, input.night_date, user.id, input.message,
  );

  if (created && performer.claimed_by) {
    emit({
      type: 'booking_request',
      userIds: [performer.claimed_by],
      title: `🎧 ${venue.name} wants to book you`,
      body: `${input.night_date}${input.message ? ` — ${input.message}` : ''}`,
      data: { booking_id: booking?.id, venue_id: venueId },
    });
  }
  return { status: 201, body: { booking, created } };
}

export async function listForVenue(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  requireVenueAdmin(ctx, venueId);
  return { bookings: bookingsForVenue(venueId) };
}

/** GET /api/performer-bookings/mine — what a claimed performer has been asked. */
export async function myBookings(ctx) {
  const user = requireUser(ctx);
  return { bookings: bookingsForPerformerOwner(user.id) };
}

/** POST /api/performer-bookings/:id/respond — the performer answers. */
export async function respond(ctx) {
  const user = requireVerifiedUser(ctx);
  const input = validate(ctx.body, {
    action: { type: 'enum', values: ['confirm', 'decline'], required: true },
  });

  const booking = respondToBooking(Number(ctx.params.id) || 0, user.id, input.action);
  if (!booking) throw notFound('No pending booking to respond to.');

  const venueOwner = get(`SELECT owner_user_id FROM venues WHERE id = :id`, { id: booking.venue_id });
  if (venueOwner?.owner_user_id) {
    emit({
      type: 'booking_update',
      userIds: [venueOwner.owner_user_id],
      title: input.action === 'confirm'
        ? `🎧 ${booking.performer_name} confirmed ${booking.night_date}`
        : `${booking.performer_name} passed on ${booking.night_date}`,
      data: { booking_id: booking.id },
    });
  }
  return { booking };
}
