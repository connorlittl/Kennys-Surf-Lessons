// Notification service: audience → preference filter → caps → inbox → fan-out.
// The inbox row is authoritative; SSE and push are best-effort accelerators, so
// a dropped push never loses information. See docs/08-notifications.md.
import { all, get, run } from './db.js';
import { now, minutesAgo } from './lib/time.js';
import { publish, T } from './realtime.js';
import { serializeNotification } from './serialize.js';

const PREFERENCE_COLUMN = {
  // friend_request is transactional — someone is waiting on an answer — so it
  // is deliberately absent and always delivered.
  venue_milestone: 'notify_trending',
  trending_venue: 'notify_trending',
  promotion: 'notify_promotions',
  friend_rsvp: 'notify_friends',
  chat_activity: 'notify_chat',
  // venue_claim_update and moderation are transactional — always delivered.
};

const GLOBAL_NIGHTLY_PUSH_CAP = 6;
const VENUE_NIGHTLY_CAP = 2;

/**
 * Pluggable push transport. The default logs; supplying VAPID (web) or
 * APNs/FCM (native) credentials swaps this implementation without touching the
 * service, the audience resolvers, the caps, or the preference filter.
 */
export let pushTransport = {
  async send(subscription, payload) {
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[push:${subscription.platform}] ${subscription.endpoint.slice(0, 40)}… ${payload.title}`);
    }
    return { ok: true, simulated: true };
  },
};

export function setPushTransport(transport) { pushTransport = transport; }

/**
 * Emit a notification to a set of users.
 * @returns {number} how many inbox rows were written
 */
export function emit({ type, userIds, title, body, data = {}, venueId = null, nightDate = null }) {
  const recipients = [...new Set(userIds)].filter(Boolean);
  if (!recipients.length) return 0;

  const createdAt = now();
  let written = 0;

  for (const userId of recipients) {
    if (!passesPreference(userId, type)) continue;
    if (venueId && nightDate && !underVenueCap(userId, venueId, nightDate)) continue;

    const result = run(
      `INSERT INTO notifications (user_id, type, title, body, data_json, created_at)
       VALUES (:uid, :type, :title, :body, :data, :at)`,
      { uid: userId, type, title, body: body ?? null, data: JSON.stringify({ ...data, venue_id: venueId, night_date: nightDate }), at: createdAt },
    );
    written++;

    const row = get(`SELECT * FROM notifications WHERE id = :id`, { id: result.lastInsertRowid });
    const payload = serializeNotification(row);

    publish(T.user(userId), 'notification', payload);
    if (!inQuietHours(type) && underGlobalPushCap(userId)) deliverPush(userId, payload);
  }
  return written;
}

/**
 * Fires once per threshold per venue per night — 327→328 notifies nobody.
 * `count` is headcount, so a party of four can carry a venue over a threshold
 * in one tap; the dedupe below still means each threshold fires at most once.
 */
export const MILESTONES = [100, 200, 300, 500, 1000];

export function maybeEmitMilestone(venue, nightDate, count) {
  // Headcount can jump by up to 6 in one RSVP, so match the highest threshold
  // crossed rather than requiring an exact landing on it.
  const crossed = [...MILESTONES].reverse().find((m) => count >= m);
  if (!crossed) return 0;

  const already = get(
    `SELECT 1 AS ok FROM notifications
      WHERE type = 'venue_milestone'
        AND data_json LIKE :needle
      LIMIT 1`,
    { needle: `%"milestone":${crossed},"venue_id":${venue.id},"night_date":"${nightDate}"%` },
  );
  if (already) return 0;

  const attendees = all(
    `SELECT user_id FROM rsvps WHERE venue_id = :vid AND night_date = :night AND status = 'going'`,
    { vid: venue.id, night: nightDate },
  ).map((r) => r.user_id);

  return emit({
    type: 'venue_milestone',
    userIds: attendees,
    title: `🔥 ${venue.name} just hit ${crossed} people going tonight`,
    body: `You're one of them. The room is live.`,
    data: { milestone: crossed },
    venueId: venue.id,
    nightDate,
  });
}

export function notifyPromotion(venue, promotion, audience, nightDate) {
  if (!audience.includes('rsvp_users') && !audience.includes('nearby_users')) return 0;

  const ids = new Set();
  if (audience.includes('rsvp_users')) {
    for (const r of all(
      `SELECT user_id FROM rsvps WHERE venue_id = :vid AND night_date = :night AND status = 'going'`,
      { vid: venue.id, night: nightDate },
    )) ids.add(r.user_id);
  }
  if (audience.includes('nearby_users')) {
    for (const r of all(
      `SELECT id AS user_id FROM users
        WHERE home_neighborhood_id = :nid AND status = 'active' AND id <> COALESCE(:owner, 0)`,
      { nid: venue.neighborhood_id, owner: venue.owner_user_id ?? null },
    )) ids.add(r.user_id);
  }

  return emit({
    type: 'promotion',
    userIds: [...ids],
    title: `💥 ${venue.name}: ${promotion.title}`,
    body: promotion.description || null,
    data: { promotion_id: promotion.id },
    venueId: venue.id,
    nightDate,
  });
}

export function notifyFriendsOfRsvp(user, venue, nightDate) {
  // Accepted friendships only, and only if this user shares their plans at all.
  const friends = all(
    `SELECT CASE WHEN f.requester_id = :uid THEN f.addressee_id ELSE f.requester_id END AS user_id
       FROM friendships f
       JOIN privacy_settings p ON p.user_id = :uid
      WHERE f.status = 'accepted'
        AND (f.requester_id = :uid OR f.addressee_id = :uid)
        AND p.rsvp_visibility <> 'nobody'`,
    { uid: user.id },
  ).map((r) => r.user_id);

  if (!friends.length) return 0;
  return emit({
    type: 'friend_rsvp',
    userIds: friends,
    title: `👥 ${user.first_name} is going to ${venue.name}`,
    body: null,
    data: { user_id: user.id },
    venueId: venue.id,
    nightDate,
  });
}

export function unreadCount(userId) {
  return get(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = :uid AND read_at IS NULL`,
    { uid: userId })?.n ?? 0;
}

// ── internals ─────────────────────────────────────────────────────────────

function passesPreference(userId, type) {
  const column = PREFERENCE_COLUMN[type];
  if (!column) return true;                       // transactional types always send
  const row = get(`SELECT ${column} AS enabled FROM privacy_settings WHERE user_id = :uid`, { uid: userId });
  return row ? Boolean(row.enabled) : true;
}

function underVenueCap(userId, venueId, nightDate) {
  const row = get(
    `SELECT COUNT(*) AS n FROM notifications
      WHERE user_id = :uid AND created_at >= :since
        AND data_json LIKE :needle`,
    { uid: userId, since: minutesAgo(12 * 60), needle: `%"venue_id":${venueId},"night_date":"${nightDate}"%` },
  );
  return (row?.n ?? 0) < VENUE_NIGHTLY_CAP;
}

function underGlobalPushCap(userId) {
  const row = get(
    `SELECT COUNT(*) AS n FROM notifications WHERE user_id = :uid AND created_at >= :since`,
    { uid: userId, since: minutesAgo(12 * 60) },
  );
  return (row?.n ?? 0) <= GLOBAL_NIGHTLY_PUSH_CAP;
}

/** 2 AM–4 PM local: nobody wants a promo at noon. Transactional types pass. */
function inQuietHours(type) {
  if (type === 'moderation' || type === 'venue_claim_update') return false;
  const hour = new Date().getHours();
  return hour >= 2 && hour < 16;
}

function deliverPush(userId, payload) {
  const subs = all(`SELECT * FROM push_subscriptions WHERE user_id = :uid`, { uid: userId });
  for (const sub of subs) {
    Promise.resolve(pushTransport.send(sub, payload)).catch((err) => {
      // A gone endpoint is the one failure worth acting on immediately.
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        run(`DELETE FROM push_subscriptions WHERE id = :id`, { id: sub.id });
      }
    });
  }
}
