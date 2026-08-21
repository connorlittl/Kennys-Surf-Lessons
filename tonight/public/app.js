// Tonight — client. No framework: one render function per screen, a hash
// router, and an SSE connection that keeps the counts live.

// ── API ───────────────────────────────────────────────────────────────
const api = {
  async request(method, path, body) {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) throw Object.assign(new Error(data.error?.message || 'Something went wrong.'), {
      code: data.error?.code, fields: data.error?.fields, status: res.status,
    });
    return data;
  },
  get: (p) => api.request('GET', p),
  post: (p, b) => api.request('POST', p, b),
  patch: (p, b) => api.request('PATCH', p, b),
  del: (p, b) => api.request('DELETE', p, b),
};

// ── State ─────────────────────────────────────────────────────────────
const state = {
  user: null,
  night: null,
  nights: [],
  neighborhood: null,
  neighborhoods: [],
  unread: 0,
  feed: null,
  coords: null,
};

const app = document.getElementById('app');
const tabbar = document.getElementById('tabbar');

// ── Tiny DOM helpers ──────────────────────────────────────────────────
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'html') el.innerHTML = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

function render(...nodes) {
  app.replaceChildren(...nodes.flat().filter(Boolean));
  window.scrollTo(0, 0);
}

let toastTimer;
function toast(message, bad = false) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast${bad ? ' bad' : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function sheet(title, ...content) {
  const backdrop = h('div', { class: 'sheet-backdrop', onclick: (e) => { if (e.target === backdrop) backdrop.remove(); } },
    h('div', { class: 'sheet' }, h('h2', {}, title), ...content));
  document.body.append(backdrop);
  return { close: () => backdrop.remove() };
}

function initials(name) { return (name || '?').trim().charAt(0).toUpperCase(); }

function avatar(user, cls = 'avatar') {
  return user?.profile_photo_url
    ? h('img', { class: cls, src: user.profile_photo_url, alt: '' })
    : h('div', { class: cls }, initials(user?.first_name));
}

function timeAgo(iso) {
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return 'just now';
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86400)}d`;
}

function clockTime(iso) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// ── Realtime ──────────────────────────────────────────────────────────
let source = null;
let currentTopics = [];

function connectStream(topics) {
  const next = [...new Set(topics)].sort();
  if (source && next.join() === currentTopics.join()) return;
  source?.close();
  currentTopics = next;
  source = new EventSource(`/api/stream?topics=${encodeURIComponent(next.join(','))}`);

  source.addEventListener('rsvp_count', (e) => onCount(JSON.parse(e.data)));
  source.addEventListener('notification', (e) => onNotification(JSON.parse(e.data)));
  source.addEventListener('chat_message', (e) => onChatMessage(JSON.parse(e.data)));
  source.addEventListener('promotion', (e) => {
    const promo = JSON.parse(e.data);
    toast(`💥 ${promo.venue_name || 'A venue'}: ${promo.title}`);
  });
  source.addEventListener('reaction', (e) => onReaction(JSON.parse(e.data)));
}

// 327 → 328 without a refresh. The card animates and the list reorders.
function onCount(payload) {
  const node = document.querySelector(`[data-count-for="${payload.venue_id}"]`);
  if (node) {
    node.textContent = payload.going.toLocaleString();
    const wrap = node.closest('.vcount') || node;
    wrap.classList.remove('bump');
    void wrap.offsetWidth;
    wrap.classList.add('bump');
  }
  if (state.feed && payload.night_date === state.night) {
    const venue = state.feed.venues.find((v) => v.id === payload.venue_id);
    if (venue) {
      venue.going = payload.going;
      venue.last_hour = payload.last_hour;
      if (location.hash.startsWith('#/home')) scheduleFeedReorder();
    }
  }
}

let reorderTimer;
function scheduleFeedReorder() {
  clearTimeout(reorderTimer);
  // Debounced: a busy Friday would otherwise reshuffle the list under the
  // user's thumb on every single RSVP in the neighborhood.
  reorderTimer = setTimeout(() => {
    if (!location.hash.startsWith('#/home')) return;
    state.feed.venues.sort((a, b) => b.going - a.going || b.last_hour - a.last_hour);
    state.feed.venues.forEach((v, i) => { v.rank = i + 1; });
    state.feed.total_going = state.feed.venues.reduce((sum, v) => sum + v.going, 0);
    paintHome();   // state is already current from the stream — no round trip
  }, 4000);
}

function onNotification(payload) {
  state.unread += 1;
  paintBadge();
  toast(payload.title);
}

let chatHandler = null;
function onChatMessage(payload) { chatHandler?.(payload); }
let reactionHandler = null;
function onReaction(payload) { reactionHandler?.(payload); }

function paintBadge() {
  const badge = document.getElementById('activity-badge');
  badge.hidden = !state.unread;
  badge.textContent = state.unread > 9 ? '9+' : String(state.unread);
}

// ── Boot ──────────────────────────────────────────────────────────────
async function boot() {
  try {
    const me = await api.get('/api/me');
    state.user = me.user;
    state.unread = me.unread_notifications || 0;
  } catch {
    state.user = null;
  }

  const nights = await api.get('/api/geo/nights');
  state.nights = nights.nights;
  state.night = state.night || nights.tonight;

  const hoods = await api.get(`/api/geo/neighborhoods?night=${state.night}`);
  state.neighborhoods = hoods.neighborhoods;
  state.neighborhood = state.neighborhoods.find((n) => n.id === state.user?.home_neighborhood_id)
    || state.neighborhoods[0] || null;

  if (!state.user) return renderWelcome();

  tabbar.hidden = false;
  paintBadge();
  if (!location.hash || location.hash === '#/') location.hash = '#/home';
  else route();
}

// ── Router ────────────────────────────────────────────────────────────
const routes = [
  [/^#\/home$/, renderHome],
  [/^#\/discover$/, renderDiscover],
  [/^#\/activity$/, renderActivity],
  [/^#\/chats$/, renderChats],
  [/^#\/profile$/, renderProfile],
  [/^#\/venue\/(\d+)$/, (id) => renderVenue(Number(id))],
  [/^#\/chat\/(\d+)\/([\d-]+)$/, (id, night) => renderChatRoom(Number(id), night)],
  [/^#\/user\/(\d+)$/, (id) => renderUser(Number(id))],
  [/^#\/dashboard$/, renderVenuePicker],
  [/^#\/dashboard\/(\d+)$/, (id) => renderDashboard(Number(id))],
  [/^#\/claim$/, renderClaim],
  [/^#\/admin$/, renderAdmin],
  [/^#\/settings\/privacy$/, renderPrivacy],
  [/^#\/settings\/blocked$/, renderBlocked],
];

function route() {
  const hash = location.hash || '#/home';
  for (const [pattern, handler] of routes) {
    const match = hash.match(pattern);
    if (match) {
      document.querySelectorAll('.tab').forEach((tab) => {
        tab.setAttribute('aria-current', String(hash === `#/${tab.dataset.route}`));
      });
      return handler(...match.slice(1));
    }
  }
  location.hash = '#/home';
}

window.addEventListener('hashchange', route);
tabbar.addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (tab) location.hash = `#/${tab.dataset.route}`;
});

const go = (hash) => { location.hash = hash; };

// ── Onboarding ────────────────────────────────────────────────────────
function renderWelcome() {
  tabbar.hidden = true;
  render(h('div', { class: 'auth' },
    h('div', { class: 'logo' }, '🔥'),
    h('h1', {}, 'Where is everyone going tonight?'),
    h('p', { class: 'tagline' },
      'See which bars the crowd is picking, say you\'re going, and land in the room with everyone else who is.'),
    h('div', { class: 'stack' },
      h('button', { class: 'btn btn-primary btn-block', onclick: () => renderSignup() }, 'Create an account'),
      h('button', { class: 'btn btn-ghost btn-block', onclick: () => renderLogin() }, 'I already have one'),
    ),
    h('p', { class: 'dim center mt-6' }, '21+ only. We never share your location — only where you say you\'re going.'),
  ));
}

function renderLogin() {
  const errorBox = h('div', { class: 'form-error', hidden: true });
  const form = h('form', { class: 'stack', onsubmit: submit },
    h('label', { class: 'field' }, h('span', {}, 'Email or phone'),
      h('input', { name: 'identifier', type: 'text', autocomplete: 'username', required: true })),
    h('label', { class: 'field' }, h('span', {}, 'Password'),
      h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Log in'),
  );

  async function submit(e) {
    e.preventDefault();
    errorBox.hidden = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      await api.post('/api/auth/login', data);
      await boot();
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
    }
  }

  render(h('div', { class: 'auth' },
    h('h1', {}, 'Welcome back'),
    h('p', { class: 'tagline' }, 'Pick up where the crowd is.'),
    errorBox, form,
    h('button', { class: 'linkbtn', onclick: renderWelcome }, '← Back'),
  ));
}

function renderSignup() {
  let step = 1;
  const draft = { interests: [] };

  const steps = h('div', { class: 'steps' }, [1, 2, 3].map((n) => h('i', { class: n === 1 ? 'on' : '' })));
  const errorBox = h('div', { class: 'form-error', hidden: true });
  const body = h('div', {});

  function paintSteps() {
    steps.replaceChildren(...[1, 2, 3].map((n) => h('i', { class: n <= step ? 'on' : '' })));
  }

  function fail(err) {
    errorBox.textContent = err.message;
    errorBox.hidden = false;
    if (err.fields) {
      for (const [name, message] of Object.entries(err.fields)) {
        const input = body.querySelector(`[name="${name}"]`);
        input?.closest('.field, .checkrow')?.append(h('div', { class: 'field-error' }, message));
      }
    }
  }

  // Step 1 — account
  function stepAccount() {
    step = 1; paintSteps();
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); next(); } },
      h('label', { class: 'field' }, h('span', {}, 'Email'),
        h('input', { name: 'email', type: 'email', autocomplete: 'email', placeholder: 'you@example.com' })),
      h('p', { class: 'dim pull-up' }, 'or use a phone number instead'),
      h('label', { class: 'field' }, h('span', {}, 'Phone'),
        h('input', { name: 'phone', type: 'tel', autocomplete: 'tel', placeholder: '619 555 0134' })),
      h('label', { class: 'field' }, h('span', {}, 'Password'),
        h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 })),
      h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Continue'),
    );

    function next() {
      errorBox.hidden = true;
      const data = Object.fromEntries(new FormData(form));
      if (!data.email && !data.phone) return fail({ message: 'Enter an email or a phone number.' });
      Object.assign(draft, data);
      stepProfile();
    }

    body.replaceChildren(
      h('h1', {}, 'Create your account'),
      h('p', { class: 'tagline' }, 'One contact method is all we need.'),
      errorBox, form,
      h('button', { class: 'linkbtn', onclick: renderWelcome }, '← Back'),
    );
  }

  // Step 2 — profile
  function stepProfile() {
    step = 2; paintSteps();
    const chosen = new Set(draft.interests);
    const options = ['Surfing', 'Music', 'Finance', 'Running', 'Photography', 'Climbing', 'Cooking', 'Design', 'Soccer', 'Travel'];

    const chips = h('div', { class: 'filters wrap flush' },
      options.map((interest) => {
        const btn = h('button', {
          type: 'button', class: 'fbtn', 'aria-pressed': String(chosen.has(interest)),
          onclick: () => {
            chosen.has(interest) ? chosen.delete(interest) : chosen.add(interest);
            btn.setAttribute('aria-pressed', String(chosen.has(interest)));
          },
        }, interest);
        return btn;
      }));

    const form = h('form', { onsubmit: (e) => { e.preventDefault(); next(); } },
      h('label', { class: 'field' }, h('span', {}, 'First name'),
        h('input', { name: 'first_name', required: true, maxlength: 40, value: draft.first_name || '' })),
      h('label', { class: 'field' }, h('span', {}, 'Date of birth'),
        h('input', { name: 'date_of_birth', type: 'date', required: true, value: draft.date_of_birth || '' })),
      h('label', { class: 'field' }, h('span', {}, 'Photo URL (optional)'),
        h('input', { name: 'profile_photo_url', type: 'url', placeholder: 'https://…' })),
      h('label', { class: 'field' }, h('span', {}, 'Short bio (optional)'),
        h('textarea', { name: 'bio', maxlength: 280, placeholder: 'PB local. Usually on Garnet by 10.' })),
      h('label', { class: 'field' }, h('span', {}, 'Interests (optional)')), chips,
      h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Continue'),
    );

    function next() {
      errorBox.hidden = true;
      Object.assign(draft, Object.fromEntries(new FormData(form)), { interests: [...chosen] });
      if (!draft.first_name || !draft.date_of_birth) return fail({ message: 'Name and date of birth are required.' });
      stepLocation();
    }

    body.replaceChildren(
      h('h1', {}, 'Who are you?'),
      h('p', { class: 'tagline' }, 'Just enough for someone to recognise you at the bar.'),
      errorBox, form,
      h('button', { class: 'linkbtn', onclick: stepAccount }, '← Back'),
    );
  }

  // Step 3 — location
  function stepLocation() {
    step = 3; paintSteps();
    let picked = state.neighborhoods[0]?.id ?? null;

    const list = h('div', { class: 'hoodlist' });
    function paintList(hoods) {
      list.replaceChildren(...hoods.map((n) => h('button', {
        type: 'button', class: 'hoodopt', 'aria-pressed': String(picked === n.id),
        onclick: () => { picked = n.id; paintList(hoods); },
      },
        h('div', {}, h('div', {}, n.name),
          h('div', { class: 'ct' }, `${n.venue_count} venues · ${n.going} going tonight`)),
        n.distance_miles != null ? h('span', { class: 'ct' }, `${n.distance_miles} mi`) : null,
      )));
    }
    paintList(state.neighborhoods);

    const submit = h('button', { class: 'btn btn-primary btn-block', onclick: finish }, 'Start');

    async function useGps() {
      if (!navigator.geolocation) return toast('Location is not available on this device.', true);
      navigator.geolocation.getCurrentPosition(async (pos) => {
        // GPS is read once, to sort this list. The coordinate is never stored
        // on the account and never sent to another user.
        state.coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const res = await api.get(`/api/geo/neighborhoods?lat=${state.coords.lat}&lng=${state.coords.lng}&night=${state.night}`);
        state.neighborhoods = res.neighborhoods;
        picked = res.neighborhoods[0]?.id ?? picked;
        paintList(res.neighborhoods);
        toast(`Nearest: ${res.neighborhoods[0]?.name}`);
      }, () => toast('Could not get your location — pick a neighborhood.', true));
    }

    async function finish() {
      errorBox.hidden = true;
      submit.disabled = true;
      try {
        await api.post('/api/auth/signup', {
          ...draft,
          home_neighborhood_id: picked,
          accept_terms: true,
          interests: draft.interests,
        });
        // Dev builds return the verification code so the flow is walkable
        // without an email/SMS provider wired up.
        await api.get('/api/me');
        await verifyStep();
      } catch (err) {
        submit.disabled = false;
        fail(err);
      }
    }

    body.replaceChildren(
      h('h1', {}, 'Where do you go out?'),
      h('p', { class: 'tagline' }, 'This picks your home feed. You can change it any time.'),
      errorBox,
      h('button', { class: 'btn btn-ghost btn-block mb-5', onclick: useGps }, '📍 Use my location'),
      list,
      h('div', { class: 'sp-5' }), submit,
      h('button', { class: 'linkbtn', onclick: stepProfile }, '← Back'),
      h('p', { class: 'dim mt-5' },
        'By continuing you agree to the Terms and Community Guidelines. Tonight is 21+.'),
    );
  }

  async function verifyStep() {
    const sent = await api.post('/api/auth/verify/send', {});
    const codeInput = h('input', { name: 'code', inputmode: 'numeric', maxlength: 6, placeholder: '000000', required: true });
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api.post('/api/auth/verify/confirm', { code: codeInput.value });
        toast('Verified. Welcome to Tonight.');
        await boot();
      } catch (err) { fail(err); }
    } },
      h('label', { class: 'field' }, h('span', {}, `Code sent to your ${sent.verification.channel}`), codeInput),
      h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Verify'),
    );

    body.replaceChildren(
      h('h1', {}, 'Confirm it\'s you'),
      h('p', { class: 'tagline' }, 'Verification keeps the counts honest — one person, one RSVP.'),
      errorBox, form,
      sent.verification.dev_code
        ? h('p', { class: 'dim mt-4' }, `Dev build — your code is ${sent.verification.dev_code}`)
        : null,
    );
  }

  stepAccount();
  tabbar.hidden = true;
  render(h('div', { class: 'auth' }, steps, body));
}

// ── Home — "where is everyone going tonight?" ─────────────────────────
async function renderHome() {
  const params = new URLSearchParams({ night: state.night });
  if (state.neighborhood) params.set('neighborhood', state.neighborhood.slug);
  if (state.coords) { params.set('lat', state.coords.lat); params.set('lng', state.coords.lng); }

  try {
    state.feed = await api.get(`/api/feed?${params}`);
  } catch (err) {
    return render(errorScreen(err));
  }
  if (state.neighborhood) connectStream([`neighborhood:${state.neighborhood.id}:${state.night}`]);
  paintHome();
}

// Split out from renderHome so a realtime reorder repaints from state alone.
function paintHome() {
  const feed = state.feed;
  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'locpick', onclick: openNeighborhoodPicker },
        '📍 ', state.neighborhood?.name || 'Pick a place', h('span', { class: 'chev' }, '▼')),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/activity') }, '🔔',
        state.unread ? ` ${state.unread}` : ''),
    ),
    nightStrip(),
    h('div', { class: 'feed-head' },
      h('h1', {}, feed.label.full),
      h('div', { class: 'total' },
        `${feed.total_going.toLocaleString()} people going in ${feed.neighborhood?.name || 'your area'}`),
    ),
    feed.venues.length
      ? h('div', {}, feed.venues.map(venueCard))
      : h('div', { class: 'empty' }, h('div', { class: 'big' }, '🌙'),
          'Nobody has called it yet tonight.', h('br'), 'Be the first — pick a bar.'),
  );
}

function nightStrip() {
  return h('div', { class: 'nights' }, state.nights.map((night) => h('button', {
    class: 'night', 'aria-pressed': String(night.night_date === state.night),
    onclick: () => { state.night = night.night_date; renderHome(); },
  },
    h('div', { class: 'wd' }, night.is_tonight ? 'Tonight' : night.weekday),
    h('div', { class: 'dd' }, night.day),
  )));
}

function venueCard(venue) {
  const button = rsvpButton(venue);
  return h('article', {
    class: `vcard${venue.rank === 1 ? ' is-top' : ''}${venue.hot ? ' is-hot' : ''}`,
    onclick: (e) => { if (!e.target.closest('button')) go(`#/venue/${venue.id}`); },
  },
    h('div', { class: 'rankbadge' }, `#${venue.rank}`),
    h('div', {},
      h('div', { class: 'vname' }, venue.name,
        venue.verified ? h('span', { class: 'chip chip-verified' }, '✔') : null,
        venue.hot ? h('span', { class: 'chip chip-hot' }, '🔥 HOT') : null),
      h('div', { class: 'vmeta' }, [
        venue.distance_miles != null ? `${venue.distance_miles} mi` : null,
        venue.category, venue.music, `${venue.age_restriction}+`,
      ].filter(Boolean).join(' · ')),
      h('div', { class: 'vcount' },
        '🔥 ', h('span', { class: 'n', 'data-count-for': venue.id }, venue.going.toLocaleString()),
        h('span', { class: 'lbl' }, 'going')),
      venue.trending_label ? h('div', { class: 'trend' }, venue.trending_label) : null,
      venue.promotion
        ? h('div', { class: 'promo-line' }, h('b', {}, '💥 ' + venue.promotion.title),
            venue.promotion.description ? ' — ' + venue.promotion.description : '')
        : null,
      button,
    ),
  );
}

function rsvpButton(venue, onChange) {
  const button = h('button', {
    class: `btn btn-sm ${venue.viewer_going ? 'btn-going' : 'btn-primary'}`,
    onclick: async (e) => {
      e.stopPropagation();
      button.disabled = true;
      try {
        const result = venue.viewer_going
          ? await api.del('/api/rsvps', { venue_id: venue.id, night_date: state.night })
          : await api.post('/api/rsvps', { venue_id: venue.id, night_date: state.night });
        venue.viewer_going = result.rsvp.status === 'going';
        venue.going = result.going;
        button.className = `btn btn-sm ${venue.viewer_going ? 'btn-going' : 'btn-primary'}`;
        button.textContent = venue.viewer_going ? "You're Going ✓" : "I'm Going";
        const counter = document.querySelector(`[data-count-for="${venue.id}"]`);
        if (counter) counter.textContent = result.going.toLocaleString();
        if (venue.viewer_going) toast(`You're going to ${venue.name}. The room is open.`);
        onChange?.(venue);
      } catch (err) {
        toast(err.message, true);
      } finally {
        button.disabled = false;
      }
    },
  }, venue.viewer_going ? "You're Going ✓" : "I'm Going");
  return button;
}

function openNeighborhoodPicker() {
  const panel = sheet('Where are you going out?',
    h('div', { class: 'hoodlist' }, state.neighborhoods.map((n) => h('button', {
      class: 'hoodopt', 'aria-pressed': String(n.id === state.neighborhood?.id),
      onclick: async () => {
        state.neighborhood = n;
        panel.close();
        if (state.user) await api.patch('/api/me', { home_neighborhood_id: n.id }).catch(() => {});
        renderHome();
      },
    },
      h('div', {}, h('div', {}, n.name), h('div', { class: 'ct' }, `${n.going} going tonight`)),
      n.distance_miles != null ? h('span', { class: 'ct' }, `${n.distance_miles} mi`) : null,
    ))),
  );
}

// ── Venue detail ──────────────────────────────────────────────────────
async function renderVenue(venueId) {
  let data;
  try {
    data = await api.get(`/api/venues/${venueId}?night=${state.night}`);
  } catch (err) { return render(errorScreen(err)); }

  const venue = data.venue;
  connectStream([`venue:${venue.id}:${state.night}`]);

  const peopleBox = h('div', { class: 'people' }, h('span', { class: 'dim' }, 'Loading…'));
  loadPeople();

  async function loadPeople() {
    try {
      const res = await api.get(`/api/venues/${venue.id}/people?night=${state.night}`);
      peopleBox.replaceChildren(
        ...(res.people.length
          ? res.people.slice(0, 24).map((person) => h('button', {
              class: 'person', onclick: () => go(`#/user/${person.id}`),
            }, avatar(person), h('div', { class: 'nm' }, person.first_name)))
          : [h('span', { class: 'dim' }, 'Nobody visible yet — most people keep this off until they arrive.')]),
        res.total_going > res.people.length
          ? h('div', { class: 'person' },
              h('div', { class: 'avatar' }, `+${res.total_going - res.people.length}`),
              h('div', { class: 'nm' }, 'more'))
          : null,
      );
    } catch {
      peopleBox.replaceChildren(h('span', { class: 'dim' }, 'Could not load the list.'));
    }
  }

  const chatLink = h('div', {});
  function paintChatLink() {
    chatLink.replaceChildren(venue.viewer_going
      ? h('button', {
          class: 'btn btn-ghost btn-block mt-3',
          onclick: () => go(`#/chat/${venue.id}/${state.night}`),
        }, `💬 Open the ${venue.name} room`)
      : h('p', { class: 'dim center mt-3' },
          "Tap I'm Going to unlock tonight's room."));
  }
  paintChatLink();

  const action = rsvpButton(venue, () => { paintChatLink(); loadPeople(); });
  action.className = `btn btn-block ${venue.viewer_going ? 'btn-going' : 'btn-primary'}`;

  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => history.back() }, '←'),
      h('h1', {}, venue.name),
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => openVenueMenu(venue) }, '⋯'),
    ),
    h('div', { class: 'banner' }, venue.photo_url ? h('img', { src: venue.photo_url, alt: '' }) : '🍸'),
    h('div', { class: 'detail-head' },
      h('div', { class: 'vname t-21' }, venue.name,
        venue.verified ? h('span', { class: 'chip chip-verified' }, '✔ VERIFIED') : null),
      h('div', { class: 'vmeta' }, [venue.category, venue.music, `${venue.age_restriction}+`, venue.address]
        .filter(Boolean).join(' · ')),
      venue.description ? h('p', { class: 'muted mt-2 t-14' }, venue.description) : null,
    ),
    h('div', { class: 'bigcount' },
      h('div', { class: 'vcount jc-center' },
        h('span', { class: 'n', 'data-count-for': venue.id }, venue.going.toLocaleString())),
      h('div', { class: 'lbl' }, `people going ${venue.label.prefix === 'Tonight' ? 'tonight' : venue.label.weekday}`),
      venue.rank ? h('div', { class: 'trend' }, `#${venue.rank} in ${venue.neighborhood}`) : null,
    ),
    h('div', { class: 'section' }, action, chatLink),

    venue.promotions?.length
      ? h('div', { class: 'section' },
          h('div', { class: 'eyebrow' }, "Tonight's promotion"),
          venue.promotions.map((p) => h('div', { class: 'promo-line mt-2' },
            h('b', {}, '💥 ' + p.title),
            p.description ? h('div', { class: 'muted mt-1' }, p.description) : null,
            h('div', { class: 'dim mt-1' }, `${clockTime(p.starts_at)} – ${clockTime(p.ends_at)}`))))
      : null,

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, `People going (${venue.going})`),
      h('div', { class: 'sp-3' }), peopleBox),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Details'),
      h('dl', { class: 'kv mt-3' },
        venue.hours ? Object.entries(venue.hours).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]) : [],
        venue.website ? [h('dt', {}, 'Web'), h('dd', {}, venue.website)] : [],
        venue.instagram ? [h('dt', {}, 'IG'), h('dd', {}, venue.instagram)] : [],
        venue.address ? [h('dt', {}, 'Address'), h('dd', {}, venue.address)] : [],
      )),

    venue.events?.length
      ? h('div', { class: 'section' },
          h('div', { class: 'eyebrow' }, 'Upcoming'),
          venue.events.map((e) => h('div', { class: 'listrow flush-x' },
            h('div', { class: 'grow' }, h('div', { class: 'ttl' }, e.title),
              h('div', { class: 'sub' }, `${e.night_date}${e.description ? ' · ' + e.description : ''}`)))))
      : null,
  );
}

function openVenueMenu(venue) {
  const panel = sheet(venue.name,
    h('div', { class: 'stack' },
      h('button', { class: 'btn btn-ghost btn-block', onclick: () => { panel.close(); go('#/claim'); } },
        'I manage this venue'),
      h('button', { class: 'btn btn-danger btn-block', onclick: () => { panel.close(); openReport('venue', venue.id); } },
        'Report this venue'),
    ));
}

// ── Chat ──────────────────────────────────────────────────────────────
async function renderChats() {
  const data = await api.get('/api/chats/mine');
  render(
    h('header', { class: 'topbar' }, h('h1', {}, 'Your rooms')),
    data.chats.length
      ? h('div', {}, data.chats.map((chat) => h('div', {
          class: 'listrow', onclick: () => go(`#/chat/${chat.venue_id}/${chat.night_date}`),
        },
          h('div', { class: 'avatar' }, initials(chat.venue_name)),
          h('div', { class: 'grow' },
            h('div', { class: 'ttl' }, `${chat.venue_name} — ${chat.label.prefix === 'Tonight' ? 'Tonight' : chat.label.weekday}`),
            h('div', { class: 'sub' }, chat.last_message || `${chat.going} going · say something`)),
          h('div', { class: 'dim' }, chat.archived ? 'archived' : (chat.last_message_at ? timeAgo(chat.last_message_at) : '')),
        )))
      : h('div', { class: 'empty' }, h('div', { class: 'big' }, '💬'),
          'No rooms yet.', h('br'), "RSVP to a bar and its room opens up."),
  );
}

async function renderChatRoom(venueId, night) {
  let data;
  try {
    data = await api.get(`/api/chats/${venueId}/${night}/messages`);
  } catch (err) {
    return render(
      h('header', { class: 'topbar' },
        h('button', { class: 'btn btn-sm btn-ghost', onclick: () => history.back() }, '←'), h('h1', {}, 'Room locked')),
      h('div', { class: 'empty' }, h('div', { class: 'big' }, '🔒'), err.message,
        h('div', { class: 'sp-5' }),
        h('button', { class: 'btn btn-primary', onclick: () => go(`#/venue/${venueId}`) }, 'Open the venue')),
    );
  }

  connectStream([`chat:${venueId}:${night}`, `venue:${venueId}:${night}`]);

  const list = h('div', { class: 'msgs' }, data.messages.map(messageNode));
  const input = h('input', {
    placeholder: data.archived ? 'This room is closed' : 'Message…',
    maxlength: 1000, disabled: data.archived, autocomplete: 'off',
  });

  const composer = h('form', { class: 'composer', onsubmit: async (e) => {
    e.preventDefault();
    const body = input.value.trim();
    if (!body) return;
    input.value = '';
    try {
      await api.post(`/api/chats/${venueId}/${night}/messages`, { body });
    } catch (err) {
      toast(err.message, true);
      input.value = body;
    }
  } }, input, h('button', { class: 'btn btn-primary', type: 'submit', disabled: data.archived }, '→'));

  // Live delivery. Our own message arrives on the stream too, so there is one
  // code path for rendering and no optimistic duplicate to reconcile.
  chatHandler = (payload) => {
    if (payload.venue_id !== venueId || payload.night_date !== night) return;
    if (list.querySelector(`[data-msg="${payload.id}"]`)) return;
    list.append(messageNode(payload));
    list.scrollTop = list.scrollHeight;
  };
  reactionHandler = (payload) => {
    const node = list.querySelector(`[data-msg="${payload.message_id}"] .reactions`);
    if (node) node.replaceChildren(...payload.reactions.map((r) => h('span', { class: 'reaction' }, `${r.emoji} ${r.count}`)));
  };

  render(
    h('div', { class: 'chatwrap' },
      h('header', { class: 'topbar' },
        h('button', { class: 'btn btn-sm btn-ghost', onclick: () => history.back() }, '←'),
        h('h1', {}, `${data.venue.name} — ${data.label.prefix === 'Tonight' ? 'Tonight' : data.label.weekday}`),
        h('span', { class: 'dim' }, `👥 ${data.going}`)),
      data.archived
        ? h('p', { class: 'dim center pad-2' }, 'That night is over. The room is read-only.')
        : h('p', { class: 'dim center pad-2' }, 'This room closes at 4 AM.'),
      list, composer,
    ));
  list.scrollTop = list.scrollHeight;
}

function messageNode(message) {
  const wrap = h('div', {
    class: `msg${message.is_mine ? ' mine' : ''}${message.kind === 'venue' ? ' venue' : ''}`,
    'data-msg': message.id,
  });
  if (!message.is_mine) wrap.append(avatar(message.author));
  wrap.append(h('div', {},
    !message.is_mine
      ? h('div', { class: 'who' }, `${message.author.first_name} · ${clockTime(message.created_at)}`)
      : h('div', { class: 'who' }, clockTime(message.created_at)),
    h('div', { class: 'bubble' },
      h('div', { class: `body${message.removed ? ' removed' : ''}` }, message.body),
      h('div', { class: 'reactions' },
        (message.reactions || []).map((r) => h('span', { class: `reaction${r.mine ? ' mine' : ''}` }, `${r.emoji} ${r.count}`)),
        !message.removed ? h('span', {
          class: 'reaction',
          onclick: () => api.post(`/api/messages/${message.id}/reactions`, { emoji: '👍' }).catch((e) => toast(e.message, true)),
        }, '👍') : null,
        !message.is_mine && !message.removed ? h('span', {
          class: 'reaction', onclick: () => openReport('message', message.id),
        }, '⚑') : null,
      )),
  ));
  return wrap;
}

// ── Discover ──────────────────────────────────────────────────────────
async function renderDiscover() {
  const filters = { q: '', music: '', has_promo: false, sort: 'going' };

  const results = h('div', {});
  const search = h('input', { type: 'search', placeholder: 'Search bars, neighborhoods, music…', autocomplete: 'off' });

  let debounce;
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    filters.q = search.value;
    debounce = setTimeout(load, 220);
  });

  const promoBtn = h('button', { class: 'fbtn', 'aria-pressed': 'false', onclick: () => {
    filters.has_promo = !filters.has_promo;
    promoBtn.setAttribute('aria-pressed', String(filters.has_promo));
    load();
  } }, '💥 Has a promo');

  const musicSelect = h('select', { onchange: () => { filters.music = musicSelect.value; load(); } },
    h('option', { value: '' }, 'Any music'),
    ...['hip-hop', 'house', 'edm', 'top 40', 'live', 'indie', 'punk', 'reggae', 'jazz', 'soul']
      .map((m) => h('option', { value: m }, m)));

  const sortSelect = h('select', { onchange: () => { filters.sort = sortSelect.value; load(); } },
    h('option', { value: 'going' }, 'Most going'),
    h('option', { value: 'distance' }, 'Closest'),
    h('option', { value: 'name' }, 'A–Z'));

  async function load() {
    const params = new URLSearchParams({ night: state.night, sort: filters.sort });
    if (filters.q) params.set('q', filters.q);
    if (filters.music) params.set('music', filters.music);
    if (filters.has_promo) params.set('has_promo', 'true');
    if (state.coords) { params.set('lat', state.coords.lat); params.set('lng', state.coords.lng); }

    const data = await api.get(`/api/venues/search?${params}`);
    results.replaceChildren(
      data.venues.length
        ? h('div', {}, data.venues.map(venueCard))
        : h('div', { class: 'empty' }, h('div', { class: 'big' }, '🔍'), 'Nothing matches that.'),
    );
  }

  const hoods = await api.get(`/api/geo/neighborhoods?night=${state.night}`);
  state.neighborhoods = hoods.neighborhoods;

  render(
    h('header', { class: 'topbar' }, h('h1', {}, 'Discover')),
    h('div', { class: 'section' }, search),
    h('div', { class: 'filters' }, sortSelect, musicSelect, promoBtn),
    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Neighborhoods tonight'),
      h('div', { class: 'sp-2' }),
      h('div', { class: 'hoodlist' }, hoods.neighborhoods.slice(0, 6).map((n) => h('button', {
        class: 'hoodopt', 'aria-pressed': String(n.id === state.neighborhood?.id),
        onclick: () => { state.neighborhood = n; go('#/home'); },
      },
        h('div', {}, h('div', {}, n.name), h('div', { class: 'ct' }, `${n.venue_count} venues`)),
        h('span', { class: 'ct' }, `${n.going} going`),
      )))),
    h('div', { class: 'section' }, h('div', { class: 'eyebrow' }, 'Venues')),
    results,
  );
  load();
}

// ── Activity ──────────────────────────────────────────────────────────
async function renderActivity() {
  const [rsvps, notifications, friends] = await Promise.all([
    api.get('/api/rsvps/mine'),
    api.get('/api/notifications'),
    api.get(`/api/friends/tonight?night=${state.night}`).catch(() => ({ venues: [] })),
  ]);

  state.unread = notifications.unread;
  paintBadge();
  if (notifications.unread) {
    api.post('/api/notifications/read', { all: true })
      .then(() => { state.unread = 0; paintBadge(); })
      .catch(() => {});
  }

  render(
    h('header', { class: 'topbar' }, h('h1', {}, 'Activity')),

    h('div', { class: 'section' }, h('div', { class: 'eyebrow' }, 'Your nights')),
    rsvps.rsvps.length
      ? h('div', {}, rsvps.rsvps.map((r) => h('div', {
          class: 'listrow', onclick: () => go(`#/venue/${r.venue.id}`),
        },
          h('div', { class: 'avatar' }, initials(r.venue.name)),
          h('div', { class: 'grow' },
            h('div', { class: 'ttl' }, r.venue.name),
            h('div', { class: 'sub' },
              `${r.label.prefix === 'Tonight' ? 'Tonight' : r.label.weekday}, ${r.label.date_label} · ${r.going} going${r.rank ? ` · #${r.rank}` : ''}`)),
          h('button', { class: 'btn btn-sm btn-ghost', onclick: async (e) => {
            e.stopPropagation();
            await api.del('/api/rsvps', { venue_id: r.venue.id, night_date: r.night_date });
            toast(`Cancelled ${r.venue.name}.`);
            renderActivity();
          } }, 'Cancel'),
        )))
      : h('div', { class: 'empty' }, "You haven't called a night yet."),

    friends.venues.length
      ? h('div', {},
          h('div', { class: 'section' }, h('div', { class: 'eyebrow' }, 'Friends tonight')),
          friends.venues.map((v) => h('div', { class: 'listrow', onclick: () => go(`#/venue/${v.venue_id}`) },
            h('div', { class: 'grow' },
              h('div', { class: 'ttl' }, v.venue_name),
              h('div', { class: 'sub' }, `${v.friends.length} ${v.friends.length === 1 ? 'friend is' : 'friends are'} going · ${v.friends.map((f) => f.first_name).join(', ')}`)))))
      : null,

    h('div', { class: 'section' }, h('div', { class: 'eyebrow' }, 'Notifications')),
    notifications.notifications.length
      ? h('div', {}, notifications.notifications.map((n) => h('div', { class: `notif${n.read ? '' : ' unread'}` },
          h('div', { class: 'grow' },
            h('div', { class: 't' }, n.title),
            n.body ? h('div', { class: 'b' }, n.body) : null,
            h('div', { class: 'ts' }, timeAgo(n.created_at))))))
      : h('div', { class: 'empty' }, 'Nothing yet.'),
  );
}

// ── Profile & settings ────────────────────────────────────────────────
async function renderProfile() {
  const me = await api.get('/api/me');
  state.user = me.user;
  const user = state.user;
  const rsvps = await api.get('/api/rsvps/mine').catch(() => ({ rsvps: [] }));
  const tonight = rsvps.rsvps.filter((r) => r.night_date === state.night);

  render(
    h('header', { class: 'topbar' }, h('h1', {}, 'You')),
    h('div', { class: 'section center' },
      avatar(user, 'avatar'),
      h('h1', { class: 'mt-3' }, `${user.first_name}, ${user.age}`),
      h('div', { class: 'dim' }, `📍 ${state.neighborhood?.name || '—'}`),
      user.bio ? h('p', { class: 'muted mt-2' }, user.bio) : null,
      user.interests.length
        ? h('div', { class: 'dim mt-2' }, user.interests.join(' · '))
        : null,
      tonight.length
        ? h('div', { class: 'chip chip-going mt-3' },
            `Tonight: ${tonight.map((r) => r.venue.name).join(', ')} ✓`)
        : null,
    ),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Settings'),
      settingLink('Privacy & visibility', 'Who sees you and your plans', () => go('#/settings/privacy')),
      settingLink('Blocked users', 'People you have blocked', () => go('#/settings/blocked')),
      settingLink('Edit profile', 'Name, bio, photo, interests', openEditProfile),
    ),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'For venues'),
      user.role === 'VENUE_ADMIN' || user.role === 'PLATFORM_ADMIN'
        ? settingLink('Venue dashboard', 'Tonight\'s crowd, rank, promotions', () => go('#/dashboard'))
        : null,
      settingLink('Own a bar?', 'Claim your venue and get verified', () => go('#/claim')),
      user.role === 'PLATFORM_ADMIN'
        ? settingLink('Admin', 'Verification queue, reports, analytics', () => go('#/admin'))
        : null,
    ),

    h('div', { class: 'section' },
      h('p', { class: 'dim' },
        'Tonight never shares your location. Other people only ever see the venue you chose, never where you are.'),
      h('div', { class: 'sp-5' }),
      h('button', { class: 'btn btn-ghost btn-block', onclick: async () => {
        await api.post('/api/auth/logout', {});
        state.user = null;
        source?.close();
        location.hash = '#/';
        renderWelcome();
      } }, 'Log out'),
    ),
  );
}

function settingLink(label, sub, onclick) {
  return h('div', { class: 'setting', onclick, class: 'clickable' },
    h('div', {}, h('div', { class: 'lab' }, label), h('div', { class: 'sub' }, sub)),
    h('span', { class: 'dim' }, '›'));
}

function openEditProfile() {
  const user = state.user;
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      const res = await api.patch('/api/me', {
        first_name: data.first_name,
        bio: data.bio,
        profile_photo_url: data.profile_photo_url || undefined,
        interests: data.interests ? data.interests.split(',').map((s) => s.trim()).filter(Boolean) : [],
      });
      state.user = res.user;
      panel.close();
      toast('Profile updated.');
      renderProfile();
    } catch (err) { toast(err.message, true); }
  } },
    h('label', { class: 'field' }, h('span', {}, 'First name'),
      h('input', { name: 'first_name', value: user.first_name, maxlength: 40 })),
    h('label', { class: 'field' }, h('span', {}, 'Bio'),
      h('textarea', { name: 'bio', maxlength: 280 }, user.bio || '')),
    h('label', { class: 'field' }, h('span', {}, 'Photo URL'),
      h('input', { name: 'profile_photo_url', type: 'url', value: user.profile_photo_url || '' })),
    h('label', { class: 'field' }, h('span', {}, 'Interests (comma separated)'),
      h('input', { name: 'interests', value: user.interests.join(', ') })),
    h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Save'),
  );
  const panel = sheet('Edit profile', form);
}

async function renderPrivacy() {
  const me = await api.get('/api/me');
  const privacy = me.user.privacy;

  async function update(patch) {
    try {
      await api.patch('/api/me/privacy', patch);
      toast('Saved.');
    } catch (err) { toast(err.message, true); }
  }

  const toggle = (key, label, sub) => h('div', { class: 'setting' },
    h('div', {}, h('div', { class: 'lab' }, label), h('div', { class: 'sub' }, sub)),
    h('label', { class: 'toggle' },
      h('input', { type: 'checkbox', checked: privacy[key], onchange: (e) => update({ [key]: e.target.checked }) }),
      h('span', { class: 'track' })));

  const choice = (key, label, sub, options) => h('div', { class: 'setting' },
    h('div', {}, h('div', { class: 'lab' }, label), h('div', { class: 'sub' }, sub)),
    h('select', { onchange: (e) => update({ [key]: e.target.value }) },
      ...options.map(([value, text]) => h('option', { value, selected: privacy[key] === value }, text))));

  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/profile') }, '←'),
      h('h1', {}, 'Privacy')),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Who can see you'),
      choice('profile_visibility', 'Profile visibility', 'Who can open your profile', [
        ['everyone', 'Everyone'], ['attendees', 'Same bar only'], ['nobody', 'Nobody']]),
      toggle('show_in_people_going', 'Show me in People Going', 'Your face on the venue page'),
      choice('rsvp_visibility', 'My plans', 'Who sees where you are going', [
        ['everyone', 'Everyone'], ['friends', 'Friends'], ['nobody', 'Nobody']]),
      choice('who_can_message', 'Who can message me', '', [
        ['everyone', 'Everyone'], ['attendees', 'Same bar only'], ['nobody', 'Nobody']]),
    ),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Notifications'),
      toggle('notify_trending', 'Trending venues', 'Milestones and #1 changes'),
      toggle('notify_promotions', 'Promotions', 'Deals from bars you RSVP to'),
      toggle('notify_friends', 'Friend activity', 'When a friend calls a night'),
      toggle('notify_chat', 'Chat', 'Venue announcements in your rooms'),
    ),

    h('div', { class: 'section' },
      h('p', { class: 'dim' },
        'Turning off "Show me in People Going" removes you from the list but still counts you in the number — the crowd count stays honest either way.')),
  );
}

async function renderBlocked() {
  const data = await api.get('/api/blocks');
  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/profile') }, '←'),
      h('h1', {}, 'Blocked')),
    data.blocked.length
      ? h('div', {}, data.blocked.map((user) => h('div', { class: 'listrow' },
          avatar(user), h('div', { class: 'grow' }, h('div', { class: 'ttl' }, user.first_name)),
          h('button', { class: 'btn btn-sm btn-ghost', onclick: async () => {
            await api.del('/api/blocks', { user_id: user.id });
            toast('Unblocked.');
            renderBlocked();
          } }, 'Unblock'))))
      : h('div', { class: 'empty' }, 'Nobody blocked.'),
  );
}

async function renderUser(userId) {
  let data;
  try {
    data = await api.get(`/api/users/${userId}`);
  } catch (err) { return render(errorScreen(err)); }
  const user = data.user;

  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => history.back() }, '←'),
      h('h1', {}, user.first_name)),
    h('div', { class: 'section center' },
      avatar(user),
      h('h1', { class: 'mt-3' }, `${user.first_name}, ${user.age}`),
      user.bio ? h('p', { class: 'muted mt-2' }, user.bio) : null,
      user.interests?.length ? h('div', { class: 'dim mt-2' }, user.interests.join(' · ')) : null,
      user.tonight?.length
        ? h('div', { class: 'chip chip-going mt-3' },
            `Tonight: ${user.tonight.map((v) => v.name).join(', ')} ✓`)
        : null,
    ),
    !user.is_self
      ? h('div', { class: 'section stack' },
          h('button', { class: `btn btn-block ${user.following ? 'btn-going' : 'btn-ghost'}`, onclick: async (e) => {
            try {
              user.following
                ? await api.del('/api/follows', { user_id: user.id })
                : await api.post('/api/follows', { user_id: user.id });
              user.following = !user.following;
              e.target.textContent = user.following ? 'Following ✓' : 'Follow';
              e.target.className = `btn btn-block ${user.following ? 'btn-going' : 'btn-ghost'}`;
            } catch (err) { toast(err.message, true); }
          } }, user.following ? 'Following ✓' : 'Follow'),
          h('button', { class: 'btn btn-ghost btn-block', onclick: async () => {
            if (!confirm(`Block ${user.first_name}? They will disappear from your rooms and lists, and you from theirs.`)) return;
            await api.post('/api/blocks', { user_id: user.id });
            toast('Blocked.');
            history.back();
          } }, 'Block'),
          h('button', { class: 'btn btn-danger btn-block', onclick: () => openReport('user', user.id) }, 'Report'),
        )
      : null,
  );
}

// ── Reporting ─────────────────────────────────────────────────────────
const REASONS = [
  ['harassment', 'Harassment or bullying'],
  ['spam', 'Spam'],
  ['impersonation', 'Impersonation'],
  ['underage', 'Underage user'],
  ['violence', 'Violence or threats'],
  ['sexual_content', 'Sexual content'],
  ['false_information', 'False information'],
  ['other', 'Something else'],
];

function openReport(targetType, targetId) {
  const select = h('select', {}, REASONS.map(([value, label]) => h('option', { value }, label)));
  const details = h('textarea', { placeholder: 'Anything else we should know? (optional)', maxlength: 1000 });
  const panel = sheet(`Report this ${targetType}`,
    h('label', { class: 'field' }, h('span', {}, 'Reason'), select),
    h('label', { class: 'field' }, h('span', {}, 'Details'), details),
    h('button', { class: 'btn btn-primary btn-block', onclick: async () => {
      try {
        await api.post('/api/reports', {
          target_type: targetType, target_id: targetId,
          reason: select.value, details: details.value || undefined,
        });
        panel.close();
        toast('Reported. We will take a look.');
      } catch (err) { toast(err.message, true); }
    } }, 'Send report'),
    h('p', { class: 'dim mt-3' },
      'Reports are reviewed by a person. We will let you know when it is resolved.'),
  );
}

function errorScreen(err) {
  return h('div', {},
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/home') }, '←'), h('h1', {}, 'Hmm')),
    h('div', { class: 'empty' }, h('div', { class: 'big' }, '🚧'), err.message));
}

// ── Venue dashboard ───────────────────────────────────────────────────
async function renderVenuePicker() {
  const data = await api.get('/api/venue/mine');
  if (data.venues.length === 1) return go(`#/dashboard/${data.venues[0].id}`);

  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/profile') }, '←'),
      h('h1', {}, 'Your venues')),
    data.venues.length
      ? h('div', {}, data.venues.map((venue) => h('div', {
          class: 'listrow', onclick: () => go(`#/dashboard/${venue.id}`),
        },
          h('div', { class: 'avatar' }, initials(venue.name)),
          h('div', { class: 'grow' },
            h('div', { class: 'ttl' }, venue.name),
            h('div', { class: 'sub' }, venue.verified ? '✔ Verified' : venue.verification_status)))))
      : h('div', { class: 'empty' }, h('div', { class: 'big' }, '🍸'),
          'You do not manage a venue yet.', h('br'),
          h('button', { class: 'btn btn-primary mt-5', onclick: () => go('#/claim') },
            'Claim your venue')),
  );
}

async function renderDashboard(venueId) {
  let data;
  try {
    data = await api.get(`/api/venue/${venueId}/dashboard?night=${state.night}`);
  } catch (err) { return render(errorScreen(err)); }

  connectStream([`venue:${venueId}:${state.night}`]);
  const t = data.tonight;

  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/profile') }, '←'),
      h('h1', {}, data.venue.name),
      data.venue.verified ? h('span', { class: 'chip chip-verified' }, '✔') : null),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, data.label.full),
      h('div', { class: 'sp-3' }),
      h('div', { class: 'statgrid' },
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'People going'),
          h('div', { class: 'v' }, h('span', { 'data-count-for': venueId }, t.going.toLocaleString()))),
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Rank'),
          h('div', { class: 'v' }, t.rank ? `#${t.rank}` : '—'),
          h('div', { class: 'sub dim' }, `of ${t.of} in ${data.venue.neighborhood}`)),
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Growth · last hour'),
          h('div', { class: 'v' }, `+${t.growth_last_hour}`),
          h('div', { class: 'sub dim' }, `${t.growth_percent}% · ${t.cancellations_last_hour} cancelled`)),
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Engagement'),
          h('div', { class: 'v sm' }, `${t.chat_participants} in chat`),
          h('div', { class: 'sub dim' }, `${t.promotion_views_24h} promo views · 24h`)),
      )),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, `Leaderboard — ${data.venue.neighborhood}`),
      h('div', { class: 'sp-2' }),
      data.leaderboard.map((row) => h('div', { class: `lbrow${row.is_you ? ' you' : ''}` },
        h('span', { class: 'pos' }, row.rank),
        h('span', { class: 'nm' }, row.name, row.is_you ? ' — you' : ''),
        h('span', { class: 'ct' }, row.going.toLocaleString()))),
      t.rank > 1
        ? h('p', { class: 'dim mt-3' },
            `You are ${(data.leaderboard[0].going - t.going).toLocaleString()} behind #1. A promotion published before 9 PM is the fastest way to close that.`)
        : h('p', { class: 'dim mt-3' }, "🏆 You're #1 tonight."),
    ),

    h('div', { class: 'section' },
      h('div', { class: 'row-between' },
        h('div', { class: 'eyebrow' }, 'Promotions'),
        h('button', { class: 'btn btn-sm btn-primary', onclick: () => openPromotionForm(venueId) }, '+ New')),
      h('div', { class: 'sp-3' }),
      data.promotions.length
        ? h('div', { class: 'stack' }, data.promotions.map((p) => h('div', { class: 'card' },
            h('div', { class: 'row-between' },
              h('div', {}, h('b', {}, p.title),
                p.description ? h('div', { class: 'dim' }, p.description) : null,
                h('div', { class: 'dim' }, `${clockTime(p.starts_at)} – ${clockTime(p.ends_at)} · ${p.audience.join(', ')}`)),
              h('button', { class: 'btn btn-sm btn-ghost', onclick: async () => {
                await api.patch(`/api/venue/${venueId}/promotions/${p.id}`, { active: !p.active });
                renderDashboard(venueId);
              } }, p.active ? 'Pause' : 'Resume')))))
        : h('p', { class: 'dim' }, 'No promotions yet. A tonight-only deal is the lever when you are behind.'),
    ),

    h('div', { class: 'section' },
      h('button', { class: 'btn btn-ghost btn-block', onclick: () => go(`#/chat/${venueId}/${state.night}`) },
        '💬 Open tonight\'s room'),
      h('p', { class: 'dim mt-2' },
        'Verified venues get 2 announcements per night in their room. Beyond that, publish to your page instead.')),
  );
}

function openPromotionForm(venueId) {
  const start = new Date();
  const end = new Date(Date.now() + 3 * 3600_000);
  const audiences = new Set(['venue_page', 'home_feed']);

  const chips = h('div', { class: 'filters wrap flush' },
    [['venue_page', 'Venue page'], ['home_feed', 'Home feed'], ['rsvp_users', 'People going'],
     ['nearby_users', 'Nearby users'], ['venue_chat', 'The room']]
      .map(([value, label]) => {
        const btn = h('button', {
          type: 'button', class: 'fbtn', 'aria-pressed': String(audiences.has(value)),
          onclick: () => {
            audiences.has(value) ? audiences.delete(value) : audiences.add(value);
            btn.setAttribute('aria-pressed', String(audiences.has(value)));
          },
        }, label);
        return btn;
      }));

  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      const res = await api.post(`/api/venue/${venueId}/promotions`, {
        title: data.title,
        description: data.description || undefined,
        starts_at: new Date(data.starts_at).toISOString(),
        ends_at: new Date(data.ends_at).toISOString(),
        audience: [...audiences],
      });
      panel.close();
      toast(res.notified ? `Published — ${res.notified} people notified.` : 'Published.');
      renderDashboard(venueId);
    } catch (err) { toast(err.message, true); }
  } },
    h('label', { class: 'field' }, h('span', {}, 'Title'),
      h('input', { name: 'title', required: true, maxlength: 80, placeholder: '$5 Tequila Shots' })),
    h('label', { class: 'field' }, h('span', {}, 'Details'),
      h('textarea', { name: 'description', maxlength: 500, placeholder: 'Tonight only, 9–10 PM.' })),
    h('label', { class: 'field' }, h('span', {}, 'Starts'),
      h('input', { name: 'starts_at', type: 'datetime-local', required: true, value: localInput(start) })),
    h('label', { class: 'field' }, h('span', {}, 'Ends'),
      h('input', { name: 'ends_at', type: 'datetime-local', required: true, value: localInput(end) })),
    h('label', { class: 'field' }, h('span', {}, 'Who sees it')), chips,
    h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Publish'),
    h('p', { class: 'dim mt-3' },
      'Push notifications are capped at 2 per venue per night, and people who turned promotions off never receive them.'),
  );
  const panel = sheet('New promotion', form);
}

function localInput(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// ── Venue claim ───────────────────────────────────────────────────────
async function renderClaim() {
  const existing = await api.get('/api/venue-claims/mine').catch(() => ({ claims: [] }));
  const venues = await api.get(`/api/venues/search?night=${state.night}`);

  const select = h('select', { name: 'venue_id' },
    h('option', { value: '' }, 'Not listed / new venue'),
    ...venues.venues.map((v) => h('option', { value: v.id }, `${v.name} — ${v.neighborhood}`)));

  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      await api.post('/api/venue-claims', {
        venue_id: data.venue_id ? Number(data.venue_id) : undefined,
        business_name: data.business_name,
        address: data.address,
        business_phone: data.business_phone,
        business_email: data.business_email,
        website: data.website || undefined,
        license_number: data.license_number,
        contact_name: data.contact_name,
        contact_role: data.contact_role || undefined,
        proof_url: data.proof_url || undefined,
      });
      toast('Submitted. We review claims within 2 business days.');
      renderClaim();
    } catch (err) {
      toast(err.message, true);
      if (err.fields) {
        for (const [name, message] of Object.entries(err.fields)) {
          form.querySelector(`[name="${name}"]`)?.closest('.field')?.append(h('div', { class: 'field-error' }, message));
        }
      }
    }
  } },
    h('label', { class: 'field' }, h('span', {}, 'Which venue?'), select),
    h('label', { class: 'field' }, h('span', {}, 'Business name'), h('input', { name: 'business_name', required: true })),
    h('label', { class: 'field' }, h('span', {}, 'Street address'), h('input', { name: 'address', required: true })),
    h('label', { class: 'field' }, h('span', {}, 'Business phone'), h('input', { name: 'business_phone', type: 'tel', required: true })),
    h('label', { class: 'field' }, h('span', {}, 'Business email'), h('input', { name: 'business_email', type: 'email', required: true })),
    h('label', { class: 'field' }, h('span', {}, 'Website'), h('input', { name: 'website', type: 'url' })),
    h('label', { class: 'field' }, h('span', {}, 'Business licence / tax id'), h('input', { name: 'license_number', required: true })),
    h('label', { class: 'field' }, h('span', {}, 'Your name'), h('input', { name: 'contact_name', required: true })),
    h('label', { class: 'field' }, h('span', {}, 'Your role'), h('input', { name: 'contact_role', placeholder: 'General Manager' })),
    h('label', { class: 'field' }, h('span', {}, 'Proof of ownership (link)'), h('input', { name: 'proof_url', type: 'url' })),
    h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Submit claim'),
  );

  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/profile') }, '←'),
      h('h1', {}, 'Claim your venue')),

    existing.claims.length
      ? h('div', { class: 'section' },
          h('div', { class: 'eyebrow' }, 'Your claims'),
          h('div', { class: 'sp-2' }),
          h('div', { class: 'stack' }, existing.claims.map((c) => h('div', { class: 'card' },
            h('b', {}, c.venue_name || c.business_name),
            h('div', { class: 'dim' }, `${c.status.replace('_', ' ')} · submitted ${timeAgo(c.created_at)} ago`),
            c.admin_notes ? h('div', { class: 'muted mt-2' }, c.admin_notes) : null))))
      : null,

    h('div', { class: 'section' },
      h('p', { class: 'muted' },
        'Verified venues get a badge, a dashboard with tonight\'s crowd and rank, promotion tools, and the right to notify people who RSVP.'),
      h('p', { class: 'dim mt-2' },
        'We verify by calling the number on your public website and checking your licence — so use real details.'),
      h('div', { class: 'sp-5' }),
      form),
  );
}

// ── Admin ─────────────────────────────────────────────────────────────
async function renderAdmin() {
  let overview, claims, reports;
  try {
    [overview, claims, reports] = await Promise.all([
      api.get('/api/admin/overview'),
      api.get('/api/admin/claims?status=pending'),
      api.get('/api/admin/reports?status=open'),
    ]);
  } catch (err) { return render(errorScreen(err)); }

  render(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => go('#/profile') }, '←'),
      h('h1', {}, 'Admin')),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Platform'),
      h('div', { class: 'sp-3' }),
      h('div', { class: 'statgrid' },
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Weekly active RSVPs'),
          h('div', { class: 'v' }, overview.users.weekly_active_rsvps.toLocaleString()),
          h('div', { class: 'sub dim' }, 'the north-star metric')),
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'RSVPs tonight'),
          h('div', { class: 'v' }, overview.rsvps.tonight.toLocaleString()),
          h('div', { class: 'sub dim' }, `${overview.rsvps.per_active_user} per active user`)),
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Users'),
          h('div', { class: 'v' }, overview.users.total.toLocaleString()),
          h('div', { class: 'sub dim' }, `+${overview.users.new_24h} today · ${overview.users.suspended} suspended · ${overview.users.banned} banned`)),
        h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Venues'),
          h('div', { class: 'v' }, overview.venues.total),
          h('div', { class: 'sub dim' }, `${overview.venues.verified} verified · ${overview.venues.active_tonight} active tonight`)),
      )),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, `Verification queue (${claims.claims.length})`),
      claims.claims.length
        ? h('div', { class: 'stack mt-3' }, claims.claims.map((claim) => h('div', { class: 'card' },
            h('b', {}, claim.venue_name || claim.business_name),
            h('div', { class: 'dim' }, `${claim.address} · licence ${claim.license_number}`),
            h('div', { class: 'dim' }, `${claim.contact_name}${claim.contact_role ? ` (${claim.contact_role})` : ''} · ${claim.business_email} · ${claim.business_phone}`),
            h('div', { class: 'dim' }, `Claimant: ${claim.claimant_name}, member since ${claim.claimant_since?.slice(0, 10)}, ${claim.claimant_reports} reports against`),
            claim.admin_notes ? h('div', { class: 'form-error mt-2' }, '⚠ ' + claim.admin_notes) : null,
            h('div', { class: 'row row mt-3 gap-2' },
              h('button', { class: 'btn btn-sm btn-primary', onclick: () => decideClaim(claim.id, 'approve') }, 'Approve'),
              h('button', { class: 'btn btn-sm btn-ghost', onclick: () => decideClaim(claim.id, 'request_info') }, 'Need info'),
              h('button', { class: 'btn btn-sm btn-danger', onclick: () => decideClaim(claim.id, 'reject') }, 'Reject')))))
        : h('p', { class: 'dim mt-2' }, 'Nothing pending.')),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, `Open reports (${reports.reports.length})`),
      reports.reports.length
        ? h('div', { class: 'stack mt-3' }, reports.reports.map((report) => h('div', { class: 'card' },
            h('div', { class: 'row-between' },
              h('b', {}, `${report.severity} · ${report.target_type} · ${report.reason.replace('_', ' ')}`),
              h('span', { class: 'dim' }, timeAgo(report.created_at))),
            report.target_preview
              ? h('div', { class: 'muted mt-2 t-13' },
                  report.target_preview.kind === 'message'
                    ? `"${report.target_preview.body}" — ${report.target_preview.author} in ${report.target_preview.venue}`
                    : `${report.target_preview.name || report.target_preview.first_name} (${report.target_preview.status})`)
              : null,
            report.details ? h('div', { class: 'dim mt-1' }, `Reporter: ${report.details}`) : null,
            report.report_count > 1 ? h('div', { class: 'chip chip-hot mt-2' }, `${report.report_count} reports on this target`) : null,
            h('div', { class: 'row row mt-3 gap-2 wrap' },
              h('button', { class: 'btn btn-sm btn-ghost', onclick: () => decideReport(report.id, 'dismiss') }, 'Dismiss'),
              report.target_type === 'message'
                ? h('button', { class: 'btn btn-sm btn-ghost', onclick: () => decideReport(report.id, 'remove_content') }, 'Remove')
                : null,
              h('button', { class: 'btn btn-sm btn-ghost', onclick: () => decideReport(report.id, 'warn') }, 'Warn'),
              h('button', { class: 'btn btn-sm btn-danger', onclick: () => decideReport(report.id, 'suspend_user') }, 'Suspend'),
              h('button', { class: 'btn btn-sm btn-danger', onclick: () => decideReport(report.id, 'ban_user') }, 'Ban')))))
        : h('p', { class: 'dim mt-2' }, 'Queue is clear.')),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Markets tonight'),
      h('div', { class: 'sp-2' }),
      overview.markets.map((m, i) => h('div', { class: 'lbrow' },
        h('span', { class: 'pos' }, i + 1),
        h('span', { class: 'nm' }, `${m.neighborhood}, ${m.city}`),
        h('span', { class: 'ct' }, m.going.toLocaleString())))),

    h('div', { class: 'section' },
      h('div', { class: 'eyebrow' }, 'Top venues'),
      h('div', { class: 'sp-2' }),
      overview.top_venues.map((v, i) => h('div', { class: 'lbrow' },
        h('span', { class: 'pos' }, i + 1),
        h('span', { class: 'nm' }, `${v.name} · ${v.neighborhood}`),
        h('span', { class: 'ct' }, v.going.toLocaleString())))),
  );

  async function decideClaim(id, decision) {
    const notes = decision === 'approve' ? '' : prompt(`Note for the claimant (${decision}):`) ?? '';
    try {
      await api.post(`/api/admin/claims/${id}/decide`, { decision, notes: notes || undefined });
      toast(`Claim ${decision}d.`);
      renderAdmin();
    } catch (err) { toast(err.message, true); }
  }

  async function decideReport(id, decision) {
    const notes = prompt(`Note for the record (${decision}):`) ?? '';
    try {
      await api.post(`/api/admin/reports/${id}/decide`, { decision, notes: notes || undefined });
      toast('Recorded.');
      renderAdmin();
    } catch (err) { toast(err.message, true); }
  }
}

boot().catch((err) => {
  render(h('div', { class: 'empty' }, h('div', { class: 'big' }, '🚧'),
    'Could not start: ' + err.message));
});
