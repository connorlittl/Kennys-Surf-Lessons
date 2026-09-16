# Tonight — Product Requirements Document

**Version:** 1.0 (MVP)
**Initial market:** Pacific Beach / San Diego, CA
**Status:** MVP specification — approved for build

---

## 1. The problem

At 7 PM on a Friday, deciding where to go out is an unstructured group-chat
problem. People text friends, scroll Instagram stories, check Snap Maps, and
still guess wrong. Bars, meanwhile, have no way to know how busy they'll be
until the door count tells them — too late to do anything about it.

## 1a. The vision

The app is a live queue for a neighborhood's nightlife. Two sides, each of which
only works because the other exists.

**For people going out**, the value is three things stacked:
1. **Social hotspots** — where the crowd actually is tonight, not where a
   directory says the good bars are.
2. **What's on there** — venue specials, and eventually user-facing deals.
3. **The room** — a chat for the people going to the same place on the same
   night, so a decision turns into plans.

**For venues**, the value is what they have never had before doors open:
1. **A crowd estimate for tonight**, early enough to act on.
2. **Authentic demand signal** — drink requests, guest feedback, what the room
   actually wants.
3. **A lever** — publish a special and watch the number move.

The contrast that matters: a map app is a zero-energy lookup that tells you a
bar exists and what its hours are. This is a live queue that tells you whether
anyone is there tonight. Everything in the product should be judged against
whether it keeps that queue current and worth checking at 7 PM.

### Expansion paths (not v1, but the architecture should not block them)

| Pivot | What it adds | What it needs |
| --- | --- | --- |
| **Map view** | The ranked list as geography — a heat map of tonight, not a pin directory | Coordinates are already stored; needs a renderer |
| **DJ / performer profiles** | Performers get vendor accounts and book themselves into venues for specials and events | A vendor type that is not a venue, and an event↔performer link |
| **Sports affiliation** | "The 710 is a Bears bar" — venues carry team affiliations, users see which supporters are going where | Venue tags and user team follows; the same tag mechanism serves music and category |
| **User deals** | Offers that attach to a person, not just a venue board | Redemption tracking, which the promotion tables do not yet model |

The deliberate order: **crowd first, then specials, then community.** A special
is worthless at an empty bar, and a room is worthless with nobody in it. Each
pivot above is a multiplier on a working crowd signal, never a substitute for
one.

## 2. The product

**Tonight** answers one question, fast:

> "Where is everyone going tonight?"

A user opens the app and within five seconds sees a ranked list of the bars in
their neighborhood, ordered by how many people have said they're going. One tap
on **I'm Going** adds them to the count and drops them into that bar's chat room
for that night.

Everything else in the product exists to support that loop.

## 3. Success criteria

**North-star metric: Weekly Active RSVPs** — the number of distinct users who
tap "I'm Going" at least once in a calendar week.

| Metric | MVP target (week 8, Pacific Beach) |
| --- | --- |
| Weekly Active RSVPs | 1,200 |
| RSVPs per active user per week | ≥ 1.4 |
| Weekend-over-weekend retention | ≥ 35% |
| Venues with ≥ 25 RSVPs on a Friday | ≥ 8 |
| Chat participation (RSVP → sends ≥1 message) | ≥ 18% |
| Verified venues live | ≥ 20 |

Downloads are explicitly **not** a success metric.

## 4. Users

### 4.1 Regular user (`USER`)
21–30, lives in or visits a dense nightlife neighborhood, goes out 1–3 nights a
week, decides where to go between 6 PM and 10 PM, usually in a group of 2–6.

Jobs to be done:
- See where the crowd is going tonight, before committing.
- Commit publicly enough that friends can follow.
- Coordinate timing with whoever else is going.
- Find out about tonight-only deals worth walking toward.

### 4.2 Venue admin (`VENUE_ADMIN`)
Owner, GM, or marketing manager of a bar. Has a phone, limited time, and cares
about one number: how many people are coming tonight versus the bar down the
street.

Jobs to be done:
- Know tonight's projected crowd before doors.
- Move the number when it is low (promotion, event, DJ announcement).
- Be findable and accurate on the platform.
- Beat the neighbors on the leaderboard.

### 4.3 Platform admin (`PLATFORM_ADMIN`)
Trust, safety, and venue-verification operations.

## 5. MVP scope

### In scope
1. Account creation (email or phone + password), session auth
2. Profile: first name, photo, age, optional gender/bio/interests
3. Location: GPS-assisted or manual neighborhood selection
4. Venue directory with geographic hierarchy (country → region → city → neighborhood → venue)
5. Night selection (rolling 7-day strip)
6. `I'm Going` RSVP with party size, one row per user × venue × night, one
   venue per night (RSVPing elsewhere moves you)
7. Live RSVP counts pushed to open clients
8. Venue ranking by RSVP count within a neighborhood
9. Trending / "hot" detection from 60-minute RSVP velocity
10. Venue detail page with People Going (privacy-filtered)
11. Per-venue, per-night chat gated on an active RSVP
12. Venue claim + platform verification workflow
13. Venue dashboard: tonight's count, rank, growth, recent activity
14. Venue promotions with audience targeting
15. Notification inbox + delivery fan-out (in-app now, push adapter ready)
16. Admin dashboard: verification queue, reports, suspensions, analytics
17. Report and block for users, messages, and venues
18. Privacy controls on profile, RSVP visibility, People Going, and messaging

### Explicitly out of scope for v1
Dating/matching, payments between users, food ordering, ticketing, table
reservations, ride-share integration, a general social feed, AI features,
loyalty programs, crypto, gamification beyond the leaderboard.

### Deferred to MVP+
Map view (coordinates stored, renderer deferred), photo messages in chat,
demographic analytics for venues.

The friend graph is **no longer deferred**: friend requests with approval, a
Friends tab (`GET /api/friends`), people search, and per-venue friend counts on
the feed all ship.

## 6. Core flow (target: < 30 seconds)

```
Open app
  → neighborhood already known (stored from onboarding, GPS-confirmed)
  → "TONIGHT — Friday" ranked venue list
  → tap venue
  → "247 people going"
  → tap I'm Going
  → 248 people going, button becomes "You're Going ✓"
  → chat room unlocked
  → People Going visible
```

## 7. Product principles

1. **One question, one screen.** The home screen answers "where is everyone
   going tonight" without scrolling, tapping, or filtering.
2. **The count is the product.** Anything that makes the count less trustworthy
   (bots, stale RSVPs, inflated venue self-RSVPs) is a P0 bug. The number is a
   **headcount** — a user RSVPs for their party ("+2"), because a bar plans
   against bodies. Guests are capped at 5 per account and a user holds one venue
   per night, so no single account can move a venue much or be counted in two
   places at once.
3. **Never broadcast location.** The platform communicates *intent* ("I'm going
   to Mavericks"), never live GPS coordinates of a person.
4. **Connection is consented, not taken.** Friendship requires approval. Nothing
   about a person — their plans, their friends-only profile — is revealed by
   someone merely asking. Chat is gated the same way: the room opens because you
   said you're going, not because you found the venue.
5. **Density over geography.** One neighborhood that feels full beats ten that
   feel empty. No expansion until the PB numbers hold.
6. **Not a directory.** Hours and addresses exist to support tonight's decision,
   not to be browsed. If a screen would work just as well on a map app, it is
   not carrying its weight here.
7. **Competition is a feature.** Venues should be able to see they are losing,
   and have a lever to fix it before 10 PM.

## 8. Risks

| Risk | Mitigation |
| --- | --- |
| Cold-start: empty counts make the app useless | Seed 20–50 PB venues; launch with campus/venue street teams; venue-side QR codes that RSVP on scan |
| Venues inflate their own counts | Rate limits, one RSVP per user per venue per night, device/account heuristics, admin audit of RSVP velocity anomalies |
| Chat becomes a harassment vector | RSVP-gated entry, per-night rooms that archive, report/block, admin moderation queue, message rate limits |
| Users RSVP and don't show, eroding venue trust | Position the number as *intent*, not attendance; report it that way in the venue dashboard |
| Privacy backlash | No live location, opt-out of People Going, RSVP visibility control, minimal PII collection |

## 9. Business model (v1)

Free for users. Venue monetization deferred until ≥ 20 verified venues are
active weekly; the first paid tier is a venue subscription for the dashboard and
promotion tools. Promoted placement in discovery is built into the ranking
service behind a flag but is **off** for MVP so ranking stays trustworthy.
