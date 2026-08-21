// Night math. A "night" runs 4 AM → 4 AM local, so a 2 AM Saturday message
// still belongs to Friday night — which is how people actually talk about it.
export const NIGHT_ROLLOVER_HOUR = 4;

/** The night_date (YYYY-MM-DD) that a moment belongs to. */
export function nightDateFor(date = new Date(), timezone = 'America/Los_Angeles') {
  const local = new Date(date.toLocaleString('en-US', { timeZone: timezone }));
  if (local.getHours() < NIGHT_ROLLOVER_HOUR) local.setDate(local.getDate() - 1);
  return isoDate(local);
}

/** Rolling strip of nights for the date picker, starting with tonight. */
export function nightStrip(count = 7, from = new Date(), timezone = 'America/Los_Angeles') {
  const start = nightDateFor(from, timezone);
  const [y, m, d] = start.split('-').map(Number);
  const out = [];
  for (let i = 0; i < count; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i));
    out.push({
      night_date: isoDateUTC(day),
      weekday: day.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      day: day.getUTCDate(),
      is_tonight: i === 0,
    });
  }
  return out;
}

/** Human label: "Tonight — Friday, Aug 21". */
export function nightLabel(nightDate, todayNight = nightDateFor()) {
  const [y, m, d] = nightDate.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  const weekday = day.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const md = day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const prefix = nightDate === todayNight ? 'Tonight' : weekday;
  return { prefix, weekday, date_label: md, full: `${prefix} — ${weekday}, ${md}` };
}

export function isValidNightDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

/** ISO timestamp used for every created_at/updated_at in the schema. */
export function now() { return new Date().toISOString(); }

export function minutesAgo(mins) {
  return new Date(Date.now() - mins * 60_000).toISOString();
}

export function ageFrom(dateOfBirth) {
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;
  const diff = Date.now() - dob.getTime();
  return Math.floor(diff / (365.2425 * 24 * 3600 * 1000));
}

function isoDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function isoDateUTC(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function pad(n) { return String(n).padStart(2, '0'); }
