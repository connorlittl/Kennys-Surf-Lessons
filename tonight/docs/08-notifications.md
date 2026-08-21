# Notification Architecture

## Principle

A nightlife app that pushes carelessly gets muted before the second weekend.
Every notification must answer "would this change where I go tonight?" — and
the user holds a per-category switch for all of them.

## Pipeline

```
event (RSVP milestone, promotion, trending change, friend RSVP, chat mention)
   ↓
NotificationService.emit(type, audience, payload)
   ↓
audience resolver  → user ids
   ↓
preference filter  → privacy_settings.notify_<category>
   ↓
dedupe + cap       → per-type cooldown, per-venue nightly cap
   ↓
persist            → notifications row (the in-app inbox is the source of truth)
   ↓
fan-out
   ├── realtime  → SSE `notification` event to that user's open clients   [live]
   ├── web push  → VAPID / Web Push to push_subscriptions                  [adapter]
   └── APNs/FCM  → native tokens                                           [adapter]
```

The **inbox is authoritative**. Push is a best-effort accelerator, so a failed
or disabled push never loses information — it is waiting in the Activity tab.

## Types

| Type | Trigger | Category switch | Default |
| --- | --- | --- | --- |
| `venue_milestone` | a venue you RSVP'd to crosses 100/200/300/500 | `notify_trending` | on |
| `trending_venue` | a venue becomes #1 in your neighborhood tonight | `notify_trending` | on |
| `promotion` | a verified venue publishes to an audience you're in | `notify_promotions` | **off** |
| `friend_rsvp` | someone you follow RSVPs for tonight | `notify_friends` | on |
| `chat_activity` | first message in a room you joined, or a venue announcement | `notify_chat` | on |
| `venue_claim_update` | your claim is approved/rejected/needs info | always | on |
| `moderation` | report resolved, warning, suspension | always | on |

`promotion` defaults **off**. Marketing notifications the user did not ask for
are the fastest route to a disabled notification permission, and the permission
is worth more than any single promo.

## Caps and cooldowns

- **2 per venue per night**, enforced server-side against verified venues. A
  venue with a third promotion publishes it to its page and the feed, not to
  phones.
- **Milestones fire once per threshold per venue per night** — 327 → 328 does
  not notify anyone; crossing 300 does, one time.
- **Global cap: 6 pushes per user per night.** Beyond that everything still
  lands in the inbox.
- **Quiet hours: 2 AM – 4 PM local.** Nothing but moderation and claim updates
  goes out; the rest queues for the 4 PM window when people start planning.

## Copy pattern

Specific, numeric, and about tonight:

```
🔥 Mavericks just hit 300 people going tonight
💥 El Prez: $5 tequila 9–10 PM, tonight only
🏆 Mavericks is now #1 in Pacific Beach
👥 3 of your friends are going to Backyard tonight
```

Never: "You have a new notification", "Come back to the app", "We miss you".

## Realtime channel

The same `notification` payload rides the SSE stream so an open app updates its
badge without polling. Topics are authorised at connect:

| Topic | Who may subscribe |
| --- | --- |
| `neighborhood:<id>:<night>` | anyone |
| `venue:<id>:<night>` | anyone |
| `chat:<venueId>:<night>` | users with an active `going` RSVP |
| `user:<id>` | that user only |

## Push transport

`push_subscriptions(user_id, endpoint, keys_json, platform)` stores Web Push
subscriptions and native device tokens behind one table. The MVP ships the
**in-app + SSE** path fully wired and a `PushTransport` adapter whose default
implementation logs the payload; supplying VAPID keys (web) or APNs/FCM
credentials (native) activates delivery without touching the service, the
audience resolvers, the caps, or the preference filter.

## Failure handling

Delivery failures never block the request that caused them — the notification
fan-out runs after the response is written. A 410/404 from a push endpoint
deletes that subscription row. Everything else is retried twice with backoff,
then dropped; the inbox row remains.
