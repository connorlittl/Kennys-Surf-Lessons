import { validate } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { requireVerifiedUser, requireVenueAdmin } from '../auth.js';
import { nightDateFor, isValidNightDate } from '../lib/time.js';
import { get } from '../db.js';
import {
  ASPECTS, canLeaveFeedback, existingFeedback, submitFeedback,
  feedbackSummary, pendingFeedbackFor,
} from '../feedback.js';

/** GET /api/feedback/pending — nights you could still rate. */
export async function pending(ctx) {
  const user = requireVerifiedUser(ctx);
  return { nights: pendingFeedbackFor(user.id, nightDateFor()) };
}

/** POST /api/venues/:id/feedback — rate a night you went to. */
export async function submit(ctx) {
  const user = requireVerifiedUser(ctx);
  const venueId = Number(ctx.params.id) || 0;

  const venue = get(`SELECT id, name FROM venues WHERE id = :id`, { id: venueId });
  if (!venue) throw notFound('No such venue.');

  const input = validate(ctx.body, {
    night_date: { type: 'date', required: true },
    rating: { type: 'int', required: true, min: 1, max: 5 },
    comment: { type: 'string', max: 1000 },
    scores: { type: 'object', default: {} },
  });

  // A night you have not been to yet is not a night you can rate.
  if (input.night_date > nightDateFor()) {
    throw badRequest('That night has not happened yet.', { night_date: 'Wait until after the night.' });
  }
  if (!canLeaveFeedback(user.id, venueId, input.night_date)) {
    throw forbidden('Only people who said they were going can rate that night.');
  }

  const scores = {};
  for (const [aspect, score] of Object.entries(input.scores ?? {})) {
    if (!ASPECTS.includes(aspect)) {
      throw badRequest(`Unknown aspect: ${aspect}`, { scores: `Allowed: ${ASPECTS.join(', ')}` });
    }
    const n = Number(score);
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      throw badRequest('Scores run 1 to 5.', { scores: `${aspect} must be 1–5.` });
    }
    scores[aspect] = n;
  }

  const result = submitFeedback(user.id, venueId, input.night_date, {
    rating: input.rating, comment: input.comment, scores,
  });
  return { status: result.updated ? 200 : 201, body: { saved: true, updated: result.updated } };
}

/** GET /api/venues/:id/feedback/mine — so the form can show what you said. */
export async function mine(ctx) {
  const user = requireVerifiedUser(ctx);
  const venueId = Number(ctx.params.id) || 0;
  const night = ctx.query.night;
  if (!isValidNightDate(night)) throw badRequest('Invalid night.', { night: 'Use YYYY-MM-DD.' });

  const row = existingFeedback(user.id, venueId, night);
  if (!row) return { feedback: null, can_submit: canLeaveFeedback(user.id, venueId, night) };

  const scores = {};
  for (const s of (await import('../db.js')).all(
    `SELECT aspect, score FROM venue_feedback_scores WHERE feedback_id = :id`, { id: row.id },
  )) scores[s.aspect] = s.score;

  return {
    feedback: { rating: row.rating, comment: row.comment, scores, night_date: row.night_date },
    can_submit: true,
  };
}

/** GET /api/venue/:id/feedback — the manager's view. Aggregated, anonymous. */
export async function summary(ctx) {
  const venueId = Number(ctx.params.id) || 0;
  requireVenueAdmin(ctx, venueId);
  const days = Math.min(365, Math.max(1, Number(ctx.query.days) || 30));
  return { days, ...feedbackSummary(venueId, { days }) };
}
