/**
 * Guest feedback — the thing a manager can actually act on.
 *
 * Two rules make it worth reading:
 *
 * 1. **Only people who were going can answer.** An active `going` RSVP for that
 *    venue and night is the ticket. That is what separates this from a public
 *    review site where anyone can grind an axe.
 *
 * 2. **The venue never learns who said what.** `user_id` is stored for the
 *    one-per-night rule and for moderation, and is never serialized outward. A
 *    manager who can identify the complainer receives compliments, not
 *    feedback — and below MIN_RESPONSES nothing is shown at all, because "your
 *    one respondent said the bathroom was filthy" identifies them just as well
 *    as a name would.
 */
import { all, get, run, transaction } from './db.js';
import { now, minutesAgo } from './lib/time.js';

/** The things a bar can actually change by Friday. */
export const ASPECTS = ['music', 'wait', 'service', 'value', 'crowd', 'space'];

export const ASPECT_LABELS = {
  music: 'Music',
  wait: 'Wait times',
  service: 'Service',
  value: 'Value',
  crowd: 'Crowd',
  space: 'Space & comfort',
};

/** Below this, aggregates are withheld — too few answers to be anonymous. */
export const MIN_RESPONSES = 3;

/** Did this user actually say they were going? */
export function canLeaveFeedback(userId, venueId, nightDate) {
  return Boolean(get(
    `SELECT 1 AS ok FROM rsvps
      WHERE user_id = :uid AND venue_id = :vid AND night_date = :night AND status = 'going'`,
    { uid: userId, vid: venueId, night: nightDate },
  ));
}

export function existingFeedback(userId, venueId, nightDate) {
  return get(
    `SELECT * FROM venue_feedback WHERE user_id = :uid AND venue_id = :vid AND night_date = :night`,
    { uid: userId, vid: venueId, night: nightDate },
  ) ?? null;
}

export function submitFeedback(userId, venueId, nightDate, { rating, comment, scores }) {
  return transaction(() => {
    const at = now();
    const prior = existingFeedback(userId, venueId, nightDate);

    let feedbackId;
    if (prior) {
      // Editing your own answer is fine; it must not create a second one.
      run(`UPDATE venue_feedback SET rating = :rating, comment = :comment, created_at = :at WHERE id = :id`,
        { rating, comment: comment ?? null, at, id: prior.id });
      feedbackId = prior.id;
      run(`DELETE FROM venue_feedback_scores WHERE feedback_id = :id`, { id: feedbackId });
    } else {
      const res = run(
        `INSERT INTO venue_feedback (venue_id, user_id, night_date, rating, comment, created_at)
         VALUES (:vid, :uid, :night, :rating, :comment, :at)`,
        { vid: venueId, uid: userId, night: nightDate, rating, comment: comment ?? null, at },
      );
      feedbackId = Number(res.lastInsertRowid);
    }

    for (const [aspect, score] of Object.entries(scores ?? {})) {
      if (!ASPECTS.includes(aspect)) continue;
      run(`INSERT OR REPLACE INTO venue_feedback_scores (feedback_id, aspect, score) VALUES (:id, :a, :s)`,
        { id: feedbackId, a: aspect, s: score });
    }
    return { id: feedbackId, updated: Boolean(prior) };
  });
}

/**
 * What the manager sees. Aggregates plus anonymised comments, and nothing at
 * all until MIN_RESPONSES answers exist.
 *
 * @param days how far back to look — 30 by default, so a bad month shows.
 */
export function feedbackSummary(venueId, { days = 30 } = {}) {
  const since = minutesAgo(days * 24 * 60);

  const totals = get(
    `SELECT COUNT(*) AS responses, AVG(rating) AS avg_rating
       FROM venue_feedback
      WHERE venue_id = :vid AND status = 'visible' AND created_at >= :since`,
    { vid: venueId, since },
  );
  const responses = totals?.responses ?? 0;

  if (responses < MIN_RESPONSES) {
    return {
      responses,
      min_responses: MIN_RESPONSES,
      enough: false,
      // Say why, so a manager does not think the feature is broken.
      message: `Feedback stays private until ${MIN_RESPONSES} people have answered, so no one can be identified.`,
      avg_rating: null,
      aspects: [],
      comments: [],
      trend: [],
    };
  }

  const aspects = all(
    `SELECT s.aspect, AVG(s.score) AS avg_score, COUNT(*) AS n
       FROM venue_feedback_scores s
       JOIN venue_feedback f ON f.id = s.feedback_id
      WHERE f.venue_id = :vid AND f.status = 'visible' AND f.created_at >= :since
      GROUP BY s.aspect`,
    { vid: venueId, since },
  ).map((r) => ({
    aspect: r.aspect,
    label: ASPECT_LABELS[r.aspect] ?? r.aspect,
    avg_score: Math.round(r.avg_score * 10) / 10,
    responses: r.n,
  })).sort((a, b) => a.avg_score - b.avg_score);   // worst first — that is the point

  const comments = all(
    `SELECT f.comment, f.rating, f.night_date
       FROM venue_feedback f
      WHERE f.venue_id = :vid AND f.status = 'visible'
        AND f.created_at >= :since AND f.comment IS NOT NULL AND TRIM(f.comment) <> ''
      ORDER BY f.created_at DESC
      LIMIT 25`,
    { vid: venueId, since },
  ).map((r) => ({ comment: r.comment, rating: r.rating, night_date: r.night_date }));

  const trend = all(
    `SELECT night_date, COUNT(*) AS n, AVG(rating) AS avg_rating
       FROM venue_feedback
      WHERE venue_id = :vid AND status = 'visible' AND created_at >= :since
      GROUP BY night_date ORDER BY night_date DESC LIMIT 14`,
    { vid: venueId, since },
  ).map((r) => ({
    night_date: r.night_date,
    responses: r.n,
    avg_rating: Math.round(r.avg_rating * 10) / 10,
  }));

  return {
    responses,
    min_responses: MIN_RESPONSES,
    enough: true,
    avg_rating: Math.round((totals.avg_rating ?? 0) * 10) / 10,
    // The lowest-scoring aspect is the headline: it is the one thing to fix.
    weakest: aspects[0] ?? null,
    strongest: aspects.length ? aspects[aspects.length - 1] : null,
    aspects,
    comments,
    trend,
  };
}

/** Nights this user could still rate — the prompt that drives responses. */
export function pendingFeedbackFor(userId, todayNight) {
  return all(
    `SELECT r.venue_id, r.night_date, v.name AS venue_name
       FROM rsvps r
       JOIN venues v ON v.id = r.venue_id
      WHERE r.user_id = :uid AND r.status = 'going'
        AND r.night_date < :today
        AND r.night_date >= date(:today, '-7 day')
        AND NOT EXISTS (
          SELECT 1 FROM venue_feedback f
           WHERE f.user_id = :uid AND f.venue_id = r.venue_id AND f.night_date = r.night_date)
      ORDER BY r.night_date DESC`,
    { uid: userId, today: todayNight },
  );
}
