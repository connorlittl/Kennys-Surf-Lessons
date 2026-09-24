// Development seed. Loads the San Diego market and enough activity that the
// feed looks like a real Friday — a nightlife app with five users is useless.
//
// NOTE: this is fabricated demo data. Venue names come from the product brief;
// every address, phone, rating, promotion, and crowd count here is a
// placeholder invented for development, not information about any real
// business. Do not ship this file to production.
import { openDatabase, run, get, all, transaction, closeDatabase, DEFAULT_DB_PATH } from './db.js';
import { hashPassword } from './lib/passwords.js';
import { now, nightDateFor, nightStrip } from './lib/time.js';
import { rmSync } from 'node:fs';

const NEIGHBORHOODS = [
  { name: 'Pacific Beach',   slug: 'pacific-beach',   lat: 32.7970, lng: -117.2400 },
  { name: 'Gaslamp Quarter', slug: 'gaslamp',         lat: 32.7110, lng: -117.1600 },
  { name: 'North Park',      slug: 'north-park',      lat: 32.7480, lng: -117.1290 },
  { name: 'Mission Beach',   slug: 'mission-beach',   lat: 32.7700, lng: -117.2520 },
  { name: 'Downtown',        slug: 'downtown-sd',     lat: 32.7157, lng: -117.1611 },
  { name: 'La Jolla',        slug: 'la-jolla',        lat: 32.8328, lng: -117.2713 },
];

const VENUES = [
  // Pacific Beach — the launch market, seeded deepest.
  ['pacific-beach', 'Mavericks',        'dive',      'hip-hop',   '860 Garnet Ave',    32.7975, -117.2410, 4.4, 'Garnet Ave institution. Cheap drinks, loud speakers, always a line by 11.'],
  ['pacific-beach', 'Backyard',         'rooftop',   'house',     '832 Garnet Ave',    32.7974, -117.2402, 4.3, 'Open-air rooftop two blocks off the boardwalk.'],
  ['pacific-beach', 'El Prez',          'beach bar', 'top 40',    '4190 Mission Blvd', 32.7952, -117.2551, 4.2, 'Sand under your feet, day drinking that runs long.'],
  ['pacific-beach', 'PB Tavern',        'sports',    'mixed',     '1045 Garnet Ave',   32.7978, -117.2440, 4.0, 'Twelve screens, deep beer list, no cover ever.'],
  ['pacific-beach', 'Firehouse',        'restaurant','live',      '722 Grand Ave',     32.7940, -117.2530, 4.1, 'Ocean-view patio that turns into a bar after 9.'],
  ['pacific-beach', 'Duck Dive',        'gastropub', 'indie',     '4650 Mission Blvd', 32.7995, -117.2545, 4.2, 'Craft cocktails and a kitchen that stays open late.'],
  ['pacific-beach', 'Open Bar',         'dive',      'punk',      '4302 Cass St',      32.7985, -117.2495, 3.9, 'Small, dark, cash-friendly. The jukebox is the whole personality.'],
  ['pacific-beach', 'Society PB',       'club',      'edm',       '1051 Garnet Ave',   32.7977, -117.2445, 4.0, 'Late-night dance floor, resident DJs Thursday through Saturday.'],
  ['pacific-beach', 'Lahaina Beach',    'beach bar', 'reggae',    '710 Oliver Ct',     32.7930, -117.2540, 4.1, 'Right on the boardwalk. Sunset is the whole point.'],
  ['pacific-beach', 'Break Point',      'sports',    'mixed',     '4344 Mission Blvd', 32.7960, -117.2535, 3.8, 'Pool tables, darts, and the game on every wall.'],
  ['pacific-beach', 'Garnet Social',    'cocktail',  'soul',      '955 Garnet Ave',    32.7976, -117.2432, 4.5, 'Small-batch cocktails and a room built for talking.'],
  ['pacific-beach', 'The Sandbar',      'beach bar', 'top 40',    '718 Ventura Pl',    32.7715, -117.2530, 4.0, 'Two levels, ocean views, packed after 10.'],
  // Gaslamp
  ['gaslamp', 'Fifth Ave Social',  'club',     'house',   '801 Fifth Ave',   32.7120, -117.1595, 4.2, 'Two floors of dance music in the middle of the Gaslamp.'],
  ['gaslamp', 'The Vault',         'lounge',   'r&b',     '655 Fourth Ave',  32.7112, -117.1605, 4.4, 'Bank-vault basement turned late-night lounge.'],
  ['gaslamp', 'Rooftop 22',        'rooftop',  'top 40',  '660 J St',        32.7095, -117.1590, 4.1, 'Twenty-second floor, skyline on three sides.'],
  ['gaslamp', 'Neon Room',         'club',     'edm',     '435 Sixth Ave',   32.7135, -117.1585, 3.9, 'Big room, bigger sound system, cover after 10.'],
  ['gaslamp', 'Whiskey & Rye',     'cocktail', 'jazz',    '520 Fourth Ave',  32.7128, -117.1600, 4.6, 'Two hundred bottles and someone playing live most nights.'],
  // North Park
  ['north-park', 'Thirty & Thirty',  'gastropub','indie',  '3025 University Ave', 32.7485, -117.1290, 4.3, 'Thirty taps, thirty seats, no TVs.'],
  ['north-park', 'The Rec Room',     'dive',     'punk',   '3812 Ray St',         32.7478, -117.1305, 4.0, 'Skee-ball, cheap pitchers, back patio.'],
  ['north-park', 'Vinyl NP',         'lounge',   'soul',   '2907 University Ave', 32.7486, -117.1315, 4.4, 'Records all night, no requests, no cover.'],
  ['north-park', 'Ray Street Club',  'club',     'house',  '3795 Ray St',         32.7476, -117.1300, 3.9, 'Warehouse room that opens at 10 and stays loud.'],
  // Mission Beach / La Jolla / Downtown
  ['mission-beach', 'Boardwalk Bar',  'beach bar','reggae', '3105 Ocean Front Walk', 32.7705, -117.2525, 4.0, 'Sand-level bar right on the boardwalk.'],
  ['mission-beach', 'Belmont Social', 'sports',   'mixed',  '3146 Mission Blvd',     32.7712, -117.2510, 3.8, 'Next to the roller coaster, open till last call.'],
  ['la-jolla',      'Cove Lounge',    'cocktail', 'jazz',   '1250 Prospect St',      32.8470, -117.2740, 4.5, 'Quiet room, ocean view, serious cocktails.'],
  ['la-jolla',      'Shores Tavern',  'gastropub','mixed',  '2150 Avenida de la Playa', 32.8560, -117.2570, 4.2, 'Local crowd, long bar, better food than it needs to be.'],
  ['downtown-sd',   'East Village Hall','club',   'edm',    '750 Market St',         32.7112, -117.1560, 4.0, 'Converted hall with a proper dance floor.'],
  ['downtown-sd',   'Little Italy Social','lounge','soul',  '1620 India St',         32.7250, -117.1690, 4.3, 'Patio bar that fills up right after dinner.'],
];

const FIRST_NAMES = [
  'Connor', 'Maya', 'Dev', 'Sofia', 'Tyler', 'Jasmine', 'Elias', 'Priya', 'Marcus', 'Nora',
  'Hana', 'Owen', 'Zoe', 'Andre', 'Lena', 'Kai', 'Bella', 'Nico', 'Grace', 'Theo',
  'Ava', 'Julian', 'Mira', 'Rafael', 'Ingrid', 'Sam', 'Rosa', 'Malik', 'Talia', 'Vince',
];

const INTERESTS = ['Surfing', 'Finance', 'Music', 'Running', 'Photography', 'Climbing',
  'Cooking', 'Design', 'Soccer', 'Travel', 'Coffee', 'Skating'];

// Big enough that the top venue's count is realistic for a dense Friday and
// no single account is double-counted anywhere.
const CROWD_SIZE = 1200;

const CHATTER = [
  'what time is everyone getting there',
  'we\'re getting there around 10',
  'anyone going to PB before',
  'line looking bad yet?',
  'parking on Garnet is impossible tonight',
  'is there a cover after 10',
  'my group is 4, we\'re walking over now',
  'dj is actually good tonight',
  'meeting by the back patio if anyone wants to find us',
  'who\'s still out',
];

function seed({ reset = false } = {}) {
  if (reset) {
    for (const suffix of ['', '-wal', '-shm']) {
      try { rmSync(`${DEFAULT_DB_PATH}${suffix}`); } catch { /* not there */ }
    }
  }
  openDatabase();

  if (get(`SELECT 1 AS ok FROM venues LIMIT 1`) && !reset) {
    console.log('Database already seeded. Run `npm run reset` to rebuild it.');
    closeDatabase();
    return;
  }

  const at = now();
  const tonight = nightDateFor();
  const strip = nightStrip(4);

  transaction(() => {
    // Geography — nothing here hard-codes Pacific Beach; adding Austin is rows.
    run(`INSERT OR IGNORE INTO countries (id, code, name) VALUES (1, 'US', 'United States')`);
    run(`INSERT OR IGNORE INTO regions (id, country_id, code, name) VALUES (1, 1, 'CA', 'California')`);
    run(`INSERT OR IGNORE INTO cities (id, region_id, name, slug, timezone, latitude, longitude)
         VALUES (1, 1, 'San Diego', 'san-diego', 'America/Los_Angeles', 32.7157, -117.1611)`);

    for (const n of NEIGHBORHOODS) {
      run(`INSERT OR IGNORE INTO neighborhoods (city_id, name, slug, latitude, longitude)
           VALUES (1, :name, :slug, :lat, :lng)`, n);
    }

    for (const [hood, name, category, music, address, lat, lng, rating, description] of VENUES) {
      const neighborhood = get(`SELECT id FROM neighborhoods WHERE slug = :slug`, { slug: hood });
      run(
        `INSERT OR IGNORE INTO venues (slug, name, neighborhood_id, address, latitude, longitude,
                                       description, category, music, rating, age_restriction,
                                       hours_json, created_at)
         VALUES (:slug, :name, :nid, :address, :lat, :lng, :desc, :cat, :music, :rating, 21, :hours, :at)`,
        {
          slug: slugify(name), name, nid: neighborhood.id, address, lat, lng,
          desc: description, cat: category, music, rating, at,
          hours: JSON.stringify({ 'Mon–Thu': '4 PM – 12 AM', 'Fri–Sat': '2 PM – 2 AM', Sun: '12 PM – 12 AM' }),
        },
      );
    }

    // ── Accounts ────────────────────────────────────────────────────────
    const admin = createUser({
      first_name: 'Admin', email: 'admin@tonight.app', password: 'admin-password-1',
      dob: '1990-04-02', role: 'PLATFORM_ADMIN', hood: 'pacific-beach', at,
    });

    const owner = createUser({
      first_name: 'Jordan', email: 'owner@mavericks.example', password: 'venue-password-1',
      dob: '1988-09-14', role: 'VENUE_ADMIN', hood: 'pacific-beach', at,
    });

    const demo = createUser({
      first_name: 'Connor', email: 'connor@example.com', password: 'tonight-demo-1',
      dob: '2004-06-11', role: 'USER', hood: 'pacific-beach', at,
      bio: 'PB local. Usually on Garnet by 10.', interests: ['Surfing', 'Finance', 'Music'],
    });

    // Mavericks is verified so the venue dashboard and promotions are demoable.
    const mavericks = get(`SELECT * FROM venues WHERE slug = 'mavericks'`);
    run(`UPDATE venues SET verification_status = 'verified', owner_user_id = :uid WHERE id = :vid`,
      { uid: owner, vid: mavericks.id });
    run(`INSERT OR IGNORE INTO venue_admins (venue_id, user_id, role, created_at) VALUES (:vid, :uid, 'owner', :at)`,
      { vid: mavericks.id, uid: owner, at });

    // A pending claim so the admin verification queue is not empty.
    const backyard = get(`SELECT * FROM venues WHERE slug = 'backyard'`);
    const claimant = createUser({
      first_name: 'Riley', email: 'riley@backyardpb.example', password: 'claimant-pass-1',
      dob: '1992-01-20', role: 'USER', hood: 'pacific-beach', at,
    });
    run(
      `INSERT INTO venue_claims (venue_id, submitted_by, business_name, address, business_phone,
                                 business_email, website, license_number, contact_name, contact_role, created_at)
       VALUES (:vid, :uid, 'Backyard PB LLC', '832 Garnet Ave', '+18585550142',
               'riley@backyardpb.example', 'https://backyardpb.example', 'SD-2024-88104',
               'Riley Vance', 'General Manager', :at)`,
      { vid: backyard.id, uid: claimant, at },
    );
    run(`UPDATE venues SET verification_status = 'pending' WHERE id = :vid`, { vid: backyard.id });

    // ── Crowd ───────────────────────────────────────────────────────────
    // One scrypt derivation shared across the synthetic crowd — deriving 1,200
    // of them costs a minute and buys nothing, since none of these accounts is
    // meant to be logged into. Real signups always hash per user.
    const crowdCredentials = hashPassword('seeded-crowd-account');
    const crowd = [];
    for (let i = 0; i < CROWD_SIZE; i++) {
      const name = FIRST_NAMES[i % FIRST_NAMES.length];
      crowd.push(createUser({
        first_name: name,
        email: `${name.toLowerCase()}${i}@example.com`,
        credentials: crowdCredentials,
        dob: randomDob(),
        role: 'USER',
        hood: NEIGHBORHOODS[i % 3 === 0 ? i % NEIGHBORHOODS.length : 0].slug,
        at,
        interests: [INTERESTS[i % INTERESTS.length], INTERESTS[(i + 5) % INTERESTS.length]],
      }));
    }

    const venues = all(`SELECT v.*, n.slug AS hood FROM venues v JOIN neighborhoods n ON n.id = v.neighborhood_id`);
    // Zipf-ish distribution: the top bar gets a lot, the fifth gets a little.
    // That shape is what makes the ranking mean anything.
    const weights = { mavericks: 327, backyard: 284, 'el-prez': 219, 'pb-tavern': 142, firehouse: 89,
      'duck-dive': 71, 'society-pb': 63, 'garnet-social': 48, 'the-sandbar': 37, 'open-bar': 24,
      'lahaina-beach': 19, 'break-point': 12 };

    let cursor = 0;
    for (const night of strip) {
      const dayFactor = night.night_date === tonight ? 1 : 0.55;
      for (const venue of venues) {
        const base = weights[venue.slug] ?? (venue.hood === 'pacific-beach' ? 9 : 55);
        // `base` is a HEADCOUNT target. Parties average ~1.8 people under the
        // guest distribution below, so create proportionally fewer rows.
        const AVG_PARTY = 1.8;
        const count = Math.max(1, Math.round((base * dayFactor * (0.8 + Math.random() * 0.4)) / AVG_PARTY));
        for (let i = 0; i < count; i++) {
          const userId = crowd[cursor++ % crowd.length];
          // Spread creation times across the evening so the 60-minute velocity
          // window (and the HOT badge) measures something real. Mavericks gets
          // a deliberate late surge so tonight has an obvious trending venue.
          const surging = venue.slug === 'mavericks' && night.night_date === tonight;
          const minutesBack = surging && i < 74
            ? Math.floor(Math.random() * 58)
            : 60 + Math.floor(Math.random() * 60 * 9);
          const createdAt = new Date(Date.now() - minutesBack * 60_000).toISOString();
          // Most people go out in a group, so most RSVPs bring someone. The
          // skew here (about 55% solo) keeps headcount ahead of party count
          // without letting a handful of big parties carry a venue.
          const roll = Math.random();
          const guests = roll < 0.55 ? 0 : roll < 0.8 ? 1 : roll < 0.92 ? 2 : roll < 0.98 ? 3 : 5;
          run(
            `INSERT OR IGNORE INTO rsvps (user_id, venue_id, night_date, status, guests, guests_plus, created_at, updated_at)
             VALUES (:uid, :vid, :night, 'going', :guests, :plus, :at, :at)`,
            { uid: userId, vid: venue.id, night: night.night_date, guests, plus: guests === 5, at: createdAt },
          );
        }
      }
    }

    // The demo account is going to Mavericks tonight, so the chat is unlocked.
    run(`INSERT OR IGNORE INTO rsvps (user_id, venue_id, night_date, status, created_at, updated_at)
         VALUES (:uid, :vid, :night, 'going', :at, :at)`,
      { uid: demo, vid: mavericks.id, night: tonight, at });

    // ── Chat ────────────────────────────────────────────────────────────
    for (const slug of ['mavericks', 'backyard', 'el-prez']) {
      const venue = get(`SELECT * FROM venues WHERE slug = :s`, { s: slug });
      run(`INSERT OR IGNORE INTO chats (venue_id, night_date, created_at) VALUES (:vid, :night, :at)`,
        { vid: venue.id, night: tonight, at });
      const chat = get(`SELECT * FROM chats WHERE venue_id = :vid AND night_date = :night`,
        { vid: venue.id, night: tonight });

      const speakers = all(
        `SELECT user_id FROM rsvps WHERE venue_id = :vid AND night_date = :night AND status = 'going' LIMIT 6`,
        { vid: venue.id, night: tonight },
      );
      CHATTER.slice(0, 5 + (slug === 'mavericks' ? 5 : 0)).forEach((body, i) => {
        run(
          `INSERT INTO chat_messages (chat_id, user_id, kind, body, created_at)
           VALUES (:cid, :uid, 'user', :body, :at)`,
          {
            cid: chat.id, uid: speakers[i % speakers.length].user_id, body,
            at: new Date(Date.now() - (30 - i * 3) * 60_000).toISOString(),
          },
        );
      });
    }

    // ── Promotions ──────────────────────────────────────────────────────
    const startsAt = new Date(Date.now() - 30 * 60_000).toISOString();
    const endsAt = new Date(Date.now() + 4 * 3600_000).toISOString();
    run(
      `INSERT INTO promotions (venue_id, title, description, night_date, starts_at, ends_at,
                               audience_json, created_by, created_at)
       VALUES (:vid, '$5 Tequila Shots', 'Tonight only, 9–10 PM. Say you saw it on Tonight.',
               :night, :starts, :ends, :aud, :uid, :at)`,
      {
        vid: mavericks.id, night: tonight, starts: startsAt, ends: endsAt,
        aud: JSON.stringify(['venue_page', 'home_feed', 'rsvp_users']), uid: owner, at,
      },
    );

    run(
      `INSERT INTO venue_events (venue_id, title, description, night_date, created_at)
       VALUES (:vid, 'DJ Smith', 'Resident set, 10 PM – close.', :night, :at)`,
      { vid: mavericks.id, night: strip[1].night_date, at },
    );

    // ── Friendships ─────────────────────────────────────────────────────
    // The Friends screen is only meaningful with all three states present:
    // accepted friends, a request waiting on you, and one you sent.
    const socialPool = all(
      `SELECT id FROM users WHERE role = 'USER' AND id <> :demo ORDER BY id LIMIT 8`,
      { demo: demo },
    ).map((r) => r.id);

    const accepted = socialPool.slice(0, 4);
    const incoming = socialPool.slice(4, 6);   // they asked the demo user
    const outgoing = socialPool.slice(6, 8);   // the demo user asked them

    for (const other of accepted) {
      run(`INSERT OR IGNORE INTO friendships (requester_id, addressee_id, status, created_at, responded_at)
           VALUES (:a, :b, 'accepted', :at, :at)`, { a: demo, b: other, at });
    }
    for (const other of incoming) {
      run(`INSERT OR IGNORE INTO friendships (requester_id, addressee_id, status, created_at)
           VALUES (:a, :b, 'pending', :at)`, { a: other, b: demo, at });
    }
    for (const other of outgoing) {
      run(`INSERT OR IGNORE INTO friendships (requester_id, addressee_id, status, created_at)
           VALUES (:a, :b, 'pending', :at)`, { a: demo, b: other, at });
    }

    // Put two friends somewhere tonight so the feed's "N friends going" is live.
    for (const other of accepted.slice(0, 2)) {
      run(`INSERT OR IGNORE INTO rsvps (user_id, venue_id, night_date, status, guests, created_at, updated_at)
           VALUES (:uid, :vid, :night, 'going', 1, :at, :at)`,
        { uid: other, vid: mavericks.id, night: tonight, at });
    }

    // ── Signature nights ────────────────────────────────────────────────
    // What each bar is *known for* on a given weekday.
    const SIGNATURE = [
      ['pb-tavern', 'Fish Races', 'Wednesdays since 2011', 3, '20:00',
       'Two fish, one tank, the whole bar shouting. Free to enter, winner drinks free.'],
      ['moonshine-beach', 'Line Dancing Lessons', 'Thursdays', 4, '19:00', null],
      ['mavericks', 'Industry Night', 'Mondays — service industry half off', 1, '21:00', null],
      ['open-bar', 'Punk Karaoke', 'Tuesdays', 2, '22:00', null],
      ['garnet-social', 'Vinyl Sundays', 'Sundays, all records, no requests', 0, '18:00', null],
      ['society-pb', 'Saturday Residency', null, 6, '22:00', null],
    ];
    for (const [slug, title, tagline, weekday, startsAt, description] of SIGNATURE) {
      const v = get(`SELECT id FROM venues WHERE slug = :s`, { s: slug });
      if (!v) continue;
      run(`INSERT INTO venue_series (venue_id, title, tagline, description, weekday,
                                     starts_at_local, created_by, created_at)
           VALUES (:vid, :title, :tag, :desc, :wd, :starts, :uid, :at)`,
        { vid: v.id, title, tag: tagline, desc: description, wd: weekday,
          starts: startsAt, uid: owner, at });
    }

    // ── Performers ──────────────────────────────────────────────────────
    const DJS = [
      ['Nova Reyes', 'house, disco', 62],
      ['Tiny Kingdom', 'indie, dance-punk', 48],
      ['DJ Saltwater', 'reggaeton, top 40', 41],
      ['Marisol', 'afrohouse', 33],
      ['The Undertow', 'live funk', 27],
      ['Bit Rot', 'techno', 19],
      ['Kai Delgado', 'hip-hop, r&b', 14],
      ['Palm Static', 'lo-fi, downtempo', 8],
    ];
    const crowdForVotes = crowd.slice(0, 120);
    for (const [name, genres, wanted] of DJS) {
      const res = run(
        `INSERT INTO performers (slug, name, genres, bio, city_id, verification_status, created_at)
         VALUES (:slug, :name, :genres, :bio, 1, 'unclaimed', :at)`,
        {
          slug: slugify(name), name, genres,
          bio: `${genres.split(',')[0].trim()} — playing around San Diego.`,
          at,
        },
      );
      const pid = Number(res.lastInsertRowid);
      for (let i = 0; i < wanted && i < crowdForVotes.length; i++) {
        run(`INSERT OR IGNORE INTO performer_votes (performer_id, user_id, created_at)
             VALUES (:pid, :uid, :at)`,
          { pid, uid: crowdForVotes[i], at: new Date(Date.now() - i * 3600_000).toISOString() });
      }
    }

    // The demo venue owner has one act confirmed and one still waiting.
    const nova = get(`SELECT id FROM performers WHERE slug = 'nova-reyes'`);
    const tiny = get(`SELECT id FROM performers WHERE slug = 'tiny-kingdom'`);
    run(`INSERT OR IGNORE INTO performer_bookings (performer_id, venue_id, night_date, status,
                                                   message, requested_by, responded_at, created_at)
         VALUES (:pid, :vid, :night, 'confirmed', 'Headline slot', :uid, :at, :at)`,
      { pid: nova.id, vid: mavericks.id, night: strip[1].night_date, uid: owner, at });
    run(`INSERT OR IGNORE INTO performer_bookings (performer_id, venue_id, night_date, status,
                                                   message, requested_by, created_at)
         VALUES (:pid, :vid, :night, 'requested', 'Open to Friday?', :uid, :at)`,
      { pid: tiny.id, vid: mavericks.id, night: strip[2].night_date, uid: owner, at });

    // ── Guest feedback ──────────────────────────────────────────────────
    // Past nights, from people who actually went, so the dashboard has a real
    // aggregate rather than an empty state.
    const pastNight = new Date(Date.parse(tonight) - 86_400_000).toISOString().slice(0, 10);
    const COMMENTS = [
      'Line was 40 minutes and nobody told us how long it would be.',
      'Music was perfect, bar service was slow after midnight.',
      'Loved it. Bathrooms need attention though.',
      'Too packed by 11, could not get to the bar at all.',
      'Best night out in PB this month.',
      'Drinks were pricey for what they were.',
      'Bouncer was great, really friendly.',
      null,
    ];
    const raters = crowd.slice(200, 208);
    raters.forEach((uid, i) => {
      run(`INSERT OR IGNORE INTO rsvps (user_id, venue_id, night_date, status, created_at, updated_at)
           VALUES (:uid, :vid, :night, 'going', :at, :at)`,
        { uid, vid: mavericks.id, night: pastNight, at });
      const res = run(
        `INSERT OR IGNORE INTO venue_feedback (venue_id, user_id, night_date, rating, comment, created_at)
         VALUES (:vid, :uid, :night, :rating, :comment, :at)`,
        { vid: mavericks.id, uid, night: pastNight, rating: 3 + (i % 3) - 1,
          comment: COMMENTS[i % COMMENTS.length], at },
      );
      const fid = Number(res.lastInsertRowid);
      if (!fid) return;
      // Wait times are the consistent complaint; music is the consistent win.
      const scores = { music: 5 - (i % 2), wait: 1 + (i % 2), service: 3, value: 3 + (i % 2), crowd: 4 };
      for (const [aspect, score] of Object.entries(scores)) {
        run(`INSERT OR REPLACE INTO venue_feedback_scores (feedback_id, aspect, score)
             VALUES (:id, :a, :s)`, { id: fid, a: aspect, s: score });
      }
    });

    // An open report so the moderation queue has something in it.
    const firstMessage = get(`SELECT id FROM chat_messages ORDER BY id LIMIT 1`);
    run(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason, details, severity, created_at)
       VALUES (:uid, 'message', :mid, 'spam', 'Posted the same thing in three rooms.', 'P2', :at)`,
      { uid: demo, mid: firstMessage.id, at },
    );
  });

  const venueCount = get(`SELECT COUNT(*) AS n FROM venues`).n;
  const userCount = get(`SELECT COUNT(*) AS n FROM users`).n;
  const rsvpCount = get(`SELECT COUNT(*) AS n FROM rsvps WHERE status = 'going'`).n;
  const headcount = get(
    `SELECT COALESCE(SUM(1 + guests), 0) AS n FROM rsvps WHERE status = 'going'`).n;
  const top = all(
    `SELECT v.name,
            COALESCE(SUM(CASE WHEN r.id IS NULL THEN 0 ELSE 1 + r.guests END), 0) AS going,
            COUNT(r.id) AS parties
       FROM venues v
       LEFT JOIN rsvps r ON r.venue_id = v.id AND r.night_date = :night AND r.status = 'going'
      GROUP BY v.id ORDER BY going DESC LIMIT 5`, { night: tonight },
  );

  console.log(`\n  Seeded ${venueCount} venues, ${userCount} users, ${rsvpCount} parties / ${headcount} people.`);
  console.log(`  Tonight (${tonight}):`);
  for (const row of top) {
    console.log(`    ${row.name.padEnd(20)} ${String(row.going).padStart(4)} going  (${row.parties} parties)`);
  }
  console.log(`\n  Demo logins`);
  console.log(`    user   connor@example.com / tonight-demo-1`);
  console.log(`    venue  owner@mavericks.example / venue-password-1`);
  console.log(`    admin  admin@tonight.app / admin-password-1\n`);

  closeDatabase();
}

function createUser({ first_name, email, password, credentials, dob, role, hood, at, bio = null, interests = [] }) {
  const existing = get(`SELECT id FROM users WHERE email = :e`, { e: email });
  if (existing) return existing.id;

  const { hash, salt } = credentials ?? hashPassword(password);
  const neighborhood = get(`SELECT id FROM neighborhoods WHERE slug = :slug`, { slug: hood });
  const result = run(
    `INSERT INTO users (first_name, email, password_hash, password_salt, date_of_birth, bio, role,
                        home_neighborhood_id, email_verified_at, terms_accepted_at, created_at, updated_at)
     VALUES (:name, :email, :hash, :salt, :dob, :bio, :role, :nid, :at, :at, :at, :at)`,
    { name: first_name, email, hash, salt, dob, bio, role, nid: neighborhood?.id ?? null, at },
  );
  const id = Number(result.lastInsertRowid);
  run(`INSERT INTO privacy_settings (user_id) VALUES (:id)`, { id });
  for (const interest of interests) {
    run(`INSERT OR IGNORE INTO user_interests (user_id, interest) VALUES (:id, :i)`, { id, i: interest });
  }
  return id;
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function randomDob() {
  const age = 21 + Math.floor(Math.random() * 12);
  const year = new Date().getFullYear() - age;
  const month = 1 + Math.floor(Math.random() * 12);
  const day = 1 + Math.floor(Math.random() * 28);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

seed({ reset: process.argv.includes('--reset') });
