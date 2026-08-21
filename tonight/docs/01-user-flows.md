# User-Flow Diagrams

## 1. New user onboarding → first RSVP

```mermaid
flowchart TD
    A[Open app] --> B{Session cookie valid?}
    B -- yes --> H[Home feed]
    B -- no --> C[Welcome screen]
    C --> D[Sign up: email or phone + password]
    D --> E[Verify contact<br/>code sent to email/phone]
    E --> F[Profile: first name, photo,<br/>date of birth, optional bio/interests]
    F --> G{Age >= 21?}
    G -- no --> G1[Blocked: 21+ only<br/>account closed]
    G -- yes --> L[Location step]
    L --> L1{Allow GPS?}
    L1 -- yes --> L2[Nearest neighborhood pre-selected]
    L1 -- no --> L3[Manual neighborhood picker]
    L2 --> H
    L3 --> H
    H --> I[TONIGHT ranked venue list]
    I --> J[Tap venue card]
    J --> K[Venue detail: 247 people going]
    K --> M[Tap I'm Going]
    M --> N[Count 247 to 248<br/>broadcast to all open clients]
    N --> O[Chat room unlocked]
    N --> P[Appears in People Going<br/>if privacy allows]
```

## 2. Returning user, changing plans

```mermaid
flowchart LR
    A[Home] --> B[Night strip: Wed Thu Fri Sat Sun]
    B --> C[Select Saturday]
    C --> D[Ranking recomputed for that night]
    D --> E[Tap Backyard - I'm Going]
    E --> F[RSVP status = going]
    F --> G{Change mind}
    G --> H[Tap You're Going to cancel]
    H --> I[status = not_going<br/>count decrements<br/>chat access revoked]
    G --> J[RSVP to El Prez as well]
    J --> K[Both rooms accessible<br/>both counts include user]
```

## 3. Chat access control

```mermaid
flowchart TD
    A[Open Chat tab] --> B[List rooms for nights<br/>where user has status=going]
    B --> C[Open room: Mavericks - Fri Aug 21]
    C --> D{RSVP still active?}
    D -- no --> E[Read-only + Join prompt]
    D -- yes --> F{User suspended or banned?}
    F -- yes --> G[Read-only, posting blocked]
    F -- no --> H[Post message]
    H --> I{Rate limit ok?}
    I -- no --> J[429 slow down]
    I -- yes --> K[Store message<br/>moderation_status=visible]
    K --> L[Fan out over SSE to room members]
    L --> M[Blocked-user filter applied per recipient]
    C --> N{Night is over?}
    N -- yes --> O[Room archived: read-only]
```

## 4. Venue claim → verification → dashboard

```mermaid
flowchart TD
    A[Own a bar? Claim your venue] --> B[Submit: business name, address,<br/>phone, website, business email,<br/>license number, manager name, proof]
    B --> C[venue_claims row status=pending<br/>venue.verification_status=pending]
    C --> D[Notification to PLATFORM_ADMIN queue]
    D --> E{Admin review}
    E -- approve --> F[venue.verification_status=verified<br/>claimant role=VENUE_ADMIN<br/>venue_admins row created]
    E -- reject --> G[status=rejected + reason<br/>notification to claimant]
    E -- more info --> H[status=info_requested<br/>claimant notified, can resubmit]
    F --> I[VERIFIED badge on venue page]
    F --> J[Dashboard unlocked]
    J --> K[Tonight count, neighborhood rank,<br/>growth %, recent activity]
    J --> L[Create promotion]
    L --> M{Audience}
    M --> M1[Venue page]
    M --> M2[Home feed]
    M --> M3[Users who RSVP'd - notification]
    M --> M4[Venue chat - system message]
```

## 5. Report → moderation

```mermaid
flowchart TD
    A[User taps Report on<br/>profile / message / venue] --> B[Pick reason + optional note]
    B --> C[reports row status=open]
    C --> D[Admin moderation queue,<br/>sorted by severity then age]
    D --> E{Decision}
    E --> F[Dismiss: status=dismissed]
    E --> G[Remove content:<br/>message.moderation_status=removed]
    E --> H[Suspend user until timestamp]
    E --> I[Ban user: sessions revoked,<br/>RSVPs withdrawn, chat access cut]
    E --> J[Suspend venue: hidden from feed]
    F --> K[Reporter notified of outcome]
    G --> K
    H --> K
    I --> K
```

## 6. Real-time count propagation

```mermaid
sequenceDiagram
    participant U as User B phone
    participant API as API server
    participant DB as SQLite
    participant HUB as Realtime hub (SSE)
    participant A as User A phone (home feed open)

    A->>API: GET /api/stream?neighborhood=pacific-beach&night=2026-08-21
    API->>HUB: subscribe(client, topics)
    U->>API: POST /api/rsvps {venue_id, night}
    API->>DB: INSERT OR UPDATE rsvps
    API->>DB: SELECT count(*) for venue+night
    API->>HUB: publish("venue:12:2026-08-21", {going: 248})
    HUB-->>A: event: rsvp_count  data: {venue_id:12, going:248, rank:1}
    A->>A: animate 247 -> 248, reorder list
```
