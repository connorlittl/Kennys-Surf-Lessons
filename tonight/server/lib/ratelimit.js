// Fixed-window counters, keyed by route class + IP (or user id once known).
// In-process by design for the MVP; the key scheme moves to Redis unchanged
// when a second app server appears.
import { rateLimited } from './errors.js';

const buckets = new Map();

export const LIMITS = {
  login:        { max: 10,  windowMs: 15 * 60_000 },
  signup:       { max: 5,   windowMs: 60 * 60_000 },
  verify_send:  { max: 3,   windowMs: 10 * 60_000 },
  rsvp:         { max: 30,  windowMs: 10 * 60_000 },
  message:      { max: 10,  windowMs: 30_000 },
  report:       { max: 10,  windowMs: 60 * 60_000 },
  promotion:    { max: 20,  windowMs: 60 * 60_000 },
  default:      { max: 300, windowMs: 60_000 },
};

export function consume(routeClass, identity) {
  const limit = LIMITS[routeClass] || LIMITS.default;
  const key = `${routeClass}:${identity}`;
  const nowMs = Date.now();
  const entry = buckets.get(key);

  if (!entry || nowMs >= entry.resetAt) {
    buckets.set(key, { count: 1, resetAt: nowMs + limit.windowMs });
    return;
  }
  if (entry.count >= limit.max) {
    const secs = Math.ceil((entry.resetAt - nowMs) / 1000);
    throw rateLimited(`Too many requests. Try again in ${secs}s.`);
  }
  entry.count += 1;
}

export function resetLimits() { buckets.clear(); }

// Keep the map from growing without bound in a long-running process.
const sweep = setInterval(() => {
  const nowMs = Date.now();
  for (const [key, entry] of buckets) if (nowMs >= entry.resetAt) buckets.delete(key);
}, 60_000);
sweep.unref?.();
