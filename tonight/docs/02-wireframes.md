# Wireframes (mobile-first, 390 × 844 reference)

Every screen assumes a 5-item bottom tab bar: HOME · DISCOVER · ACTIVITY · CHAT · PROFILE.

## 1. Home — "Where is everyone going tonight?"

```
┌──────────────────────────────────────┐
│  📍 Pacific Beach          ▼    🔔3  │
├──────────────────────────────────────┤
│  Wed   Thu  [FRI]  Sat   Sun   Mon   │  ← night strip, today highlighted
│   20    21    22    23    24    25   │
├──────────────────────────────────────┤
│  TONIGHT — Friday, Aug 21            │
│  1,061 people going in Pacific Beach │
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │
│ │ #1  [img]  Mavericks       🔥HOT │ │
│ │            0.3 mi · Dive · 21+   │ │
│ │            🔥 327 going          │ │
│ │            +74 in the last hour  │ │
│ │            💥 $5 tequila 9–10PM  │ │
│ │                   [  I'm Going ] │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ #2  [img]  Backyard              │ │
│ │            0.5 mi · Rooftop      │ │
│ │            🔥 284 going          │ │
│ │                   [ You're Going✓]│ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ #3  [img]  El Prez               │ │
│ │            🔥 219 going          │ │
│ └──────────────────────────────────┘ │
│                 ⋮                    │
├──────────────────────────────────────┤
│  🏠     🔍     ⚡     💬     👤      │
│ HOME  DISCOVER ACTIVITY CHAT PROFILE │
└──────────────────────────────────────┘
```

Rules: rank badge from RSVP count; 🔥HOT only on the top velocity venue when it
gained ≥ 20 RSVPs in 60 min; promotion line only when a live promotion targets
the home feed; the primary button is always reachable with the thumb.

## 2. Venue detail

```
┌──────────────────────────────────────┐
│ ←                              ⋯     │
│ ┌──────────────────────────────────┐ │
│ │       [ venue banner image ]     │ │
│ └──────────────────────────────────┘ │
│  Mavericks              ✔ VERIFIED   │
│  Dive bar · 21+ · Hip-hop            │
│  0.3 mi · 860 Garnet Ave             │
│                                      │
│      327 people going Friday         │
│      🔥 #1 in Pacific Beach          │
│                                      │
│  [        I'm Going        ]         │
│                                      │
│  ── TONIGHT'S PROMOTION ───────────  │
│  💥 $5 TEQUILA SHOTS  9 PM – 10 PM   │
│                                      │
│  ── PEOPLE GOING (327) ───────────   │
│  ( ) ( ) ( ) ( ) ( ) ( ) +321        │
│  Connor 21 · Maya 23 · Dev 22 …      │
│                                      │
│  ── DETAILS ──────────────────────   │
│  Hours   Fri 4 PM – 2 AM             │
│  Web     mavericksbar.com            │
│  IG      @mavericksPB                │
│                                      │
│  ── UPCOMING ─────────────────────   │
│  Sat 22 · DJ Smith · 10 PM           │
│                                      │
│  Report this venue                   │
└──────────────────────────────────────┘
```

Before RSVP the chat entry point is not shown at all — unlocking it is the
reward for tapping the button.

## 3. Chat room (post-RSVP)

```
┌──────────────────────────────────────┐
│ ←  Mavericks — Friday        👥 327  │
├──────────────────────────────────────┤
│  ⓘ This room closes at 4 AM Saturday │
│                                      │
│  ( ) Maya · 9:41 PM                  │
│      what time is everyone getting   │
│      there                           │
│                                      │
│  ( ) Dev · 9:43 PM                   │
│      like 10:30, line gets bad after │
│                              👍 4    │
│                                      │
│                    9:44 PM · You  ( )│
│              we're pregaming in PB   │
│                                      │
│  ── 📢 Mavericks (venue) ──────────  │
│  $5 tequila starts in 15 min         │
│                                      │
├──────────────────────────────────────┤
│ [ Message…                    ] [→]  │
└──────────────────────────────────────┘
```

## 4. Discover

```
┌──────────────────────────────────────┐
│  🔍 Search bars, neighborhoods…      │
├──────────────────────────────────────┤
│ [ Any distance ][ Music ▾ ][ 21+ ]   │
│ [ Has promo ][ Sort: Most going ▾ ]  │
├──────────────────────────────────────┤
│  NEIGHBORHOODS                       │
│  Pacific Beach 1,061 · Gaslamp 894   │
│  North Park 402 · Mission Beach 288  │
├──────────────────────────────────────┤
│  [ LIST ]  ( MAP )   ← map is v1.1   │
│  … venue rows …                      │
└──────────────────────────────────────┘
```

## 5. Activity

```
┌──────────────────────────────────────┐
│  ACTIVITY                            │
├──────────────────────────────────────┤
│  YOUR NIGHTS                         │
│  Fri Aug 21 · Mavericks   [cancel]   │
│  Sat Aug 22 · Backyard    [cancel]   │
├──────────────────────────────────────┤
│  NOTIFICATIONS                       │
│  🔥 Mavericks just hit 300 going  2m │
│  💥 El Prez dropped a new promo  18m │
│  🏆 Mavericks is #1 in PB tonight 1h │
└──────────────────────────────────────┘
```

## 6. Profile & privacy

```
┌──────────────────────────────────────┐
│        ( photo )                     │
│        Connor, 21                    │
│        📍 Pacific Beach              │
│        Surfing · Finance · Music     │
│        Tonight: Mavericks ✓          │
├──────────────────────────────────────┤
│  PRIVACY                             │
│  Profile visibility     [Everyone ▾] │
│  Show me in People Going    [ ●━ ]   │
│  Who can message me     [Attendees▾] │
│  Show my RSVPs to friends   [ ●━ ]   │
├──────────────────────────────────────┤
│  NOTIFICATIONS                       │
│  Trending venues            [ ●━ ]   │
│  Promotions                 [ ━○ ]   │
│  Friend activity            [ ●━ ]   │
├──────────────────────────────────────┤
│  Blocked users · Terms · Privacy     │
│  Log out                             │
└──────────────────────────────────────┘
```

## 7. Venue dashboard (VENUE_ADMIN)

```
┌──────────────────────────────────────┐
│  MAVERICKS            ✔ VERIFIED     │
│  Friday, Aug 21                      │
├──────────────────────────────────────┤
│  ┌────────────┐  ┌────────────┐      │
│  │ PEOPLE     │  │ RANK       │      │
│  │   327      │  │  #1 in PB  │      │
│  └────────────┘  └────────────┘      │
│  ┌────────────┐  ┌────────────┐      │
│  │ GROWTH 1H  │  │ CHAT       │      │
│  │  +34%      │  │ 7 joined   │      │
│  └────────────┘  └────────────┘      │
├──────────────────────────────────────┤
│  NEIGHBORHOOD LEADERBOARD            │
│  1 Mavericks  327   ← you            │
│  2 Backyard   284                    │
│  3 El Prez    219                    │
├──────────────────────────────────────┤
│  [ + NEW PROMOTION ]                 │
│  Active: $5 Tequila 9–10PM  (edit)   │
├──────────────────────────────────────┤
│  RECENT ACTIVITY                     │
│  12 new RSVPs in the last hour       │
│  7 users joined the chat             │
│  3 promotion views                   │
└──────────────────────────────────────┘
```

## 8. Admin dashboard (PLATFORM_ADMIN)

```
┌──────────────────────────────────────────────────┐
│  ADMIN            Users 4,812 · WAR 1,204        │
├──────────────────────────────────────────────────┤
│  VERIFICATION QUEUE (3)                          │
│  Tavern · claimed by j.reed · 2d   [✓] [✗] [ⓘ]   │
├──────────────────────────────────────────────────┤
│  OPEN REPORTS (5)                                │
│  message · harassment · 12m   [remove][suspend]  │
│  user · spam · 3h             [dismiss][ban]     │
├──────────────────────────────────────────────────┤
│  ANALYTICS                                       │
│  RSVPs today 1,061 · Active venues 24            │
│  Top market: Pacific Beach                       │
└──────────────────────────────────────────────────┘
```
