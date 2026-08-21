# Authentication & Authorization Architecture

## Identity

A user is identified by **one verified contact channel** — email or phone —
plus a password, or by a linked OAuth identity (Apple / Google). No usernames.

```
users(id, email UNIQUE NULLABLE, phone UNIQUE NULLABLE, password_hash, password_salt, …)
oauth_identities(provider, provider_user_id, user_id)  UNIQUE(provider, provider_user_id)
```

## Password storage

`scrypt(password, salt, N=16384, r=8, p=1) → 64 bytes`, per-user 16-byte random
salt, comparison via `crypto.timingSafeEqual`. Implemented in
[`server/lib/passwords.js`](../server/lib/passwords.js). Minimum 8 characters,
checked against a small list of the most common passwords. Plaintext is never
logged and never leaves the handler frame.

## Sessions

Opaque 32-byte random token, delivered as a cookie:

```
Set-Cookie: sid=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure
```

Only `sha256(token)` is stored in `sessions`. Sessions carry `expires_at` (30
days), `revoked_at`, and the creating user-agent. Logout revokes one row; a ban
or a password change revokes every row for that user.

Cookies, not bearer tokens in `localStorage`: `HttpOnly` means an XSS bug can't
walk off with the session. CSRF is handled by `SameSite=Lax` plus a required
`Content-Type: application/json` on all mutations — a cross-origin form post
can't set that header without a preflight.

## Contact verification

A 6-digit code is generated, **hashed** into `verification_codes`, and delivered
by the messaging adapter (email/SMS). 10-minute expiry, 5 attempts, single use.
In development the adapter writes the code to the server log instead of sending
it. Unverified accounts can browse; they cannot RSVP, chat, or claim a venue.

## OAuth (Apple / Google)

Authorization Code + PKCE, redirect-based, handled server-side:

```
GET  /api/auth/oauth/:provider/start     → 302 to provider with state+PKCE challenge
GET  /api/auth/oauth/:provider/callback  → exchange code, verify id_token signature
                                           (JWKS, iss/aud/exp/nonce checked)
                                         → match oauth_identities → else match verified
                                           email → else create user
                                         → issue session cookie
```

The routes and the identity-linking table ship in this MVP; the provider
handshake is **gated behind `OAUTH_ENABLED`** and returns `501 not_configured`
until client IDs and signing keys are supplied. Nothing about the account model
changes when they are — an OAuth signup lands in the same `users` row shape with
`password_hash = NULL`.

## Roles and permissions

```
USER            base access
VENUE_ADMIN     USER + business API for venues in venue_admins
PLATFORM_ADMIN  everything, including moderation and verification
```

Role checks are **route middleware plus a per-resource check** — `VENUE_ADMIN`
is not a global grant. `requireVenueAdmin(venueId)` verifies a `venue_admins`
row for `(user, venue)`; a bar manager for Mavericks gets 403 on Backyard's
dashboard.

| Capability | USER | VENUE_ADMIN (own venue) | PLATFORM_ADMIN |
| --- | --- | --- | --- |
| RSVP, chat, report, block | ✓ | ✓ | ✓ |
| Read venue dashboard | — | ✓ | ✓ |
| Create promotions | — | ✓ | ✓ |
| Post as the venue in chat | — | ✓ | ✓ |
| Approve venue claims | — | — | ✓ |
| Suspend / ban users | — | — | ✓ |
| Remove messages | — | — | ✓ |

## Account status gate

Resolved on every request after the session lookup:

| Status | Effect |
| --- | --- |
| `active` | full access |
| `suspended` (until `suspended_until`) | read-only: no RSVP, no messages, no reports; auto-clears at expiry |
| `banned` | 403 on everything, all sessions revoked, RSVPs withdrawn |

## Rate limits

In-memory fixed-window buckets keyed by IP + route class, upgraded to user id
once authenticated (`server/lib/ratelimit.js`).

| Route class | Limit |
| --- | --- |
| `POST /api/auth/login` | 10 / 15 min per IP+identifier |
| `POST /api/auth/signup` | 5 / hour per IP |
| `POST /api/auth/verify/send` | 3 / 10 min per user |
| `POST /api/rsvps` | 30 / 10 min per user |
| chat message POST | 10 / 30 s per user |
| `POST /api/reports` | 10 / hour per user |
| everything else | 300 / min per IP |

At multi-server scale these move to Redis with the same key scheme.

## Transport & headers

HTTPS only in production (HSTS). Every response carries
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: same-origin`, and a CSP with no inline script.

## Data minimisation

The API never returns another user's email, phone, date of birth (only the
derived age), password fields, or precise coordinates. Serializers are
allow-lists — adding a column to `users` cannot accidentally leak it.
