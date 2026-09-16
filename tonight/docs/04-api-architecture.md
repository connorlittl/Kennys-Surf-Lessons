# API Architecture

## Stack

| Layer | MVP choice | Why |
| --- | --- | --- |
| Runtime | Node.js 22, zero npm dependencies | `node:sqlite`, `node:crypto`, and `node:http` cover the whole MVP. Nothing to audit, nothing to break on install, `node server/index.js` and it runs. |
| Data | SQLite (WAL) | Single-neighborhood write volume is trivial. Portable SQL, isolated behind `server/db.js`. |
| Real-time | Server-Sent Events | The live surface is server→client fan-out (counts, chat, notifications). SSE is one HTTP connection, auto-reconnects, survives every proxy and mobile network, and needs no framing code. Client→server stays plain `POST`. |
| Transport | JSON over HTTPS, cookie sessions | |

### Real-time technology recommendation (spec §30)

For MVP, **SSE beats WebSockets**: identical perceived liveness, a fraction of
the code, no heartbeat/reconnect logic to get wrong, and no sticky-session
requirement at the load balancer.

Switch when either is true:
1. **Client→server streaming matters** (typing indicators, presence, "at the
   venue" check-ins) → WebSockets, one connection replacing the SSE stream.
2. **You outgrow one box.** The in-process pub/sub hub is the scaling ceiling.
   Two servers means two sets of subscribers. The fix is a shared bus —
   Redis pub/sub in front of the same hub interface (`server/realtime.js`
   exposes exactly `publish(topic, event)` / `subscribe(client, topics)`, so
   this is one file).

**Managed alternative:** Supabase (Postgres + Realtime + Auth + Storage) is the
right call if the team is under three engineers and wants row-level-security
and Apple/Google OAuth handed to them. The tradeoff is per-connection pricing
at scale and less control over the ranking queries, which are this product's
hot path. Firebase is a poor fit here — the ranking and trending queries are
relational aggregates that Firestore models badly.

## Conventions

- Base path `/api`. JSON in, JSON out.
- Auth via `sid` cookie (`HttpOnly; SameSite=Lax; Secure` in production).
- Errors: `{ "error": { "code": "…", "message": "…", "fields": {…} } }`
- Codes: `400 validation_error`, `401 unauthenticated`, `403 forbidden`,
  `404 not_found`, `409 conflict`, `429 rate_limited`, `500 internal_error`.
- Every mutating route validates its body against a declared schema
  (`server/lib/validate.js`) before touching the database.
- Every response is privacy-filtered *in the serializer*, not in the client.

## Endpoints

### Auth
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/auth/signup` | email or phone + password + first name + DOB. 21+ enforced. |
| POST | `/api/auth/login` | rate limited 10/15 min per IP+identifier |
| POST | `/api/auth/logout` | revokes the session row |
| POST | `/api/auth/verify/send` | issues a contact-verification code |
| POST | `/api/auth/verify/confirm` | consumes the code |
| GET | `/api/auth/oauth/:provider/start` | Apple / Google — see `05-auth-architecture.md` |
| GET | `/api/me` | current user + privacy settings + role |

### Geography
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/geo/neighborhoods` | `?city=` or `?lat=&lng=` → nearest first |
| GET | `/api/geo/cities` | active markets |

### Venues & ranking
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/feed` | **the home screen.** `?neighborhood=&night=&lat=&lng=` → ranked venues with headcount, party count, velocity, hot flag, viewer's RSVP state, `friends_going`, live promotion |
| GET | `/api/venues/:id` | detail + counts + promotions + events + hours |
| GET | `/api/venues/:id/people` | People Going, privacy- and block-filtered |
| GET | `/api/venues/search` | `?q=&music=&has_promo=&min_going=&sort=` |
| GET | `/api/leaderboard` | `?neighborhood=&night=` — also drives the venue dashboard |

### RSVP
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/rsvps` | `{venue_id, night_date, guests, guests_plus}` → idempotent upsert to `going`. Moves the user off any other venue that night and returns `switched_from`. |
| DELETE | `/api/rsvps` | `{venue_id, night_date}` → flips to `not_going`, zeroes guests |
| GET | `/api/rsvps/mine` | the user's upcoming nights, with party size |

`guests` is capped at `MAX_GUESTS` (5); `guests_plus` renders as "5+" and still
credits exactly 6 people. Counts returned anywhere in the API are **headcount**
(`SUM(1 + guests)`), never row counts — see
[the schema doc](03-database-schema.md#rsvps).

### Chat
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/chats/mine` | rooms the user has access to |
| GET | `/api/chats/:venueId/:night/messages` | `?before=` cursor; 403 without an active RSVP |
| POST | `/api/chats/:venueId/:night/messages` | rate limited 10/30 s |
| POST | `/api/messages/:id/reactions` | toggle emoji |

### Social & privacy
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/users/:id` | privacy-gated profile |
| PATCH | `/api/me` | profile fields |
| PATCH | `/api/me/privacy` | privacy + notification settings |
| POST | `/api/blocks` / DELETE | block / unblock |
| GET | `/api/blocks` | who you have blocked |
| POST | `/api/friends/requests` | ask to be someone's friend → `pending` |
| GET | `/api/friends/requests` | the approval queue: `incoming` and `outgoing` |
| POST | `/api/friends/requests/:id/respond` | `{action: accept\|decline}` — addressee only |
| DELETE | `/api/friends` | unfriend, or withdraw a request you sent |
| GET | `/api/friends` | the Friends tab: accepted friends and where they're going |
| GET | `/api/friends/tonight` | grouped by venue — "3 friends are going" |
| GET | `/api/users/search?q=` | people search for Add-friends. Min 2 characters, excludes hidden profiles and blocks either way, never returns a contact detail. |
| POST | `/api/reports` | `{target_type, target_id, reason, details}` |

**Route order matters**: `/api/users/search` is registered *before*
`/api/users/:id`. The matcher takes the first match, and `:id` would otherwise
swallow `search`.

Search results and profiles report `relationship`, one of `none` / `requested`
(you asked) / `awaiting_you` (they asked) / `friends`, so the client can render
the right button without a second call.

### Notifications
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/notifications` | inbox, newest first |
| POST | `/api/notifications/read` | mark read |
| POST | `/api/push/subscribe` | Web Push / APNs token registration |

### Venue business API (`VENUE_ADMIN`)
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/venue-claims` | claim submission, any authenticated user |
| GET | `/api/venue/:id/dashboard` | counts, rank, growth, activity |
| POST | `/api/venue/:id/promotions` | create; fan-out per audience |
| PATCH | `/api/venue/:id/promotions/:pid` | edit / deactivate |
| PATCH | `/api/venue/:id` | edit venue profile |

### Admin (`PLATFORM_ADMIN`)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/admin/overview` | platform analytics |
| GET | `/api/admin/claims` | verification queue |
| POST | `/api/admin/claims/:id/decide` | `approve` / `reject` / `request_info` |
| GET | `/api/admin/reports` | moderation queue |
| POST | `/api/admin/reports/:id/decide` | dismiss / remove / suspend / ban |
| POST | `/api/admin/users/:id/status` | suspend / ban / reinstate |
| POST | `/api/admin/venues/:id/status` | suspend / reinstate |

### Realtime
```
GET /api/stream?topics=neighborhood:3:2026-08-21,chat:12:2026-08-21
```
Server-Sent Events. Event types: `rsvp_count`, `chat_message`, `notification`,
`promotion`, `leaderboard`. Subscriptions are authorised at connect time —
a client cannot subscribe to a chat topic it has no RSVP for.

## Request pipeline

```
request
  → security headers
  → rate limiter (IP + route bucket)
  → cookie session resolve → user, role, status
  → account-status gate (banned = 403, suspended = read-only)
  → route match
  → body validation
  → handler (SQL in a transaction where multi-table)
  → privacy-filtering serializer
  → realtime publish (post-commit)
  → JSON response
```

## Scaling path

| Signal | Move |
| --- | --- |
| > ~200 writes/sec sustained, or a second app server | SQLite → Postgres; the SQL is already portable |
| Two app servers | in-process hub → Redis pub/sub behind the same `publish/subscribe` interface |
| Feed latency > 100 ms p95 | cache the per-neighborhood ranking for 5 s; RSVP writes bust the key |
| Multi-city | shard nothing; add an index on `neighborhood_id` partitioned reads and per-city read replicas |
