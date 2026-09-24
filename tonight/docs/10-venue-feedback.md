# Guest Feedback

## Why it is not a review site

Public reviews reward the angriest person in the room and are written by people
who may never have walked in. This is the opposite: **only someone with an
active `going` RSVP for that venue on that night can answer**, and only after
the night has happened. The population is exactly the people who were there.

That constraint is what makes the output worth a manager's time.

## Anonymity is the product

A manager who can identify the complainer gets compliments, not feedback. So:

- `user_id` is stored — it enforces one response per person per night and gives
  moderation something to act on — and is **never serialized to the venue**.
  There is a test asserting the payload contains no `user_id` and no name.
- **Nothing is shown below `MIN_RESPONSES` (3).** Not the average, not the
  aspect scores, not the comments. "Your one respondent said the bathroom was
  filthy" identifies them as surely as a name does. The manager sees a count and
  an explanation of why it is withheld, so the feature does not look broken.
- Guests are told this, in the form, before they answer. The guarantee only
  changes behaviour if people know about it.

## Aspects, not stars

A star average is a scoreboard. A manager cannot act on 2.9.

Six aspects, each 1–5: `music`, `wait`, `service`, `value`, `crowd`, `space` —
chosen because each is something a bar can change by Friday. The summary sorts
them **worst first** and the dashboard leads with the single lowest as
"Fix this first". The strongest is shown too, so the screen is not purely
a complaint feed.

```
FIX THIS FIRST
Wait times            1.5 out of 5 · 8 responses · avg 2.9★ overall
Strongest: Music (4.5)
```

## Editing

Answering again updates the existing row rather than adding one. People revise
their opinion of a night; that should not double their weight in the average.

## Moderation

`venue_feedback.status` is `visible | removed`. Removal is soft, so a decision
is reversible and auditable, and removed rows drop out of every aggregate.

## What this does not do yet

- No reply channel. A manager cannot respond to a comment, and giving them one
  would have to preserve anonymity — the interesting design problem here.
- No per-night drill-down in the UI, though `trend` returns the last 14 nights.
- No alerting when an aspect drops sharply. That is the natural next step: the
  value is in noticing on Thursday, not in reading a report on Monday.
