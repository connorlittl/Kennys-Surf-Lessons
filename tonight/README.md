# Tonight

**Where is everyone going tonight?**

A mobile-first nightlife platform: browse the bars in your neighborhood ranked
by how many people have said they're going, tap **I'm Going**, and land in that
bar's room for that night.

<img src="docs/screens/home.png" width="260" alt="Home feed showing Pacific Beach venues ranked by RSVP count" />

---

## Run it

Requires **Node.js 22.5+** (for the built-in `node:sqlite`). There are **no npm
dependencies** — nothing to install.

```bash
cd tonight
npm run reset      # build the database and seed San Diego
npm start          # http://localhost:3000
npm test           # 90 tests
```

Demo logins (seed data only):

| Role | Login | Password |
| --- | --- | --- |
| User | `connor@example.com` | `tonight-demo-1` |
| Venue admin (Mavericks) | `owner@mavericks.example` | `venue-password-1` |
| Platform admin | `admin@tonight.app` | `admin-password-1` |

The seed loads 27 San Diego venues across 6 neighborhoods with ~5,700 RSVPs
across four nights, so the feed looks like a real Friday rather than an empty
directory.

## Try the core loop

1. Log in as `connor@example.com` → the Pacific Beach feed, ranked by count.
2. Open a second browser (or a private window) and log in as a different account.
3. Tap **I'm Going** in one window — the count moves in the other **without a
   refresh**. That is the product.
4. Tap into the venue → **Open the Mavericks room** → the chat is unlocked
   because of the RSVP, and locked again the moment you cancel.
5. Log in as the venue admin → `Profile → Venue dashboard` → tonight's count,
   neighborhood rank, growth, and a promotion you can publish live.
6. Log in as the platform admin → `Profile → Admin` → verification queue,
   moderation queue, and the north-star metric.

## What's here

```
tonight/
├── docs/          the ten design documents (written before the code)
├── server/
│   ├── index.js       HTTP server + router
│   ├── schema.sql     the database
│   ├── db.js          the only place SQL is executed
│   ├── auth.js        sessions, roles, account-status gates
│   ├── ranking.js     the feed: counts, ranking, trending
│   ├── realtime.js    SSE pub/sub hub
│   ├── notifications.js  audience → preferences → caps → inbox → fan-out
│   ├── serialize.js   privacy-filtering serializers
│   ├── seed.js        San Diego demo data
│   └── routes/        52 endpoints
├── public/        the mobile client (no framework)
└── test/          90 tests
```

## Design documents

Written before any production code, per the brief's final requirement:

| # | Document |
| --- | --- |
| 1 | [Product requirements](docs/00-product-requirements.md) |
| 2 | [User-flow diagrams](docs/01-user-flows.md) |
| 3 | [Wireframes](docs/02-wireframes.md) |
| 4 | [Database schema](docs/03-database-schema.md) |
| 5 | [API architecture](docs/04-api-architecture.md) |
| 6 | [Authentication architecture](docs/05-auth-architecture.md) |
| 7 | [Venue verification workflow](docs/06-venue-verification.md) |
| 8 | [Moderation & safety](docs/07-moderation.md) |
| 9 | [Notification architecture](docs/08-notifications.md) |
| 10 | [MVP roadmap](docs/09-mvp-roadmap.md) |

## Stack

Node.js 22 with **zero npm dependencies** — `node:sqlite`, `node:crypto`,
`node:http` cover the whole MVP. Real-time is **Server-Sent Events**: the live
surface is server→client fan-out, and SSE gets that with one HTTP connection,
automatic reconnection, and no framing code. The reasoning, and the exact
conditions for moving to WebSockets, Postgres, and Redis pub/sub, are in
[the API architecture doc](docs/04-api-architecture.md#real-time-technology-recommendation-spec-30).

The client is plain ES modules with a hash router — roughly 1,500 lines, no
build step. A strict CSP with no inline script or style is enforced on every
response.

## Product decisions worth knowing

- **The count is the product.** `UNIQUE(user_id, venue_id, night_date)` means a
  double tap can never become two people. Bans withdraw RSVPs. Opting out of
  *People Going* hides you from the list but still counts you, so the number
  stays honest.
- **A night runs 4 AM → 4 AM.** A 2 AM Saturday message belongs to Friday night,
  which is how people actually talk about it.
- **Location is never broadcast.** GPS is read once, at onboarding, to pick a
  neighborhood. The coordinate is never stored on the user row and never
  returned by any API. The platform communicates *intent* — "I'm going to
  Mavericks" — never position.
- **Promotion notifications default to off.** An unrequested marketing push is
  the fastest way to lose the notification permission, and the permission is
  worth more than any single promo.
- **Nothing hard-codes Pacific Beach.** Venues hang off
  `country → region → city → neighborhood`. Adding Austin is inserting rows.
- **Promoted placement is built but off.** Paid ranking would make the number
  untrustworthy before the product has proven the number matters.

## Not wired up

These are architected and stubbed, and need credentials rather than code:

- **Apple / Google OAuth** — routes and the `oauth_identities` table ship;
  the provider handshake returns `501` until `OAUTH_ENABLED=true` and client
  credentials are set.
- **Email / SMS delivery** — verification codes are generated, hashed, and
  verified; in development the code is returned in the response body instead of
  being sent. Production points `issueVerificationCode` at a messaging provider.
- **Web Push / APNs** — subscriptions are stored and the fan-out runs; the
  default `PushTransport` logs the payload. Supplying VAPID or APNs credentials
  activates delivery without touching the service, audiences, caps, or the
  preference filter.
- **Photo uploads** — the MVP takes photo URLs. Production needs object storage
  with EXIF stripping.
- **Map view** — coordinates and distance are stored and served; the renderer is
  v1.1 (see the roadmap).

## Seed data

`server/seed.js` is **fabricated demo data**. Venue names come from the product
brief; every address, phone number, rating, promotion, and crowd count is a
placeholder invented for development, not information about any real business.
It is development-only and should never run against production.
