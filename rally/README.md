# Rally — design prototype

Single-file React prototype of the nightlife app, in the "Rally" brand and
visual direction. Open `index.html` in a browser — no build, no install.

```bash
open rally/index.html          # or: python3 -m http.server, then /rally/
```

## What it is

A **UI prototype**, not a running product. Everything it shows is generated in
the browser:

| Behaviour | Reality |
| --- | --- |
| Crowd counts | Deterministic PRNG (`hashStr`) seeded per venue + night |
| "LIVE" ticker | `setInterval` incrementing a random venue every 3.9 s |
| Attendees / friends | Generated name pools, not accounts |
| Your RSVP | React state — lost on refresh |
| Venue verification | A "Simulate approval (demo only)" button |
| Vendor promos | React state — not visible to anyone else |

There is no server, no persistence, no auth, and no shared state between two
people looking at it. That is fine for a prototype and worth being explicit
about before anyone demos it as working software.

## What's strong in it

- **Heat as the signature.** Rank, count, and progress bar all share one warm
  gradient, so "how busy" reads pre-attentively before any number is parsed.
- **Party size at RSVP** (`Just me` → `5+`) — headcount, not just headcount of
  accounts. The Tonight backend does not model this yet.
- **Absolute-positioned cards with a transform transition** — venues physically
  slide as the ranking changes, which sells the liveness.
- **Vendor scope is right**: venue core info is Rally-managed; vendors only post
  promotions. Same call the verification doc makes.

## Relationship to `tonight/`

`tonight/` is a working full-stack MVP of the same product: real accounts,
persisted RSVPs with count integrity, live counts over SSE, venue+night chat,
verification workflow, admin console, 90 tests. Its client is plain ES modules
and visually plainer than this.

Rally has the design. Tonight has the machine. They are not yet connected.

## Notes

- Requires network access to `unpkg.com` (React, Babel) and
  `fonts.googleapis.com` (Archivo, Hanken Grotesk). Both are blocked inside the
  Claude Code sandbox, so verification here served the same library versions
  from npm via request interception; in a normal browser it loads as written.
- Babel-in-the-browser compiles the whole file on every load. Fine for a
  prototype, too slow for production — that step moves to a build.
- Venue names are real Pacific Beach businesses; hours, addresses, categories,
  counts, promotions, and the `@…sd` social handles are invented placeholders.
- The file's header references `RALLY_MASTER_PLAN.md`, which is not in this
  repo.
