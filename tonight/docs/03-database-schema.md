# Database Schema

Canonical DDL lives in [`../server/schema.sql`](../server/schema.sql) and is
applied on boot. This document explains the shape and the reasoning.

## Migrations

`schema.sql` is applied on every boot with `CREATE TABLE IF NOT EXISTS`, which
covers new installs but never alters a table that already exists. `migrate()` in
`server/db.js` carries the additive column changes for databases already on
disk; each entry checks `PRAGMA table_info` first, so running it repeatedly is
safe.

## Engine choice

MVP runs on **SQLite** (`node:sqlite`, WAL mode) — a single neighborhood's
traffic is a few hundred writes an hour, and zero-dependency embedded SQL keeps
the whole stack runnable from a clone. Every query is written in portable SQL
and the data layer is isolated in `server/db.js`, so the migration to Postgres
(Supabase or RDS) at multi-city scale is a connection-string and dialect change,
not a rewrite. See [`04-api-architecture.md`](04-api-architecture.md#scaling-path)
for the trigger conditions.

## Geographic hierarchy

Nothing hard-codes Pacific Beach. Venues hang off neighborhoods, which hang off
cities → regions → countries. Adding Austin is inserting rows.

```
countries → regions → cities → neighborhoods → venues
```

## Entity relationships

```mermaid
erDiagram
    countries ||--o{ regions : has
    regions ||--o{ cities : has
    cities ||--o{ neighborhoods : has
    neighborhoods ||--o{ venues : contains
    users ||--|| privacy_settings : has
    users ||--o{ user_interests : has
    users ||--o{ sessions : has
    users ||--o{ rsvps : makes
    users ||--o{ notifications : receives
    users ||--o{ user_blocks : blocks
    users ||--o{ follows : follows
    users ||--o{ reports : files
    users ||--o{ push_subscriptions : registers
    venues ||--o{ rsvps : receives
    venues ||--o{ chats : has
    venues ||--o{ promotions : publishes
    venues ||--o{ venue_events : schedules
    venues ||--o{ venue_admins : managed_by
    venues ||--o{ venue_claims : claimed_by
    chats ||--o{ chat_messages : contains
    chat_messages ||--o{ message_reactions : has
    promotions ||--o{ promotion_views : logs
    users ||--o{ moderation_actions : subject_of
```

## Table notes

### `users`
Stores only what the product needs: first name, one contact channel, DOB (for
the 21+ gate and the displayed age), optional gender/bio. No last name, no
address, no live location — ever. `role` is one of `USER`, `VENUE_ADMIN`,
`PLATFORM_ADMIN`. `status` is `active | suspended | banned`; `suspended_until`
carries the expiry so suspensions self-clear.

Passwords are scrypt (N=16384, r=8, p=1) with a per-user 16-byte salt. Only
`password_hash` and `password_salt` are stored; the plaintext never leaves the
request handler.

### `privacy_settings`
One row per user, created with the account so there is never an "unset" state:

| Column | Values | Default |
| --- | --- | --- |
| `profile_visibility` | `everyone` / `attendees` / `nobody` | `attendees` |
| `show_in_people_going` | 0/1 | 1 |
| `rsvp_visibility` | `everyone` / `friends` / `nobody` | `everyone` |
| `who_can_message` | `everyone` / `attendees` / `nobody` | `attendees` |
| `notify_*` | 0/1 per category | 1 (promotions default 0) |

Defaults are deliberately conservative: a new user is visible to people going
to the same bar on the same night, not to the whole city.

### `rsvps`
The heart of the system.

```sql
UNIQUE (user_id, venue_id, night_date)
```

`night_date` is a `YYYY-MM-DD` string in the **venue's local timezone**, and a
"night" runs 4 AM → 4 AM (see `nightDateFor()` in `server/lib/time.js`), so a
2 AM Saturday message still belongs to Friday night. Status is `going` or
`not_going`; cancelling flips the status instead of deleting, preserving the
audit trail and letting the venue dashboard show churn. Counts always filter on
`status='going'`.

**A row is a party, not a person.** `guests` is how many people the user is
bringing, so the row contributes `1 + guests` to a venue's count. Every number
the product shows — feed, venue page, leaderboard, dashboard, admin — is that
**headcount**, because a bar plans against bodies arriving, not against how many
of them installed the app. `parties` (the row count) is reported alongside it on
the venue dashboard: 180 groups totalling 327 people is a different night from
327 solo arrivals, and a venue needs to tell them apart.

`guests` is self-reported and unverifiable, so it is **capped at 5**
(`MAX_GUESTS`). "5+" in the UI stores `guests = 5` with `guests_plus = 1`; the
label reads "5+" but the count never credits more than 6 people to one account.
That bound is the entire defence against a single user inflating a venue.

**One venue per night.** "Where are you going tonight" has one answer, so
RSVPing somewhere new flips the previous venue's row to `not_going` in the same
transaction and both counts are broadcast. The `UNIQUE` index prevents a double
tap becoming two parties at one venue; this rule prevents one account sitting in
three venues' counts at once. Different nights are independent — the limit is
per night, not per user.

The north-star metric (weekly active RSVPs) counts **distinct users**, so it is
unaffected by party sizes.

### `chats` / `chat_messages`
One chat row per `(venue_id, night_date)` — Friday's Mavericks room and
Saturday's are different rooms. Rooms are created lazily on the first RSVP.
`archived_at` is set once the night closes; archived rooms are readable but not
writable. `moderation_status` is `visible | removed | flagged`; removal is soft
so moderation decisions are reversible and auditable.

### `promotions`
`audience_json` is a set drawn from `venue_page`, `home_feed`, `rsvp_users`,
`nearby_users`, `venue_chat`. Only `active=1` promotions inside their
`starts_at`/`ends_at` window are served. `promotion_views` powers the venue
dashboard's engagement number.

### `reports` / `moderation_actions`
`reports.target_type` is `user | message | venue`; `moderation_actions` is an
append-only audit log of every admin decision with the acting admin's id.

### `friendships`
Friendship is **mutual and requires approval**. A row starts `pending` and only
an accept makes two people friends; direction is kept so the request can be
shown to the right side, but an accepted row reads in both directions.

```sql
UNIQUE (requester_id, addressee_id)
status IN ('pending','accepted','declined')
```

A pending request grants the requester **nothing** — not the other person's
plans, not a friends-only profile, not a place in their friend count. Every read
checks for `status = 'accepted'`, never for the mere existence of a row. That is
the entire purpose of the approval step, so it is worth being blunt about: if a
query ever tests "is there an edge" instead of "is it accepted", the approval
requirement is gone.

Two behaviours worth knowing:
- **Crossed requests auto-accept.** If B asks A while A's request to B is still
  pending, both sides have clearly said yes and the friendship is created rather
  than leaving two requests hanging.
- **A decline is silent.** The requester is not told. Telling someone they were
  turned down invites exactly the follow-up the decline was meant to avoid.

Blocking deletes the row in both directions, pending requests included.

### `follows` (legacy)
The previous one-way, no-approval model. Nothing writes to it; `migrate()` in
`server/db.js` backfills `friendships` from it on first boot — a **mutual**
follow becomes an accepted friendship, a one-way follow becomes a *pending
request*, because it was never approved and promoting it would hand out exactly
the access the approval gate exists to prevent. Safe to drop once that backfill
has run everywhere.

## Indexes that matter

```sql
CREATE INDEX idx_rsvps_venue_night   ON rsvps(venue_id, night_date, status);
CREATE INDEX idx_rsvps_user_night    ON rsvps(user_id, night_date, status);
CREATE INDEX idx_rsvps_created       ON rsvps(created_at);        -- trending window
CREATE INDEX idx_messages_chat_time  ON chat_messages(chat_id, created_at);
CREATE INDEX idx_venues_neighborhood ON venues(neighborhood_id, status);
CREATE INDEX idx_notifications_user  ON notifications(user_id, read_at, created_at);
```

The ranking query for a neighborhood/night is a single indexed aggregate:

```sql
SELECT v.id,
       COALESCE(SUM(CASE WHEN r.id IS NULL THEN 0 ELSE 1 + r.guests END), 0) AS going,
       COUNT(r.id) AS parties,
       COALESCE(SUM(CASE WHEN r.created_at >= :hour_ago THEN 1 + r.guests ELSE 0 END), 0) AS last_hour
FROM venues v
LEFT JOIN rsvps r
       ON r.venue_id = v.id AND r.night_date = :night AND r.status = 'going'
WHERE v.neighborhood_id = :nid AND v.status = 'active'
GROUP BY v.id
ORDER BY going DESC, last_hour DESC, v.name ASC;
```

Velocity is headcount too, so a party of four arriving counts as four people in
the last hour — the HOT badge tracks bodies, consistent with the number above it.

## Retention

| Data | Retention |
| --- | --- |
| Chat messages | 30 days, then purged (rooms are ephemeral by design) |
| RSVPs | 13 months (season-over-season venue analytics) |
| Sessions | deleted 7 days past expiry |
| Verification codes | deleted on use or expiry |
| Reports + moderation actions | 3 years (safety record) |
| Deleted accounts | PII scrubbed within 30 days; RSVP rows anonymised, not dropped |
