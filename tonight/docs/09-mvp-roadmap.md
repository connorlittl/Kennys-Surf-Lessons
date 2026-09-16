# MVP Development Roadmap

Two engineers, eight weeks to a Pacific Beach launch. Each phase ends in
something demonstrable.

## Phase 0 — Design (week 0) ✅ complete
PRD, user flows, wireframes, database schema, API/auth/verification/moderation/
notification architecture. All in [`docs/`](.).

## Phase 1 — Spine (week 1) ✅ shipped in this build
- Zero-dependency Node server, SQLite schema, migrations on boot
- Signup/login/logout, scrypt passwords, cookie sessions, roles, status gate
- Geographic hierarchy + seed: San Diego, 6 neighborhoods, 24 venues
- Rate limiting, validation, security headers

**Demo:** create an account, land on a populated Pacific Beach venue list.

## Phase 2 — The killer feature (week 2) ✅ shipped in this build
- `POST /api/rsvps` with the `(user, venue, night)` uniqueness guarantee
- Night strip, 4 AM-boundary night math
- `GET /api/feed`: ranking, counts, 60-minute velocity, hot flag
- SSE hub, live count propagation
- Venue detail, People Going with privacy filtering

**Demo:** two phones, one taps I'm Going, the other's number moves. This is the
product; everything after it is support.

## Phase 3 — Social (week 3) ✅ shipped in this build
- Per venue+night chat rooms, RSVP-gated, live over SSE
- Reactions, archived rooms, venue announcements
- Profiles, privacy settings, blocking, reporting

**Demo:** RSVP unlocks a room; blocking removes a user from it both ways.

## Phase 4 — Venue side (week 4) ✅ shipped in this build
- Claim submission, admin verification queue, VERIFIED badge
- Venue dashboard: count, rank, growth, recent activity, leaderboard
- Promotions with audience targeting and fan-out

**Demo:** a bar publishes a promotion and watches its count move.

## Phase 5 — Trust & operations (week 5) ✅ shipped in this build
- Admin dashboard: users, venues, claims, reports, analytics
- Enforcement ladder, moderation audit log
- Notification service: inbox, SSE delivery, preference filter, caps

**Demo:** a report becomes a suspension in three clicks, with an audit row.

## Phase 6 — Hardening (week 6) — next
- Native shell (React Native or Expo wrapping the same API)
- Apple/Google OAuth wired with real client credentials
- Web Push VAPID keys + APNs; real email/SMS transport for verification codes
- Photo upload to object storage with EXIF stripping (MVP takes photo URLs)
- Load test the feed at 5,000 concurrent SSE connections
- Terms, Privacy Policy, Community Guidelines finalised with counsel

## Phase 7 — Seed the market (week 7)
- 20–50 PB venues loaded with real hours, photos, and categories
- 10 venue accounts verified before launch day, dashboards demoed in person
- Street team + venue QR codes that deep-link to `I'm Going`
- Instrument the funnel: install → signup → first RSVP → second weekend

## Phase 8 — Launch & measure (week 8)
Launch on a Thursday so Friday is the first real test.

Gate for expanding beyond Pacific Beach — **all** must hold for three
consecutive weekends:
1. ≥ 1,200 weekly active RSVPs
2. ≥ 35% weekend-over-weekend retention
3. ≥ 8 venues clearing 25 RSVPs on a Friday
4. ≥ 1.4 RSVPs per active user per week

Missing these means the product is not yet worth spreading thin. Density before
geography.

## After product-market fit

In the order the vision implies — crowd first, then specials, then community.

**Next (multiplies the existing crowd signal)**
- **Map view.** The ranked list as geography. Coordinates and distance already
  ship; this is a renderer, and it is the clearest expression of "live queue,
  not a pin directory".
- **Venue-side demand signal.** Drink requests and guest feedback in the room,
  surfaced on the dashboard. This is the venue value the vision names and the
  MVP does not yet deliver.
- **Dynamic promotions.** "Mavericks is #4 — $5 drinks 9–10 if you RSVP now."
  The dashboard already tells a venue it is losing; this is the lever.

**Then (new participants)**
- **DJ / performer profiles.** A vendor account that is not a venue, booking
  itself into venues for events. Needs a performer entity and an event link;
  the verification workflow generalises to it.
- **Sports affiliation.** Venue team tags ("The 710 is a Bears bar") and user
  team follows, so game night routes supporters to the right room. A generic
  venue-tag table serves this, music, and category at once — worth building the
  tag mechanism once rather than three times.
- **User deals.** Offers attached to a person, which needs redemption tracking
  the promotion tables do not model yet.

**Later**: Bar of the Night, venue subscriptions, promoted placement, guest
lists, ticketing, richer analytics.

## Explicitly not on this roadmap

Dating, payments between users, food ordering, reservations, ride-share, a
social feed, AI features, loyalty programs, crypto, gamification beyond the
leaderboard. None of them make the 7 PM decision faster.
