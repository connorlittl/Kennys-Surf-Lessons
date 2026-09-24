-- Tonight — MVP schema (SQLite / portable SQL)
-- Applied on boot by db.js. See docs/03-database-schema.md.

PRAGMA foreign_keys = ON;

-- ── Geography: country → region → city → neighborhood → venue ──────────────
CREATE TABLE IF NOT EXISTS countries (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS regions (
  id          INTEGER PRIMARY KEY,
  country_id  INTEGER NOT NULL REFERENCES countries(id),
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  UNIQUE (country_id, code)
);

CREATE TABLE IF NOT EXISTS cities (
  id          INTEGER PRIMARY KEY,
  region_id   INTEGER NOT NULL REFERENCES regions(id),
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  timezone    TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  latitude    REAL,
  longitude   REAL,
  active      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS neighborhoods (
  id          INTEGER PRIMARY KEY,
  city_id     INTEGER NOT NULL REFERENCES cities(id),
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  latitude    REAL,
  longitude   REAL,
  active      INTEGER NOT NULL DEFAULT 1
);

-- ── Users ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                    INTEGER PRIMARY KEY,
  first_name            TEXT NOT NULL,
  email                 TEXT UNIQUE,
  phone                 TEXT UNIQUE,
  password_hash         TEXT,
  password_salt         TEXT,
  profile_photo_url     TEXT,
  date_of_birth         TEXT NOT NULL,             -- YYYY-MM-DD
  gender                TEXT,
  bio                   TEXT,
  role                  TEXT NOT NULL DEFAULT 'USER'
                          CHECK (role IN ('USER','VENUE_ADMIN','PLATFORM_ADMIN')),
  status                TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active','suspended','banned')),
  suspended_until       TEXT,
  home_neighborhood_id  INTEGER REFERENCES neighborhoods(id),
  email_verified_at     TEXT,
  phone_verified_at     TEXT,
  terms_accepted_at     TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS user_interests (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  interest    TEXT NOT NULL,
  PRIMARY KEY (user_id, interest)
);

CREATE TABLE IF NOT EXISTS privacy_settings (
  user_id               INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  profile_visibility    TEXT NOT NULL DEFAULT 'attendees'
                          CHECK (profile_visibility IN ('everyone','attendees','nobody')),
  show_in_people_going  INTEGER NOT NULL DEFAULT 1,
  rsvp_visibility       TEXT NOT NULL DEFAULT 'everyone'
                          CHECK (rsvp_visibility IN ('everyone','friends','nobody')),
  who_can_message       TEXT NOT NULL DEFAULT 'attendees'
                          CHECK (who_can_message IN ('everyone','attendees','nobody')),
  notify_trending       INTEGER NOT NULL DEFAULT 1,
  notify_promotions     INTEGER NOT NULL DEFAULT 0,
  notify_friends        INTEGER NOT NULL DEFAULT 1,
  notify_chat           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS oauth_identities (
  id                INTEGER PRIMARY KEY,
  provider          TEXT NOT NULL CHECK (provider IN ('apple','google')),
  provider_user_id  TEXT NOT NULL,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at        TEXT NOT NULL,
  UNIQUE (provider, provider_user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  user_agent  TEXT,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT
);

CREATE TABLE IF NOT EXISTS verification_codes (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel     TEXT NOT NULL CHECK (channel IN ('email','phone')),
  code_hash   TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT,
  created_at  TEXT NOT NULL
);

-- ── Venues ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS venues (
  id                  INTEGER PRIMARY KEY,
  slug                TEXT NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  neighborhood_id     INTEGER NOT NULL REFERENCES neighborhoods(id),
  address             TEXT,
  latitude            REAL,
  longitude           REAL,
  description         TEXT,
  photo_url           TEXT,
  category            TEXT,                        -- dive, rooftop, club, sports…
  music               TEXT,                        -- hip-hop, house, live…
  age_restriction     INTEGER NOT NULL DEFAULT 21,
  website             TEXT,
  instagram           TEXT,
  phone               TEXT,
  hours_json          TEXT,
  rating              REAL,
  verification_status TEXT NOT NULL DEFAULT 'unclaimed'
                        CHECK (verification_status IN
                          ('unclaimed','pending','info_requested','verified','rejected')),
  status              TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','suspended')),
  owner_user_id       INTEGER REFERENCES users(id),
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS venue_admins (
  venue_id    INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'manager',
  created_at  TEXT NOT NULL,
  PRIMARY KEY (venue_id, user_id)
);

CREATE TABLE IF NOT EXISTS venue_claims (
  id              INTEGER PRIMARY KEY,
  venue_id        INTEGER REFERENCES venues(id) ON DELETE CASCADE,
  submitted_by    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_name   TEXT NOT NULL,
  address         TEXT NOT NULL,
  business_phone  TEXT NOT NULL,
  business_email  TEXT NOT NULL,
  website         TEXT,
  license_number  TEXT NOT NULL,
  contact_name    TEXT NOT NULL,
  contact_role    TEXT,
  proof_url       TEXT,
  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','info_requested','approved','rejected')),
  admin_notes     TEXT,
  reviewed_by     INTEGER REFERENCES users(id),
  reviewed_at     TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS venue_events (
  id          INTEGER PRIMARY KEY,
  venue_id    INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT,
  night_date  TEXT NOT NULL,
  starts_at   TEXT,
  created_at  TEXT NOT NULL
);

-- ── RSVPs ─────────────────────────────────────────────────────────────────
-- One row per user per venue per night. A row is a PARTY, not a person:
-- `guests` is how many people the user is bringing, so the row's headcount is
-- 1 + guests. Venue counts sum headcount; the north-star metric counts rows.
CREATE TABLE IF NOT EXISTS rsvps (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  venue_id    INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  night_date  TEXT NOT NULL,                        -- YYYY-MM-DD, venue-local
  status      TEXT NOT NULL DEFAULT 'going'
                CHECK (status IN ('going','not_going')),
  guests      INTEGER NOT NULL DEFAULT 0
                CHECK (guests BETWEEN 0 AND 5),     -- capped: see MAX_GUESTS
  guests_plus INTEGER NOT NULL DEFAULT 0,           -- display only: "5+" vs "+5"
  source      TEXT NOT NULL DEFAULT 'app',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (user_id, venue_id, night_date)
);

-- ── Chat ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chats (
  id          INTEGER PRIMARY KEY,
  venue_id    INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  night_date  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (venue_id, night_date)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id                INTEGER PRIMARY KEY,
  chat_id           INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL DEFAULT 'user'
                      CHECK (kind IN ('user','venue','system')),
  body              TEXT NOT NULL,
  moderation_status TEXT NOT NULL DEFAULT 'visible'
                      CHECK (moderation_status IN ('visible','flagged','removed')),
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_reactions (
  message_id  INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji       TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);

-- ── Promotions ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS promotions (
  id            INTEGER PRIMARY KEY,
  venue_id      INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  description   TEXT,
  night_date    TEXT,
  starts_at     TEXT NOT NULL,
  ends_at       TEXT NOT NULL,
  image_url     TEXT,
  audience_json TEXT NOT NULL DEFAULT '["venue_page"]',
  active        INTEGER NOT NULL DEFAULT 1,
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS promotion_views (
  id            INTEGER PRIMARY KEY,
  promotion_id  INTEGER NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL
);

-- ── Signature nights ──────────────────────────────────────────────────────
-- A venue's recurring identity, not a one-off event: "Fish Races, Wednesdays".
-- `venue_events` stays for one-off bookings on a specific date; a series is the
-- thing a regular plans their week around, so it is stored by weekday and
-- projected onto whatever night is being viewed.
CREATE TABLE IF NOT EXISTS venue_series (
  id              INTEGER PRIMARY KEY,
  venue_id        INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  tagline         TEXT,
  description     TEXT,
  weekday         INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),  -- 0 = Sunday
  starts_at_local TEXT,                       -- "20:00", venue-local wall clock
  image_url       TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  created_by      INTEGER REFERENCES users(id),
  created_at      TEXT NOT NULL
);

-- ── Guest feedback ────────────────────────────────────────────────────────
-- Only someone who actually said they were going can rate the night, which is
-- what separates this from a public review site. One response per person per
-- venue per night.
--
-- `user_id` is kept for moderation and for the one-per-night rule, but it is
-- NEVER returned to the venue: a manager who can identify the complainer gets
-- compliments, not feedback. See docs/10-venue-feedback.md.
CREATE TABLE IF NOT EXISTS venue_feedback (
  id          INTEGER PRIMARY KEY,
  venue_id    INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  night_date  TEXT NOT NULL,
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT,
  status      TEXT NOT NULL DEFAULT 'visible'
                CHECK (status IN ('visible','removed')),
  created_at  TEXT NOT NULL,
  UNIQUE (user_id, venue_id, night_date)
);

-- Per-aspect scores, so "3 stars" becomes "music good, wait times bad" —
-- the difference between a rating and something a manager can act on.
CREATE TABLE IF NOT EXISTS venue_feedback_scores (
  feedback_id INTEGER NOT NULL REFERENCES venue_feedback(id) ON DELETE CASCADE,
  aspect      TEXT NOT NULL,
  score       INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  PRIMARY KEY (feedback_id, aspect)
);

-- ── Performers (DJs and acts) ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS performers (
  id                  INTEGER PRIMARY KEY,
  slug                TEXT NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  bio                 TEXT,
  genres              TEXT,
  photo_url           TEXT,
  instagram           TEXT,
  city_id             INTEGER REFERENCES cities(id),
  claimed_by          INTEGER REFERENCES users(id),
  verification_status TEXT NOT NULL DEFAULT 'unclaimed'
                        CHECK (verification_status IN ('unclaimed','pending','verified','rejected')),
  status              TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','suspended')),
  created_at          TEXT NOT NULL
);

-- "I want to see this person." One vote per user per performer — the demand
-- signal a venue books against.
CREATE TABLE IF NOT EXISTS performer_votes (
  performer_id INTEGER NOT NULL REFERENCES performers(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (performer_id, user_id)
);

-- A venue asks a performer for a night; a claimed performer answers. An
-- unclaimed one stays 'requested' until someone claims the profile.
CREATE TABLE IF NOT EXISTS performer_bookings (
  id            INTEGER PRIMARY KEY,
  performer_id  INTEGER NOT NULL REFERENCES performers(id) ON DELETE CASCADE,
  venue_id      INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  night_date    TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'requested'
                  CHECK (status IN ('requested','confirmed','declined','cancelled')),
  message       TEXT,
  requested_by  INTEGER REFERENCES users(id),
  responded_at  TEXT,
  created_at    TEXT NOT NULL,
  UNIQUE (performer_id, venue_id, night_date)
);

-- ── Notifications ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT,
  data_json   TEXT,
  read_at     TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform    TEXT NOT NULL DEFAULT 'web',
  endpoint    TEXT NOT NULL UNIQUE,
  keys_json   TEXT,
  created_at  TEXT NOT NULL
);

-- ── Social graph, safety ──────────────────────────────────────────────────
-- Friendship is mutual and requires approval: a row starts 'pending' and only
-- an accept makes the two people friends. Nothing about a person is revealed to
-- a requester while a request sits pending.
--
-- Direction is kept (who asked whom) so the pending request can be shown to the
-- right side, but an accepted row is symmetric — read it in both directions.
CREATE TABLE IF NOT EXISTS friendships (
  id            INTEGER PRIMARY KEY,
  requester_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','accepted','declined')),
  created_at    TEXT NOT NULL,
  responded_at  TEXT,
  UNIQUE (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);

-- Retained, unwritten, for one release: `migrate()` backfills friendships from
-- it on first boot. Safe to drop once that has run everywhere.
CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id            INTEGER PRIMARY KEY,
  reporter_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type   TEXT NOT NULL CHECK (target_type IN ('user','message','venue')),
  target_id     INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  details       TEXT,
  severity      TEXT NOT NULL DEFAULT 'P2' CHECK (severity IN ('P0','P1','P2')),
  status        TEXT NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','resolved','dismissed')),
  admin_notes   TEXT,
  resolved_by   INTEGER REFERENCES users(id),
  resolved_at   TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS moderation_actions (
  id            INTEGER PRIMARY KEY,
  admin_user_id INTEGER NOT NULL REFERENCES users(id),
  action        TEXT NOT NULL,
  target_type   TEXT NOT NULL,
  target_id     INTEGER NOT NULL,
  reason        TEXT,
  created_at    TEXT NOT NULL
);

-- ── Indexes ───────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_rsvps_venue_night   ON rsvps(venue_id, night_date, status);
CREATE INDEX IF NOT EXISTS idx_rsvps_user_night    ON rsvps(user_id, night_date, status);
CREATE INDEX IF NOT EXISTS idx_rsvps_created       ON rsvps(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_chat_time  ON chat_messages(chat_id, created_at);
CREATE INDEX IF NOT EXISTS idx_venues_neighborhood ON venues(neighborhood_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_user  ON notifications(user_id, read_at, created_at);
CREATE INDEX IF NOT EXISTS idx_promotions_venue    ON promotions(venue_id, active, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_reports_status      ON reports(status, severity, created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user       ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_friendships_req      ON friendships(requester_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_addr     ON friendships(addressee_id, status);
CREATE INDEX IF NOT EXISTS idx_series_venue         ON venue_series(venue_id, weekday, active);
CREATE INDEX IF NOT EXISTS idx_feedback_venue       ON venue_feedback(venue_id, night_date, status);
CREATE INDEX IF NOT EXISTS idx_votes_performer      ON performer_votes(performer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_venue_night ON performer_bookings(venue_id, night_date, status);
CREATE INDEX IF NOT EXISTS idx_bookings_performer   ON performer_bookings(performer_id, status);
