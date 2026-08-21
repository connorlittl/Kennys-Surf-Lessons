# Venue Verification Workflow

## Why it is gated

The `VERIFIED` badge is what lets a user trust a promotion, and what lets a
venue push notifications to people's phones. Handing that to an unverified
account is how the platform becomes a spam channel. Verification is therefore a
human review, not an automated check.

## Venue lifecycle

```
unclaimed ──claim submitted──▶ pending ──approve──▶ verified ──suspend──▶ suspended
                                  │                     │                     │
                                  ├──request_info──▶ info_requested ──resubmit─┘
                                  └──reject──────▶ rejected (re-claimable after 30d)
```

Seeded venues start `unclaimed`: they appear in the feed and accept RSVPs (that
is what makes the app useful on day one) but have **no** badge, no dashboard,
no promotions, and no notification rights.

## Submission

`POST /api/venue-claims` — any authenticated, contact-verified user.

Required: business name, street address, business phone, business email,
business licence or tax id, contact name and role, proof of
ownership/management (URL to a document upload).
Optional: website, social handles, existing venue id being claimed.

Validation before it reaches a human:
1. Business email domain must not be a free-mail provider unless the website is
   absent (flagged for extra scrutiny either way).
2. Address must geocode inside a supported neighborhood.
3. If the address matches an existing venue, the claim attaches to that venue
   rather than creating a duplicate.
4. Only one `pending` claim per venue at a time (409 otherwise).

## Review

Claims land in `GET /api/admin/claims` (oldest first). The admin sees the
submission, the matched venue, the claimant's account age and report history,
and any prior claims on that address.

Three decisions, all via `POST /api/admin/claims/:id/decide`:

| Decision | Effect |
| --- | --- |
| `approve` | `venues.verification_status = 'verified'`, `venues.owner_user_id` set, `venue_admins` row created, claimant's role raised to `VENUE_ADMIN`, welcome notification sent |
| `request_info` | claim → `info_requested` with a note; claimant is notified and may resubmit against the same claim |
| `reject` | claim → `rejected` with a reason; venue returns to `unclaimed`; the address is re-claimable after 30 days |

Every decision writes a `moderation_actions` row with the acting admin id — the
audit trail is not optional.

## Out-of-band checks (operations runbook)

Before approving, the reviewer confirms **two** of:
- Callback to the phone number listed on the venue's public website (not the
  number on the claim form).
- Business licence number matches the state/county register.
- Email reply from a domain matching the venue's website.
- Signed authorisation letter on venue letterhead.

Target SLA: 2 business days. The claimant sees "Pending verification" with the
submitted date throughout.

## Post-approval

The venue admin gets:
- `VERIFIED` badge on the venue page and every feed card
- Dashboard: tonight's count, neighborhood rank, growth, recent activity
- Promotion creation with audience targeting
- The ability to post as the venue in its own night chats
- Notification rights to users who RSVP'd — **capped at 2 per venue per night**,
  enforced server-side, no exceptions

## Revocation

`POST /api/admin/venues/:id/status` with `suspended` immediately: hides the
venue from feed and search, deactivates its promotions, blocks its notification
rights, and freezes the dashboard. Existing RSVPs are preserved so the decision
is reversible. Triggers: promotion misrepresentation, notification abuse,
harassment from the venue account, loss of licence, or ownership dispute.

## Ownership transfer

A venue changing hands is a fresh claim on the existing venue plus an admin
action removing the prior `venue_admins` row. There is no self-serve transfer —
it is the single highest-value account-takeover target on the platform.
