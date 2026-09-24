// Venue + night chat rooms. Access is the reward for RSVPing, and it is
// re-checked on every read and every write — never cached client-side.
import { all, get, run } from '../db.js';
import { validate } from '../lib/validate.js';
import { now, nightDateFor, isValidNightDate, nightLabel, minutesAgo } from '../lib/time.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { requireUser, requireVerifiedUser } from '../auth.js';
import { publish, T } from '../realtime.js';
import { venueCount } from '../ranking.js';
import { serializeMessage, blockedIdsFor } from '../serialize.js';
import { ensureChatRoom } from './rsvps.js';
import { emit } from '../notifications.js';

const MAX_BODY_CHARS = 1000;

/** GET /api/chats/mine — the Chat tab. */
export async function myChats(ctx) {
  const user = requireUser(ctx);
  const rows = all(
    `SELECT v.id AS venue_id, v.name AS venue_name, v.photo_url, r.night_date,
            ch.id AS chat_id, ch.archived_at,
            (SELECT COUNT(*) FROM chat_messages m
              WHERE m.chat_id = ch.id AND m.moderation_status <> 'removed') AS message_count,
            (SELECT m.body FROM chat_messages m
              WHERE m.chat_id = ch.id AND m.moderation_status <> 'removed'
              ORDER BY m.id DESC LIMIT 1) AS last_message,
            (SELECT m.created_at FROM chat_messages m
              WHERE m.chat_id = ch.id ORDER BY m.id DESC LIMIT 1) AS last_message_at
       FROM rsvps r
       JOIN venues v ON v.id = r.venue_id
       LEFT JOIN chats ch ON ch.venue_id = v.id AND ch.night_date = r.night_date
      WHERE r.user_id = :uid AND r.status = 'going' AND r.night_date >= :cutoff
      ORDER BY r.night_date ASC, v.name ASC`,
    { uid: user.id, cutoff: pastCutoff() },
  );

  return {
    chats: rows.map((row) => ({
      venue_id: row.venue_id,
      venue_name: row.venue_name,
      photo_url: row.photo_url,
      night_date: row.night_date,
      label: nightLabel(row.night_date),
      archived: isArchived(row.night_date, row.archived_at),
      going: venueCount(row.venue_id, row.night_date),
      message_count: row.message_count || 0,
      last_message: row.last_message,
      last_message_at: row.last_message_at,
    })),
  };
}

/** GET /api/chats/:venueId/:night/messages */
export async function listMessages(ctx) {
  const user = requireUser(ctx);
  const { venue, night } = resolveRoom(ctx);
  assertRoomAccess(user, venue.id, night);

  const chat = ensureChatRoom(venue.id, night);
  const before = Number(ctx.query.before) || Number.MAX_SAFE_INTEGER;
  const blocked = blockedIdsFor(user.id);

  const rows = all(
    `SELECT m.*, u.first_name, u.profile_photo_url, v.name AS venue_name
       FROM chat_messages m
       LEFT JOIN users u ON u.id = m.user_id
       JOIN chats ch ON ch.id = m.chat_id
       JOIN venues v ON v.id = ch.venue_id
      WHERE m.chat_id = :cid AND m.id < :before
      ORDER BY m.id DESC LIMIT 50`,
    { cid: chat.id, before },
  );

  const messages = rows
    .filter((m) => !(m.user_id && blocked.has(m.user_id)))
    .reverse()
    .map((m) => serializeMessage(m, user));

  return {
    venue: { id: venue.id, name: venue.name },
    night_date: night,
    label: nightLabel(night),
    archived: isArchived(night, chat.archived_at),
    going: venueCount(venue.id, night),
    messages,
    has_more: rows.length === 50,
  };
}

/** POST /api/chats/:venueId/:night/messages */
export async function postMessage(ctx) {
  const user = requireVerifiedUser(ctx);
  const { venue, night } = resolveRoom(ctx);
  const asVenue = ctx.body?.as_venue === true;

  if (asVenue) assertVenueAnnouncer(user, venue, night);
  else assertRoomAccess(user, venue.id, night);

  const input = validate(ctx.body, {
    body: { type: 'string', required: true, min: 1, max: MAX_BODY_CHARS },
  });

  const chat = ensureChatRoom(venue.id, night);
  if (isArchived(night, chat.archived_at)) throw forbidden('That night is over — the room is read-only.');

  const moderation = screenForSpam(user.id, input.body) ? 'flagged' : 'visible';
  const at = now();
  const result = run(
    `INSERT INTO chat_messages (chat_id, user_id, kind, body, moderation_status, created_at)
     VALUES (:cid, :uid, :kind, :body, :status, :at)`,
    { cid: chat.id, uid: user.id, kind: asVenue ? 'venue' : 'user', body: input.body, status: moderation, at },
  );

  const row = get(
    `SELECT m.*, u.first_name, u.profile_photo_url, v.name AS venue_name
       FROM chat_messages m
       LEFT JOIN users u ON u.id = m.user_id
       JOIN chats ch ON ch.id = m.chat_id
       JOIN venues v ON v.id = ch.venue_id
      WHERE m.id = :id`,
    { id: Number(result.lastInsertRowid) },
  );
  // Two audiences, two answers for `is_mine`: the sender gets an accurate one
  // in their response; the broadcast below goes to everyone, so recipients
  // decide for themselves by comparing author id.
  const payload = serializeMessage(row, user);
  const broadcast = serializeMessage(row, null);

  // The block filter runs at fan-out time, so it holds for messages already
  // in flight — not just for history.
  publish(T.chat(venue.id, night), 'chat_message', { ...broadcast, venue_id: venue.id, night_date: night },
    (client) => !client.blocked?.has(user.id));

  if (asVenue) {
    const attendees = all(
      `SELECT user_id FROM rsvps WHERE venue_id = :vid AND night_date = :night AND status = 'going' AND user_id <> :uid`,
      { vid: venue.id, night, uid: user.id },
    ).map((r) => r.user_id);
    emit({
      type: 'chat_activity',
      userIds: attendees,
      title: `📢 ${venue.name}`,
      body: input.body.slice(0, 120),
      data: { chat: true },
      venueId: venue.id,
      nightDate: night,
    });
  }

  return { status: 201, body: { message: payload } };
}

/** POST /api/messages/:id/reactions — toggle. */
export async function toggleReaction(ctx) {
  const user = requireVerifiedUser(ctx);
  const input = validate(ctx.body, {
    emoji: { type: 'string', required: true, min: 1, max: 8 },
  });

  const message = get(
    `SELECT m.*, ch.venue_id, ch.night_date FROM chat_messages m
       JOIN chats ch ON ch.id = m.chat_id WHERE m.id = :id`,
    { id: Number(ctx.params.id) || 0 },
  );
  if (!message) throw notFound('That message does not exist.');
  assertRoomAccess(user, message.venue_id, message.night_date);

  const existing = get(
    `SELECT 1 AS ok FROM message_reactions WHERE message_id = :mid AND user_id = :uid AND emoji = :e`,
    { mid: message.id, uid: user.id, e: input.emoji },
  );

  if (existing) {
    run(`DELETE FROM message_reactions WHERE message_id = :mid AND user_id = :uid AND emoji = :e`,
      { mid: message.id, uid: user.id, e: input.emoji });
  } else {
    run(`INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (:mid, :uid, :e, :at)`,
      { mid: message.id, uid: user.id, e: input.emoji, at: now() });
  }

  const reactions = all(
    `SELECT emoji, COUNT(*) AS count FROM message_reactions WHERE message_id = :mid GROUP BY emoji`,
    { mid: message.id },
  );
  publish(T.chat(message.venue_id, message.night_date), 'reaction', { message_id: message.id, reactions });
  return { message_id: message.id, reactions, added: !existing };
}

// ── access control ────────────────────────────────────────────────────────

/** An active `going` RSVP is the key to the room. Nothing else opens it. */
export function hasRoomAccess(userId, venueId, nightDate) {
  return Boolean(get(
    `SELECT 1 AS ok FROM rsvps
      WHERE user_id = :uid AND venue_id = :vid AND night_date = :night AND status = 'going'`,
    { uid: userId, vid: venueId, night: nightDate },
  ));
}

function assertRoomAccess(user, venueId, nightDate) {
  if (user.role === 'PLATFORM_ADMIN') return;
  if (!hasRoomAccess(user.id, venueId, nightDate)) {
    throw forbidden("Tap I'm Going to join this room.");
  }
}

function assertVenueAnnouncer(user, venue, night) {
  if (user.role === 'PLATFORM_ADMIN') return;
  const isAdmin = get(`SELECT 1 AS ok FROM venue_admins WHERE venue_id = :vid AND user_id = :uid`,
    { vid: venue.id, uid: user.id });
  if (!isAdmin) throw forbidden('Only this venue can post announcements.');
  if (venue.verification_status !== 'verified') throw forbidden('Announcements require a verified venue.');

  const posted = get(
    `SELECT COUNT(*) AS n FROM chat_messages m JOIN chats ch ON ch.id = m.chat_id
      WHERE ch.venue_id = :vid AND ch.night_date = :night AND m.kind = 'venue'`,
    { vid: venue.id, night },
  )?.n ?? 0;
  if (posted >= 2) throw forbidden('Venues get 2 announcements per night.');
}

function resolveRoom(ctx) {
  const night = ctx.params.night;
  if (!isValidNightDate(night)) throw badRequest('Invalid night.', { night: 'Use YYYY-MM-DD.' });
  const venue = get(`SELECT * FROM venues WHERE id = :id`, { id: Number(ctx.params.venueId) || 0 });
  if (!venue) throw notFound('That venue does not exist.');
  return { venue, night };
}

/** Rooms close at 4 AM local, which is when the night itself ends. */
function isArchived(nightDate, archivedAt) {
  if (archivedAt) return true;
  return nightDate < nightDateFor();
}

function pastCutoff() {
  return new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Conservative spam heuristics: these flag for review, they never auto-remove.
 * See docs/07-moderation.md#automated-spam-detection-mvp-heuristics.
 */
function screenForSpam(userId, body) {
  const urls = (body.match(/https?:\/\//g) || []).length;
  if (urls > 2) return true;

  const repeats = get(
    `SELECT COUNT(DISTINCT ch.id) AS rooms
       FROM chat_messages m JOIN chats ch ON ch.id = m.chat_id
      WHERE m.user_id = :uid AND m.body = :body AND m.created_at >= :since`,
    { uid: userId, body, since: minutesAgo(10) },
  )?.rooms ?? 0;
  return repeats >= 2;
}
