// Profiles, privacy, follows, blocks, reports — the consent layer.
import { all, get, run, transaction } from '../db.js';
import { validate } from '../lib/validate.js';
import { now, nightDateFor } from '../lib/time.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireUser, requireActiveUser, requireVerifiedUser } from '../auth.js';
import {
  serializeSelf, serializePublicUser, serializePrivacy,
  canViewProfile, isBlockedEitherWay, blockedIdsFor,
} from '../serialize.js';

export async function updateProfile(ctx) {
  const user = requireActiveUser(ctx);
  const input = validate(ctx.body, {
    first_name: { type: 'string', min: 1, max: 40 },
    bio: { type: 'string', max: 280 },
    gender: { type: 'string', max: 40 },
    profile_photo_url: { type: 'string', max: 500 },
    home_neighborhood_id: { type: 'int' },
    interests: { type: 'array', max: 10 },
  });

  if (input.home_neighborhood_id !== undefined &&
      !get(`SELECT 1 AS ok FROM neighborhoods WHERE id = :id AND active = 1`, { id: input.home_neighborhood_id })) {
    throw badRequest('Unknown neighborhood.', { home_neighborhood_id: 'Not a supported area yet.' });
  }

  const fields = ['first_name', 'bio', 'gender', 'profile_photo_url', 'home_neighborhood_id']
    .filter((f) => input[f] !== undefined);

  transaction(() => {
    if (fields.length) {
      const setters = fields.map((f) => `${f} = :${f}`).join(', ');
      run(`UPDATE users SET ${setters}, updated_at = :at WHERE id = :id`,
        { ...Object.fromEntries(fields.map((f) => [f, input[f]])), at: now(), id: user.id });
    }
    if (input.interests !== undefined) {
      run(`DELETE FROM user_interests WHERE user_id = :id`, { id: user.id });
      for (const interest of input.interests.slice(0, 10)) {
        if (typeof interest === 'string' && interest.trim()) {
          run(`INSERT OR IGNORE INTO user_interests (user_id, interest) VALUES (:id, :i)`,
            { id: user.id, i: interest.trim().slice(0, 40) });
        }
      }
    }
  });

  return { user: serializeSelf(get(`SELECT * FROM users WHERE id = :id`, { id: user.id })) };
}

export async function updatePrivacy(ctx) {
  const user = requireActiveUser(ctx);
  const input = validate(ctx.body, {
    profile_visibility: { type: 'enum', values: ['everyone', 'attendees', 'nobody'] },
    show_in_people_going: { type: 'bool' },
    rsvp_visibility: { type: 'enum', values: ['everyone', 'friends', 'nobody'] },
    who_can_message: { type: 'enum', values: ['everyone', 'attendees', 'nobody'] },
    notify_trending: { type: 'bool' },
    notify_promotions: { type: 'bool' },
    notify_friends: { type: 'bool' },
    notify_chat: { type: 'bool' },
  });

  const fields = Object.keys(input).filter((k) => input[k] !== undefined);
  if (!fields.length) throw badRequest('Nothing to update.');

  const setters = fields.map((f) => `${f} = :${f}`).join(', ');
  run(`UPDATE privacy_settings SET ${setters} WHERE user_id = :id`,
    { ...Object.fromEntries(fields.map((f) => [f, input[f]])), id: user.id });

  return { privacy: serializePrivacy(get(`SELECT * FROM privacy_settings WHERE user_id = :id`, { id: user.id })) };
}

export async function userProfile(ctx) {
  const viewer = ctx.user;
  const targetId = Number(ctx.params.id) || 0;
  const target = get(`SELECT * FROM users WHERE id = :id AND status <> 'banned'`, { id: targetId });
  if (!target) throw notFound('No such user.');

  if (!canViewProfile(target.id, viewer)) {
    throw forbidden('This profile is private.');
  }

  const interests = all(`SELECT interest FROM user_interests WHERE user_id = :id ORDER BY interest`,
    { id: target.id }).map((r) => r.interest);

  // "Tonight: Mavericks ✓" — shown only when the target's RSVP visibility allows.
  const privacy = get(`SELECT * FROM privacy_settings WHERE user_id = :id`, { id: target.id });
  let tonight = null;
  // 'friends' requires a MUTUAL follow. Follows are one-way and need no
  // approval, so accepting a one-way edge here would let anyone see your plans
  // just by tapping Add.
  const showRsvp = privacy?.rsvp_visibility === 'everyone' ||
    (privacy?.rsvp_visibility === 'friends' && viewer && areMutual(viewer.id, target.id)) ||
    (viewer && viewer.id === target.id);

  if (showRsvp) {
    tonight = all(
      `SELECT v.id, v.name FROM rsvps r JOIN venues v ON v.id = r.venue_id
        WHERE r.user_id = :uid AND r.night_date = :night AND r.status = 'going'`,
      { uid: target.id, night: nightDateFor() },
    );
  }

  return {
    user: {
      ...serializePublicUser(target, viewer),
      interests,
      tonight,
      following: viewer ? isFollowing(viewer.id, target.id) : false,
      can_message: canMessage(viewer, target),
    },
  };
}

export async function follow(ctx) {
  const user = requireVerifiedUser(ctx);
  const input = validate(ctx.body, { user_id: { type: 'int', required: true, min: 1 } });
  if (input.user_id === user.id) throw badRequest('You cannot follow yourself.');
  if (!get(`SELECT 1 AS ok FROM users WHERE id = :id AND status = 'active'`, { id: input.user_id })) {
    throw notFound('No such user.');
  }
  if (isBlockedEitherWay(user.id, input.user_id)) throw forbidden('Not available.');

  run(`INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (:a, :b, :at)`,
    { a: user.id, b: input.user_id, at: now() });
  return { status: 201, body: { following: true, user_id: input.user_id } };
}

export async function unfollow(ctx) {
  const user = requireActiveUser(ctx);
  const input = validate(ctx.body, { user_id: { type: 'int', required: true, min: 1 } });
  run(`DELETE FROM follows WHERE follower_id = :a AND followee_id = :b`, { a: user.id, b: input.user_id });
  return { following: false, user_id: input.user_id };
}

/**
 * venueId -> friends going there that night, honouring each friend's RSVP
 * visibility. Used by the feed for "3 friends going" and by the Friends tab.
 */
export function friendsGoingByVenue(userId, nightDate) {
  const byVenue = new Map();
  if (!userId) return byVenue;

  const rows = all(
    `SELECT v.id AS venue_id, v.name AS venue_name,
            u.id AS user_id, u.first_name, u.profile_photo_url,
            p.rsvp_visibility,
            EXISTS (SELECT 1 FROM follows b
                     WHERE b.follower_id = f.followee_id AND b.followee_id = :uid) AS mutual
       FROM follows f
       JOIN rsvps r ON r.user_id = f.followee_id AND r.night_date = :night AND r.status = 'going'
       JOIN users u ON u.id = f.followee_id AND u.status = 'active'
       JOIN venues v ON v.id = r.venue_id AND v.status = 'active'
       JOIN privacy_settings p ON p.user_id = u.id AND p.rsvp_visibility <> 'nobody'
      WHERE f.follower_id = :uid
      ORDER BY v.name, u.first_name`,
    { uid: userId, night: nightDate },
  );

  const blocked = blockedIdsFor(userId);
  for (const row of rows) {
    if (blocked.has(row.user_id)) continue;
    // 'friends' visibility needs the follow to go both ways.
    if (row.rsvp_visibility === 'friends' && !row.mutual) continue;
    if (!byVenue.has(row.venue_id)) byVenue.set(row.venue_id, []);
    byVenue.get(row.venue_id).push({
      id: row.user_id, first_name: row.first_name,
      profile_photo_url: row.profile_photo_url, mutual: Boolean(row.mutual),
    });
  }
  return byVenue;
}

/** Friends going out tonight — the data behind "3 friends are going". */
export async function friendsTonight(ctx) {
  const user = requireUser(ctx);
  const night = ctx.query.night || nightDateFor();
  const byVenue = friendsGoingByVenue(user.id, night);

  const venues = [...byVenue.entries()].map(([venueId, friends]) => ({
    venue_id: venueId,
    venue_name: get(`SELECT name FROM venues WHERE id = :id`, { id: venueId })?.name ?? null,
    friends,
  }));
  return { night_date: night, venues };
}

/** The Friends tab's own list: who you follow, and whether it is mutual. */
export async function listFriends(ctx) {
  const user = requireUser(ctx);
  const night = ctx.query.night || nightDateFor();

  const rows = all(
    `SELECT u.id, u.first_name, u.date_of_birth, u.profile_photo_url, f.created_at,
            EXISTS (SELECT 1 FROM follows b
                     WHERE b.follower_id = u.id AND b.followee_id = :uid) AS mutual
       FROM follows f
       JOIN users u ON u.id = f.followee_id AND u.status = 'active'
      WHERE f.follower_id = :uid
      ORDER BY u.first_name`,
    { uid: user.id },
  );

  const blocked = blockedIdsFor(user.id);
  const going = friendsGoingByVenue(user.id, night);
  const venueOf = new Map();
  for (const [venueId, friends] of going) for (const f of friends) venueOf.set(f.id, venueId);

  const friends = rows.filter((r) => !blocked.has(r.id)).map((r) => {
    const venueId = venueOf.get(r.id) ?? null;
    return {
      ...serializePublicUser(r, user),
      mutual: Boolean(r.mutual),
      followed_at: r.created_at,
      tonight: venueId
        ? { venue_id: venueId, venue_name: get(`SELECT name FROM venues WHERE id = :id`, { id: venueId })?.name }
        : null,
    };
  });

  return { night_date: night, count: friends.length, friends };
}

/**
 * People search for the Add-friends flow. A search endpoint is a privacy
 * surface, so it returns only accounts that could already be opened: nobody who
 * hid their profile, nobody blocked either way, and never a contact detail.
 */
export async function searchUsers(ctx) {
  const user = requireUser(ctx);
  const q = (ctx.query.q || '').trim().toLowerCase();
  if (q.length < 2) return { query: q, users: [] };

  const rows = all(
    `SELECT u.id, u.first_name, u.date_of_birth, u.profile_photo_url,
            EXISTS (SELECT 1 FROM follows f
                     WHERE f.follower_id = :uid AND f.followee_id = u.id) AS following
       FROM users u
       JOIN privacy_settings p ON p.user_id = u.id
      WHERE u.status = 'active'
        AND u.id <> :uid
        AND p.profile_visibility <> 'nobody'
        AND lower(u.first_name) LIKE :like
      ORDER BY u.first_name
      LIMIT 25`,
    { uid: user.id, like: `${q}%` },
  );

  const blocked = blockedIdsFor(user.id);
  return {
    query: q,
    users: rows.filter((r) => !blocked.has(r.id)).map((r) => ({
      ...serializePublicUser(r, user),
      following: Boolean(r.following),
    })),
  };
}

/** Blocking is unilateral, immediate, silent, and symmetric in effect. */
export async function block(ctx) {
  const user = requireActiveUser(ctx);
  const input = validate(ctx.body, { user_id: { type: 'int', required: true, min: 1 } });
  if (input.user_id === user.id) throw badRequest('You cannot block yourself.');
  if (!get(`SELECT 1 AS ok FROM users WHERE id = :id`, { id: input.user_id })) throw notFound('No such user.');

  transaction(() => {
    run(`INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (:a, :b, :at)`,
      { a: user.id, b: input.user_id, at: now() });
    // A block that leaves the follow edge in place is not really a block.
    run(`DELETE FROM follows WHERE (follower_id = :a AND followee_id = :b) OR (follower_id = :b AND followee_id = :a)`,
      { a: user.id, b: input.user_id });
  });
  return { status: 201, body: { blocked: true, user_id: input.user_id } };
}

export async function unblock(ctx) {
  const user = requireActiveUser(ctx);
  const input = validate(ctx.body, { user_id: { type: 'int', required: true, min: 1 } });
  run(`DELETE FROM user_blocks WHERE blocker_id = :a AND blocked_id = :b`, { a: user.id, b: input.user_id });
  return { blocked: false, user_id: input.user_id };
}

export async function listBlocks(ctx) {
  const user = requireUser(ctx);
  const rows = all(
    `SELECT u.id, u.first_name, u.profile_photo_url, b.created_at
       FROM user_blocks b JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = :uid ORDER BY b.created_at DESC`,
    { uid: user.id },
  );
  return { blocked: rows };
}

const REASONS = ['harassment', 'spam', 'impersonation', 'underage', 'violence',
  'sexual_content', 'false_information', 'other'];
const P0 = new Set(['violence', 'underage']);
const P1 = new Set(['harassment', 'impersonation', 'sexual_content']);

export async function report(ctx) {
  const user = requireActiveUser(ctx);
  const input = validate(ctx.body, {
    target_type: { type: 'enum', values: ['user', 'message', 'venue'], required: true },
    target_id: { type: 'int', required: true, min: 1 },
    reason: { type: 'enum', values: REASONS, required: true },
    details: { type: 'string', max: 1000 },
  });

  const exists = {
    user: () => get(`SELECT 1 AS ok FROM users WHERE id = :id`, { id: input.target_id }),
    message: () => get(`SELECT 1 AS ok FROM chat_messages WHERE id = :id`, { id: input.target_id }),
    venue: () => get(`SELECT 1 AS ok FROM venues WHERE id = :id`, { id: input.target_id }),
  }[input.target_type]();
  if (!exists) throw notFound('That does not exist.');
  if (input.target_type === 'user' && input.target_id === user.id) throw badRequest('You cannot report yourself.');

  const duplicate = get(
    `SELECT 1 AS ok FROM reports
      WHERE reporter_id = :uid AND target_type = :t AND target_id = :tid AND status = 'open'`,
    { uid: user.id, t: input.target_type, tid: input.target_id },
  );
  if (duplicate) throw conflict('You already reported that. We are looking at it.');

  const severity = P0.has(input.reason) ? 'P0' : P1.has(input.reason) ? 'P1' : 'P2';
  run(
    `INSERT INTO reports (reporter_id, target_type, target_id, reason, details, severity, created_at)
     VALUES (:uid, :t, :tid, :reason, :details, :sev, :at)`,
    { uid: user.id, t: input.target_type, tid: input.target_id, reason: input.reason,
      details: input.details ?? null, sev: severity, at: now() },
  );

  return { status: 201, body: { reported: true, severity } };
}

function isFollowing(a, b) {
  return Boolean(get(`SELECT 1 AS ok FROM follows WHERE follower_id = :a AND followee_id = :b`, { a, b }));
}

/** Both directions followed — the bar for anything gated on "friends". */
export function areMutual(a, b) {
  if (a === b) return false;
  return Boolean(get(
    `SELECT 1 AS ok FROM follows f1
       JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
      WHERE f1.follower_id = :a AND f1.followee_id = :b`,
    { a, b },
  ));
}

function canMessage(viewer, target) {
  if (!viewer || viewer.id === target.id) return false;
  if (isBlockedEitherWay(viewer.id, target.id)) return false;
  const privacy = get(`SELECT who_can_message FROM privacy_settings WHERE user_id = :id`, { id: target.id });
  const mode = privacy?.who_can_message || 'attendees';
  if (mode === 'nobody') return false;
  if (mode === 'everyone') return true;
  return Boolean(get(
    `SELECT 1 AS ok FROM rsvps a JOIN rsvps b
        ON a.venue_id = b.venue_id AND a.night_date = b.night_date
      WHERE a.user_id = :a AND b.user_id = :b AND a.status = 'going' AND b.status = 'going' LIMIT 1`,
    { a: viewer.id, b: target.id },
  ));
}
