// Allow-list serializers. Every user-facing payload is built here, so adding a
// column to `users` can never accidentally leak it through an endpoint.
import { all, get } from './db.js';
import { ageFrom } from './lib/time.js';

/** The caller's own record — the only place contact details are returned. */
export function serializeSelf(user) {
  const interests = all(`SELECT interest FROM user_interests WHERE user_id = :id ORDER BY interest`, { id: user.id })
    .map((r) => r.interest);
  const privacy = get(`SELECT * FROM privacy_settings WHERE user_id = :id`, { id: user.id });
  return {
    id: user.id,
    first_name: user.first_name,
    email: user.email,
    phone: user.phone,
    age: ageFrom(user.date_of_birth),
    gender: user.gender,
    bio: user.bio,
    profile_photo_url: user.profile_photo_url,
    role: user.role,
    status: user.status,
    suspended_until: user.suspended_until,
    home_neighborhood_id: user.home_neighborhood_id,
    verified: Boolean(user.email_verified_at || user.phone_verified_at),
    interests,
    privacy: serializePrivacy(privacy),
    created_at: user.created_at,
  };
}

export function serializePrivacy(p) {
  if (!p) return null;
  return {
    profile_visibility: p.profile_visibility,
    show_in_people_going: Boolean(p.show_in_people_going),
    rsvp_visibility: p.rsvp_visibility,
    who_can_message: p.who_can_message,
    notify_trending: Boolean(p.notify_trending),
    notify_promotions: Boolean(p.notify_promotions),
    notify_friends: Boolean(p.notify_friends),
    notify_chat: Boolean(p.notify_chat),
  };
}

/**
 * Another user, as seen by `viewer`. Never returns email, phone, date of
 * birth (only the derived age), or any location beyond the neighborhood.
 */
export function serializePublicUser(row, viewer) {
  return {
    id: row.id,
    first_name: row.first_name,
    age: ageFrom(row.date_of_birth),
    profile_photo_url: row.profile_photo_url,
    gender: row.gender || null,
    bio: row.bio || null,
    is_self: viewer?.id === row.id,
  };
}

/**
 * Profile visibility gate. `everyone` is public, `attendees` requires sharing a
 * venue+night, `nobody` hides from everyone but the user themselves.
 */
export function canViewProfile(targetId, viewer) {
  if (viewer && viewer.id === targetId) return true;
  if (!viewer) return false;
  if (isBlockedEitherWay(targetId, viewer.id)) return false;
  if (viewer.role === 'PLATFORM_ADMIN') return true;

  const privacy = get(`SELECT profile_visibility FROM privacy_settings WHERE user_id = :id`, { id: targetId });
  const mode = privacy?.profile_visibility || 'attendees';
  if (mode === 'nobody') return false;
  if (mode === 'everyone') return true;
  return sharesANight(targetId, viewer.id);
}

export function sharesANight(userA, userB) {
  const row = get(
    `SELECT 1 AS ok
       FROM rsvps a JOIN rsvps b
         ON a.venue_id = b.venue_id AND a.night_date = b.night_date
      WHERE a.user_id = :a AND b.user_id = :b
        AND a.status = 'going' AND b.status = 'going'
        AND a.night_date >= date('now', '-1 day')
      LIMIT 1`,
    { a: userA, b: userB },
  );
  return Boolean(row);
}

/** Blocks are symmetric in effect: neither party sees the other. */
export function isBlockedEitherWay(a, b) {
  if (a === b) return false;
  const row = get(
    `SELECT 1 AS ok FROM user_blocks
      WHERE (blocker_id = :a AND blocked_id = :b) OR (blocker_id = :b AND blocked_id = :a)
      LIMIT 1`,
    { a, b },
  );
  return Boolean(row);
}

export function blockedIdsFor(userId) {
  if (!userId) return new Set();
  const rows = all(
    `SELECT blocked_id AS id FROM user_blocks WHERE blocker_id = :uid
     UNION SELECT blocker_id AS id FROM user_blocks WHERE blocked_id = :uid`,
    { uid: userId },
  );
  return new Set(rows.map((r) => r.id));
}

export function serializeVenue(v, extra = {}) {
  return {
    id: v.id,
    slug: v.slug,
    name: v.name,
    neighborhood_id: v.neighborhood_id,
    neighborhood: v.neighborhood_name || null,
    city: v.city_name || null,
    address: v.address,
    latitude: v.latitude,
    longitude: v.longitude,
    description: v.description,
    photo_url: v.photo_url,
    category: v.category,
    music: v.music,
    age_restriction: v.age_restriction,
    website: v.website,
    instagram: v.instagram,
    phone: v.phone,
    hours: v.hours_json ? safeJson(v.hours_json) : null,
    rating: v.rating,
    verified: v.verification_status === 'verified',
    verification_status: v.verification_status,
    status: v.status,
    ...extra,
  };
}

export function serializeMessage(m, viewer) {
  const reactions = all(
    `SELECT emoji, COUNT(*) AS count,
            SUM(CASE WHEN user_id = :uid THEN 1 ELSE 0 END) AS mine
       FROM message_reactions WHERE message_id = :mid GROUP BY emoji`,
    { mid: m.id, uid: viewer?.id ?? 0 },
  ).map((r) => ({ emoji: r.emoji, count: r.count, mine: Boolean(r.mine) }));

  return {
    id: m.id,
    kind: m.kind,
    body: m.moderation_status === 'removed' ? '[removed by moderator]' : m.body,
    removed: m.moderation_status === 'removed',
    created_at: m.created_at,
    author: m.kind === 'user' && m.user_id
      ? { id: m.user_id, first_name: m.first_name, profile_photo_url: m.profile_photo_url }
      : { id: null, first_name: m.kind === 'venue' ? m.venue_name || 'Venue' : 'Tonight', profile_photo_url: null },
    is_mine: Boolean(viewer && m.user_id === viewer.id),
    reactions,
  };
}

export function serializePromotion(p) {
  return {
    id: p.id,
    venue_id: p.venue_id,
    venue_name: p.venue_name || null,
    title: p.title,
    description: p.description,
    starts_at: p.starts_at,
    ends_at: p.ends_at,
    image_url: p.image_url,
    audience: safeJson(p.audience_json) || ['venue_page'],
    active: Boolean(p.active),
  };
}

export function serializeNotification(n) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    data: safeJson(n.data_json),
    read: Boolean(n.read_at),
    created_at: n.created_at,
  };
}

export function safeJson(value) {
  try { return JSON.parse(value); } catch { return null; }
}
