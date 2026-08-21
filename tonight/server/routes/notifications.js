import { all, get, run } from '../db.js';
import { validate } from '../lib/validate.js';
import { now } from '../lib/time.js';
import { requireUser } from '../auth.js';
import { serializeNotification } from '../serialize.js';
import { unreadCount } from '../notifications.js';

export async function list(ctx) {
  const user = requireUser(ctx);
  const rows = all(
    `SELECT * FROM notifications WHERE user_id = :uid ORDER BY created_at DESC, id DESC LIMIT 50`,
    { uid: user.id },
  );
  return { notifications: rows.map(serializeNotification), unread: unreadCount(user.id) };
}

export async function markRead(ctx) {
  const user = requireUser(ctx);
  const input = validate(ctx.body, {
    ids: { type: 'array', max: 200 },
    all: { type: 'bool', default: false },
  });

  if (input.all) {
    run(`UPDATE notifications SET read_at = :at WHERE user_id = :uid AND read_at IS NULL`,
      { at: now(), uid: user.id });
  } else {
    for (const id of (input.ids || []).map(Number).filter(Number.isInteger)) {
      run(`UPDATE notifications SET read_at = :at WHERE id = :id AND user_id = :uid AND read_at IS NULL`,
        { at: now(), id, uid: user.id });
    }
  }
  return { unread: unreadCount(user.id) };
}

/** Web Push / APNs token registration. The transport adapter reads this table. */
export async function subscribePush(ctx) {
  const user = requireUser(ctx);
  const input = validate(ctx.body, {
    endpoint: { type: 'string', required: true, max: 500 },
    platform: { type: 'enum', values: ['web', 'ios', 'android'], default: 'web' },
    keys: { type: 'string', max: 1000 },
  });

  const existing = get(`SELECT id FROM push_subscriptions WHERE endpoint = :e`, { e: input.endpoint });
  if (existing) {
    run(`UPDATE push_subscriptions SET user_id = :uid, platform = :p, keys_json = :k WHERE id = :id`,
      { uid: user.id, p: input.platform, k: input.keys ?? null, id: existing.id });
  } else {
    run(`INSERT INTO push_subscriptions (user_id, platform, endpoint, keys_json, created_at)
         VALUES (:uid, :p, :e, :k, :at)`,
      { uid: user.id, p: input.platform, e: input.endpoint, k: input.keys ?? null, at: now() });
  }
  return { status: 201, body: { subscribed: true } };
}
