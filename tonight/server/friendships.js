// Friendship: mutual, and gated on approval.
//
// A request sits `pending` until the addressee accepts. Until then the
// requester gains nothing — not the other person's plans, not a friends-only
// profile, not a place in their friend count. That is the whole point of the
// approval step, so every read below checks for 'accepted', never for the mere
// existence of a row.
import { all, get, run, transaction } from './db.js';
import { now } from './lib/time.js';

/** Are these two actually friends (an accepted row, either direction)? */
export function areFriends(a, b) {
  if (!a || !b || a === b) return false;
  return Boolean(get(
    `SELECT 1 AS ok FROM friendships
      WHERE status = 'accepted'
        AND ((requester_id = :a AND addressee_id = :b)
          OR (requester_id = :b AND addressee_id = :a))
      LIMIT 1`,
    { a, b },
  ));
}

/** The row between two people, whichever way round it was created. */
export function edgeBetween(a, b) {
  return get(
    `SELECT * FROM friendships
      WHERE (requester_id = :a AND addressee_id = :b)
         OR (requester_id = :b AND addressee_id = :a)
      LIMIT 1`,
    { a, b },
  ) ?? null;
}

/**
 * How `viewer` stands with `other`, for a search result or profile:
 * 'none' | 'requested' (viewer asked) | 'awaiting_you' (they asked) | 'friends'.
 */
export function relationshipTo(viewerId, otherId) {
  if (!viewerId || viewerId === otherId) return 'none';
  const edge = edgeBetween(viewerId, otherId);
  if (!edge) return 'none';
  if (edge.status === 'accepted') return 'friends';
  if (edge.status === 'declined') return 'none';
  return edge.requester_id === viewerId ? 'requested' : 'awaiting_you';
}

/** Accepted friend ids, as a set — cheap enough to call per request. */
export function friendIdsFor(userId) {
  if (!userId) return new Set();
  const rows = all(
    `SELECT addressee_id AS id FROM friendships WHERE requester_id = :uid AND status = 'accepted'
     UNION
     SELECT requester_id AS id FROM friendships WHERE addressee_id = :uid AND status = 'accepted'`,
    { uid: userId },
  );
  return new Set(rows.map((r) => r.id));
}

/**
 * Send a request. Returns { status, edge, auto_accepted }.
 * If the other person already had a pending request out to you, both sides
 * clearly want this — it is accepted rather than left as two crossed requests.
 */
export function requestFriendship(fromId, toId) {
  const existing = edgeBetween(fromId, toId);
  const at = now();

  if (existing?.status === 'accepted') return { status: 'friends', edge: existing, auto_accepted: false };

  if (existing?.status === 'pending') {
    if (existing.requester_id === fromId) return { status: 'requested', edge: existing, auto_accepted: false };
    // They asked first — accepting is what they were waiting for.
    run(`UPDATE friendships SET status = 'accepted', responded_at = :at WHERE id = :id`,
      { at, id: existing.id });
    return { status: 'friends', edge: edgeBetween(fromId, toId), auto_accepted: true };
  }

  if (existing?.status === 'declined') {
    // A previous decline does not bar a later request, but it does reset the
    // direction — the person asking now is the requester.
    run(`DELETE FROM friendships WHERE id = :id`, { id: existing.id });
  }

  run(`INSERT INTO friendships (requester_id, addressee_id, status, created_at)
       VALUES (:from, :to, 'pending', :at)`,
    { from: fromId, to: toId, at });
  return { status: 'requested', edge: edgeBetween(fromId, toId), auto_accepted: false };
}

/** Accept or decline a request addressed to `userId`. */
export function respondToRequest(userId, requestId, action) {
  const edge = get(`SELECT * FROM friendships WHERE id = :id`, { id: requestId });
  if (!edge || edge.addressee_id !== userId || edge.status !== 'pending') return null;

  run(`UPDATE friendships SET status = :s, responded_at = :at WHERE id = :id`,
    { s: action === 'accept' ? 'accepted' : 'declined', at: now(), id: requestId });
  return get(`SELECT * FROM friendships WHERE id = :id`, { id: requestId });
}

/** Unfriend, or withdraw a request you sent. Removes the row entirely. */
export function removeFriendship(userId, otherId) {
  const edge = edgeBetween(userId, otherId);
  if (!edge) return false;
  run(`DELETE FROM friendships WHERE id = :id`, { id: edge.id });
  return true;
}

/** Blocking severs the relationship in both directions, requests included. */
export function severOnBlock(a, b) {
  transaction(() => {
    run(`DELETE FROM friendships
          WHERE (requester_id = :a AND addressee_id = :b)
             OR (requester_id = :b AND addressee_id = :a)`, { a, b });
  });
}

export function pendingRequestsFor(userId) {
  return {
    incoming: all(
      `SELECT f.id, f.created_at, u.id AS user_id, u.first_name, u.date_of_birth, u.profile_photo_url
         FROM friendships f
         JOIN users u ON u.id = f.requester_id AND u.status = 'active'
        WHERE f.addressee_id = :uid AND f.status = 'pending'
        ORDER BY f.created_at DESC`,
      { uid: userId },
    ),
    outgoing: all(
      `SELECT f.id, f.created_at, u.id AS user_id, u.first_name, u.date_of_birth, u.profile_photo_url
         FROM friendships f
         JOIN users u ON u.id = f.addressee_id AND u.status = 'active'
        WHERE f.requester_id = :uid AND f.status = 'pending'
        ORDER BY f.created_at DESC`,
      { uid: userId },
    ),
  };
}
