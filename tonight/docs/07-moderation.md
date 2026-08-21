# Moderation & Safety Architecture

The product puts strangers in a chat room together and tells them where each
other will be tonight. Safety is not a feature bolted on after launch; the
following ships with the MVP.

## The location guarantee

The platform communicates **intent**, never position.

> "Connor is going to Mavericks tonight" ✓
> "Connor is at 32.7987, -117.2545 right now" ✗

GPS is read **once**, at onboarding, and only to pick a neighborhood. The
coordinate is never stored on the user row, never transmitted to another user,
and never returned by any API. There is no background location, no check-in
radius, and no live map of people in the MVP.

## Layers

```
1. Prevention   contact verification · 21+ gate · rate limits · input validation
2. Consent      privacy defaults · block · RSVP-gated chat · People Going opt-out
3. Detection    report flows · spam heuristics · velocity anomaly checks
4. Response     admin queue · remove / suspend / ban / venue suspension
5. Record       moderation_actions audit log · reporter follow-up
```

## Reporting

`POST /api/reports` with `target_type ∈ {user, message, venue}`.

Reasons: `harassment`, `spam`, `impersonation`, `underage`, `violence`,
`sexual_content`, `false_information`, `other` (+ free-text details).

Reports enter `GET /api/admin/reports` ordered by severity then age.
Severity mapping: `violence` and `underage` are P0 (target < 1 hour);
`harassment`, `impersonation`, `sexual_content` are P1 (< 12 hours); the rest
are P2 (< 48 hours). Three open reports against the same target from distinct
reporters auto-escalate its queue position.

## Blocking

`POST /api/blocks` is unilateral and immediate, and applies **both directions**:

- Neither user appears in the other's People Going list.
- Neither user's chat messages are delivered to the other, in history or live.
- Neither can open the other's profile or send a direct message.
- Blocking is silent — the blocked user is not notified.

Filtering happens in the serializer and in the realtime fan-out, so it holds for
messages already in flight.

## Chat controls

| Control | Implementation |
| --- | --- |
| Entry gate | an active `going` RSVP for that venue+night, re-checked on every read and write |
| Ephemerality | rooms archive when the night closes (4 AM local); archived = read-only |
| Rate limit | 10 messages / 30 s per user, plus a 1,000-character cap |
| Link/spam heuristic | > 2 URLs, or the same body posted to 3+ rooms in 10 minutes, auto-flags the message for review without removing it |
| Soft removal | `moderation_status = 'removed'` — reversible, auditable, and the row survives for the safety record |
| Venue announcements | posted with `kind='venue'`, visually distinct, capped at 2 per night |

## Automated spam detection (MVP heuristics)

Deliberately conservative — these **flag**, they do not auto-ban:
1. Same message body posted to ≥ 3 rooms within 10 minutes.
2. Account under 24 hours old sending > 20 messages.
3. RSVP velocity anomaly: > 15 RSVPs from one account in 10 minutes, or a
   venue's count jumping by more than 40 from a single /24 subnet in an hour
   (the venue self-inflation case).
4. Repeated reports from distinct reporters inside an hour.

Every flag produces an admin-queue item with the evidence attached. A human
makes the call.

## Enforcement ladder

| Action | Effect | Reversible |
| --- | --- | --- |
| Dismiss | report closed, no action | — |
| Remove content | message hidden from everyone | yes |
| Warn | notification to the user, record kept | — |
| Suspend | read-only until `suspended_until`; no RSVP, chat, or reports | auto-expires |
| Ban | all sessions revoked, RSVPs withdrawn, account 403 | admin only |
| Venue suspension | hidden from feed/search, promotions off, notifications off | yes |

The reporter is notified when their report is resolved, without being told which
specific action was taken against the other account.

## Admin accountability

Every admin decision writes `moderation_actions(admin_user_id, action,
target_type, target_id, reason, created_at)`. Admin accounts cannot be created
through the API — only by a database-level bootstrap — and no admin can act on
their own reports.

## Policy documents

Terms of Service, Privacy Policy, and Community Guidelines are linked from
onboarding and from the profile screen, and acceptance is timestamped on the
user row. The guidelines are written in the same plain language as the product:
be real about who you are, don't harass anyone, don't spam the room, 21+ only,
what happens in the room stays in the room.
