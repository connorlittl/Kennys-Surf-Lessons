// GET /api/stream — the live channel.
//
// Topics are authorised at connect time: a client cannot subscribe to a chat
// room it has no RSVP for, or to another user's notification topic.
import { subscribe, T } from '../realtime.js';
import { blockedIdsFor } from '../serialize.js';
import { hasRoomAccess } from './chat.js';
import { get } from '../db.js';
import { badRequest } from '../lib/errors.js';

const MAX_TOPICS = 25;

export async function stream(ctx) {
  const requested = (ctx.query.topics || '').split(',').map((t) => t.trim()).filter(Boolean);
  if (requested.length > MAX_TOPICS) throw badRequest(`At most ${MAX_TOPICS} topics.`);

  const allowed = requested.filter((topic) => isAuthorised(topic, ctx.user));

  // The user's own notification topic is implicit — never make the client ask.
  if (ctx.user) allowed.push(T.user(ctx.user.id));

  const client = subscribe(ctx.res, [...new Set(allowed)]);
  // Snapshotted at connect so the fan-out filter is a set lookup, not a query.
  client.blocked = blockedIdsFor(ctx.user?.id);
  client.userId = ctx.user?.id ?? null;
  return undefined; // handler owns the socket
}

function isAuthorised(topic, user) {
  const [kind, a, b] = topic.split(':');
  switch (kind) {
    case 'neighborhood':
      return Boolean(get(`SELECT 1 AS ok FROM neighborhoods WHERE id = :id`, { id: Number(a) || 0 }));
    case 'venue':
      return Boolean(get(`SELECT 1 AS ok FROM venues WHERE id = :id`, { id: Number(a) || 0 }));
    case 'chat':
      // The same RSVP gate as the REST endpoint — a chat topic is never public.
      if (!user) return false;
      if (user.role === 'PLATFORM_ADMIN') return true;
      return hasRoomAccess(user.id, Number(a) || 0, b);
    case 'user':
      return Boolean(user && Number(a) === user.id);
    default:
      return false;
  }
}
