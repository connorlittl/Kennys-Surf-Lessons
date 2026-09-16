// Platform administration: verification queue, moderation queue, enforcement,
// analytics. Every decision writes a moderation_actions row.
import { all, get, run, transaction } from '../db.js';
import { validate } from '../lib/validate.js';
import { now, nightDateFor, minutesAgo } from '../lib/time.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireAdmin, revokeAllSessions } from '../auth.js';
import { emit } from '../notifications.js';
import { rankVenues } from '../ranking.js';

export async function overview(ctx) {
  requireAdmin(ctx);
  const night = ctx.query.night || nightDateFor();
  const dayAgo = minutesAgo(24 * 60);
  const weekAgo = minutesAgo(7 * 24 * 60);

  const scalar = (sql, params = {}) => get(sql, params)?.n ?? 0;

  return {
    night_date: night,
    users: {
      total: scalar(`SELECT COUNT(*) AS n FROM users`),
      new_24h: scalar(`SELECT COUNT(*) AS n FROM users WHERE created_at >= :since`, { since: dayAgo }),
      suspended: scalar(`SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'`),
      banned: scalar(`SELECT COUNT(*) AS n FROM users WHERE status = 'banned'`),
      // The north-star metric (docs/00-product-requirements.md §3).
      weekly_active_rsvps: scalar(
        `SELECT COUNT(DISTINCT user_id) AS n FROM rsvps WHERE status = 'going' AND created_at >= :since`,
        { since: weekAgo },
      ),
    },
    rsvps: {
      // Headcount is what a venue plans against; parties is what the platform
      // actually has accounts for. Both are reported, never conflated.
      tonight: scalar(
        `SELECT COALESCE(SUM(1 + guests), 0) AS n FROM rsvps WHERE night_date = :night AND status = 'going'`,
        { night },
      ),
      parties_tonight: scalar(
        `SELECT COUNT(*) AS n FROM rsvps WHERE night_date = :night AND status = 'going'`, { night },
      ),
      last_24h: scalar(`SELECT COUNT(*) AS n FROM rsvps WHERE created_at >= :since`, { since: dayAgo }),
      per_active_user: rsvpsPerActiveUser(weekAgo),
    },
    venues: {
      total: scalar(`SELECT COUNT(*) AS n FROM venues`),
      verified: scalar(`SELECT COUNT(*) AS n FROM venues WHERE verification_status = 'verified'`),
      active_tonight: scalar(
        `SELECT COUNT(DISTINCT venue_id) AS n FROM rsvps WHERE night_date = :night AND status = 'going'`,
        { night },
      ),
      suspended: scalar(`SELECT COUNT(*) AS n FROM venues WHERE status = 'suspended'`),
    },
    engagement: {
      messages_24h: scalar(`SELECT COUNT(*) AS n FROM chat_messages WHERE created_at >= :since`, { since: dayAgo }),
      chat_participants_24h: scalar(
        `SELECT COUNT(DISTINCT user_id) AS n FROM chat_messages WHERE created_at >= :since`, { since: dayAgo },
      ),
      active_promotions: scalar(`SELECT COUNT(*) AS n FROM promotions WHERE active = 1 AND ends_at >= :now`, { now: now() }),
    },
    queues: {
      open_reports: scalar(`SELECT COUNT(*) AS n FROM reports WHERE status = 'open'`),
      pending_claims: scalar(`SELECT COUNT(*) AS n FROM venue_claims WHERE status = 'pending'`),
    },
    markets: all(
      `SELECT n.name AS neighborhood, c.name AS city,
              COALESCE(SUM(CASE WHEN r.id IS NULL THEN 0 ELSE 1 + r.guests END), 0) AS going
         FROM neighborhoods n
         JOIN cities c ON c.id = n.city_id
         LEFT JOIN venues v ON v.neighborhood_id = n.id
         LEFT JOIN rsvps r ON r.venue_id = v.id AND r.night_date = :night AND r.status = 'going'
        GROUP BY n.id ORDER BY going DESC LIMIT 10`,
      { night },
    ),
    top_venues: rankVenues({ neighborhoodId: null, nightDate: night, limit: 10 })
      .map((v) => ({ name: v.name, going: v.going, neighborhood: v.neighborhood })),
  };
}

export async function listClaims(ctx) {
  requireAdmin(ctx);
  const status = ctx.query.status || 'pending';
  const rows = all(
    `SELECT c.*, v.name AS venue_name, u.first_name AS claimant_name, u.email AS claimant_email,
            u.created_at AS claimant_since,
            (SELECT COUNT(*) FROM reports r WHERE r.target_type = 'user' AND r.target_id = u.id) AS claimant_reports
       FROM venue_claims c
       LEFT JOIN venues v ON v.id = c.venue_id
       JOIN users u ON u.id = c.submitted_by
      WHERE c.status = :status
      ORDER BY c.created_at ASC`,
    { status },
  );
  return { claims: rows };
}

export async function decideClaim(ctx) {
  const admin = requireAdmin(ctx);
  const claimId = Number(ctx.params.id) || 0;
  const input = validate(ctx.body, {
    decision: { type: 'enum', values: ['approve', 'reject', 'request_info'], required: true },
    notes: { type: 'string', max: 1000 },
  });

  const claim = get(`SELECT * FROM venue_claims WHERE id = :id`, { id: claimId });
  if (!claim) throw notFound('No such claim.');
  if (claim.status === 'approved') throw badRequest('That claim is already approved.');

  const at = now();
  const statusMap = { approve: 'approved', reject: 'rejected', request_info: 'info_requested' };

  transaction(() => {
    run(`UPDATE venue_claims SET status = :s, admin_notes = :notes, reviewed_by = :admin, reviewed_at = :at WHERE id = :id`,
      { s: statusMap[input.decision], notes: input.notes ?? null, admin: admin.id, at, id: claimId });

    if (input.decision === 'approve' && claim.venue_id) {
      run(`UPDATE venues SET verification_status = 'verified', owner_user_id = :uid WHERE id = :vid`,
        { uid: claim.submitted_by, vid: claim.venue_id });
      run(`INSERT OR IGNORE INTO venue_admins (venue_id, user_id, role, created_at) VALUES (:vid, :uid, 'owner', :at)`,
        { vid: claim.venue_id, uid: claim.submitted_by, at });
      // Role is raised, never lowered here — a PLATFORM_ADMIN stays one.
      run(`UPDATE users SET role = 'VENUE_ADMIN', updated_at = :at WHERE id = :uid AND role = 'USER'`,
        { at, uid: claim.submitted_by });
    }
    if (input.decision === 'reject' && claim.venue_id) {
      run(`UPDATE venues SET verification_status = 'unclaimed' WHERE id = :vid AND verification_status = 'pending'`,
        { vid: claim.venue_id });
    }
    if (input.decision === 'request_info' && claim.venue_id) {
      run(`UPDATE venues SET verification_status = 'info_requested' WHERE id = :vid`, { vid: claim.venue_id });
    }

    logAction(admin.id, `claim_${input.decision}`, 'venue_claim', claimId, input.notes);
  });

  const messages = {
    approve: { title: '✅ Your venue is verified', body: 'Your dashboard and promotion tools are live.' },
    reject: { title: 'Your venue claim was not approved', body: input.notes || 'Reply to this notification to appeal.' },
    request_info: { title: 'We need a bit more on your claim', body: input.notes || 'Check your claim for details.' },
  };
  emit({ type: 'venue_claim_update', userIds: [claim.submitted_by], ...messages[input.decision], data: { claim_id: claimId } });

  return { claim: get(`SELECT * FROM venue_claims WHERE id = :id`, { id: claimId }) };
}

export async function listReports(ctx) {
  requireAdmin(ctx);
  const status = ctx.query.status || 'open';
  const rows = all(
    `SELECT r.*, u.first_name AS reporter_name,
            (SELECT COUNT(*) FROM reports d
              WHERE d.target_type = r.target_type AND d.target_id = r.target_id AND d.status = 'open') AS report_count
       FROM reports r JOIN users u ON u.id = r.reporter_id
      WHERE r.status = :status
      ORDER BY CASE r.severity WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 ELSE 2 END,
               report_count DESC, r.created_at ASC
      LIMIT 100`,
    { status },
  );

  return {
    reports: rows.map((r) => ({
      ...r,
      target_preview: previewTarget(r.target_type, r.target_id),
    })),
  };
}

const DECISIONS = ['dismiss', 'remove_content', 'warn', 'suspend_user', 'ban_user', 'suspend_venue'];

export async function decideReport(ctx) {
  const admin = requireAdmin(ctx);
  const reportId = Number(ctx.params.id) || 0;
  const input = validate(ctx.body, {
    decision: { type: 'enum', values: DECISIONS, required: true },
    notes: { type: 'string', max: 1000 },
    suspend_days: { type: 'int', min: 1, max: 365, default: 7 },
  });

  const report = get(`SELECT * FROM reports WHERE id = :id`, { id: reportId });
  if (!report) throw notFound('No such report.');
  if (report.status !== 'open') throw badRequest('That report is already resolved.');
  // No admin adjudicates their own report.
  if (report.reporter_id === admin.id) throw badRequest('You cannot decide a report you filed.');

  const at = now();

  transaction(() => {
    switch (input.decision) {
      case 'remove_content': {
        if (report.target_type !== 'message') throw badRequest('That target has no content to remove.');
        run(`UPDATE chat_messages SET moderation_status = 'removed' WHERE id = :id`, { id: report.target_id });
        break;
      }
      case 'warn': {
        emit({
          type: 'moderation', userIds: [subjectUserId(report)],
          title: '⚠️ A warning about your activity',
          body: input.notes || 'Content you posted was reported. Review the community guidelines.',
        });
        break;
      }
      case 'suspend_user': {
        const until = new Date(Date.now() + input.suspend_days * 86_400_000).toISOString();
        run(`UPDATE users SET status = 'suspended', suspended_until = :until, updated_at = :at WHERE id = :id`,
          { until, at, id: subjectUserId(report) });
        emit({
          type: 'moderation', userIds: [subjectUserId(report)],
          title: '⛔ Your account is suspended',
          body: `You can browse but not post until ${until.slice(0, 10)}.`,
        });
        break;
      }
      case 'ban_user': {
        const uid = subjectUserId(report);
        run(`UPDATE users SET status = 'banned', updated_at = :at WHERE id = :id`, { at, id: uid });
        // A ban that leaves the counts inflated is not a ban.
        run(`UPDATE rsvps SET status = 'not_going', updated_at = :at WHERE user_id = :id AND status = 'going'`,
          { at, id: uid });
        revokeAllSessions(uid);
        break;
      }
      case 'suspend_venue': {
        if (report.target_type !== 'venue') throw badRequest('That target is not a venue.');
        run(`UPDATE venues SET status = 'suspended' WHERE id = :id`, { id: report.target_id });
        run(`UPDATE promotions SET active = 0 WHERE venue_id = :id`, { id: report.target_id });
        break;
      }
      default:
        break;
    }

    run(`UPDATE reports SET status = :s, admin_notes = :notes, resolved_by = :admin, resolved_at = :at WHERE id = :id`,
      { s: input.decision === 'dismiss' ? 'dismissed' : 'resolved', notes: input.notes ?? null, admin: admin.id, at, id: reportId });

    logAction(admin.id, input.decision, report.target_type, report.target_id, input.notes);
  });

  // The reporter learns their report was handled, never what was done to whom.
  emit({
    type: 'moderation', userIds: [report.reporter_id],
    title: 'We reviewed your report',
    body: 'Thanks for flagging it. We took a look and acted where needed.',
    data: { report_id: reportId },
  });

  return { report: get(`SELECT * FROM reports WHERE id = :id`, { id: reportId }) };
}

export async function listUsers(ctx) {
  requireAdmin(ctx);
  const q = `%${(ctx.query.q || '').toLowerCase()}%`;
  const rows = all(
    `SELECT u.id, u.first_name, u.email, u.phone, u.role, u.status, u.suspended_until, u.created_at,
            (SELECT COUNT(*) FROM rsvps r WHERE r.user_id = u.id AND r.status = 'going') AS rsvp_count,
            (SELECT COUNT(*) FROM reports rp WHERE rp.target_type = 'user' AND rp.target_id = u.id) AS reports_against
       FROM users u
      WHERE (:q = '%%' OR lower(u.first_name) LIKE :q OR lower(u.email) LIKE :q)
      ORDER BY u.created_at DESC LIMIT 100`,
    { q },
  );
  return { users: rows };
}

export async function setUserStatus(ctx) {
  const admin = requireAdmin(ctx);
  const userId = Number(ctx.params.id) || 0;
  const input = validate(ctx.body, {
    status: { type: 'enum', values: ['active', 'suspended', 'banned'], required: true },
    suspend_days: { type: 'int', min: 1, max: 365, default: 7 },
    reason: { type: 'string', max: 500 },
  });

  const target = get(`SELECT * FROM users WHERE id = :id`, { id: userId });
  if (!target) throw notFound('No such user.');
  if (target.id === admin.id) throw badRequest('You cannot change your own status.');

  const at = now();
  const until = input.status === 'suspended'
    ? new Date(Date.now() + input.suspend_days * 86_400_000).toISOString() : null;

  transaction(() => {
    run(`UPDATE users SET status = :s, suspended_until = :until, updated_at = :at WHERE id = :id`,
      { s: input.status, until, at, id: userId });
    if (input.status === 'banned') {
      run(`UPDATE rsvps SET status = 'not_going', updated_at = :at WHERE user_id = :id AND status = 'going'`,
        { at, id: userId });
      revokeAllSessions(userId);
    }
    logAction(admin.id, `user_${input.status}`, 'user', userId, input.reason);
  });

  return { user: { id: userId, status: input.status, suspended_until: until } };
}

export async function setVenueStatus(ctx) {
  const admin = requireAdmin(ctx);
  const venueId = Number(ctx.params.id) || 0;
  const input = validate(ctx.body, {
    status: { type: 'enum', values: ['active', 'suspended'], required: true },
    reason: { type: 'string', max: 500 },
  });

  if (!get(`SELECT 1 AS ok FROM venues WHERE id = :id`, { id: venueId })) throw notFound('No such venue.');

  transaction(() => {
    run(`UPDATE venues SET status = :s WHERE id = :id`, { s: input.status, id: venueId });
    if (input.status === 'suspended') {
      // Existing RSVPs survive so the decision stays reversible.
      run(`UPDATE promotions SET active = 0 WHERE venue_id = :id`, { id: venueId });
    }
    logAction(admin.id, `venue_${input.status}`, 'venue', venueId, input.reason);
  });

  return { venue: { id: venueId, status: input.status } };
}

export async function auditLog(ctx) {
  requireAdmin(ctx);
  return {
    actions: all(
      `SELECT m.*, u.first_name AS admin_name FROM moderation_actions m
         JOIN users u ON u.id = m.admin_user_id
        ORDER BY m.created_at DESC LIMIT 100`,
    ),
  };
}

function logAction(adminId, action, targetType, targetId, reason) {
  run(
    `INSERT INTO moderation_actions (admin_user_id, action, target_type, target_id, reason, created_at)
     VALUES (:admin, :action, :type, :tid, :reason, :at)`,
    { admin: adminId, action, type: targetType, tid: targetId, reason: reason ?? null, at: now() },
  );
}

/** The user an enforcement action lands on, given the report's target. */
function subjectUserId(report) {
  if (report.target_type === 'user') return report.target_id;
  if (report.target_type === 'message') {
    return get(`SELECT user_id FROM chat_messages WHERE id = :id`, { id: report.target_id })?.user_id;
  }
  return get(`SELECT owner_user_id FROM venues WHERE id = :id`, { id: report.target_id })?.owner_user_id;
}

function previewTarget(type, id) {
  if (type === 'message') {
    const m = get(
      `SELECT m.body, m.moderation_status, u.first_name, v.name AS venue_name
         FROM chat_messages m
         LEFT JOIN users u ON u.id = m.user_id
         JOIN chats ch ON ch.id = m.chat_id
         JOIN venues v ON v.id = ch.venue_id
        WHERE m.id = :id`, { id });
    return m ? { kind: 'message', body: m.body, author: m.first_name, venue: m.venue_name, status: m.moderation_status } : null;
  }
  if (type === 'user') {
    const u = get(`SELECT first_name, status, created_at FROM users WHERE id = :id`, { id });
    return u ? { kind: 'user', ...u } : null;
  }
  const v = get(`SELECT name, status, verification_status FROM venues WHERE id = :id`, { id });
  return v ? { kind: 'venue', ...v } : null;
}

function rsvpsPerActiveUser(since) {
  const row = get(
    `SELECT COUNT(*) AS rsvps, COUNT(DISTINCT user_id) AS users
       FROM rsvps WHERE status = 'going' AND created_at >= :since`,
    { since },
  );
  if (!row || !row.users) return 0;
  return Math.round((row.rsvps / row.users) * 100) / 100;
}
