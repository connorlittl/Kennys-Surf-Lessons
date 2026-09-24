// Thin request/response helpers over node:http.
import { ApiError } from './errors.js';

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: https:; style-src 'self'; script-src 'self'; connect-src 'self'",
};

/**
 * The Expo client runs on its own origin, so the API has to say who may call
 * it. Allow-list only — never `*` alongside credentials — and echo the origin
 * so cookie-based web clients keep working next to Bearer ones.
 */
export function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin) return {};
  const allowed = (process.env.TONIGHT_ALLOWED_ORIGINS
    || 'http://localhost:8081,http://localhost:4400,http://localhost:19006')
    .split(',').map((o) => o.trim());
  if (!allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    Vary: 'Origin',
  };
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

export function sendError(res, err) {
  if (err instanceof ApiError) {
    return sendJson(res, err.status, {
      error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) },
    });
  }
  console.error('[unhandled]', err);
  return sendJson(res, 500, {
    error: { code: 'internal_error', message: 'Something went wrong on our end.' },
  });
}

const MAX_BODY = 256 * 1024;

export async function readJsonBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413, 'payload_too_large', 'Request body too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  // Requiring JSON content-type on mutations is half of the CSRF defence:
  // a cross-origin HTML form cannot set it without a preflight.
  const type = req.headers['content-type'] || '';
  if (!type.includes('application/json')) {
    throw new ApiError(415, 'unsupported_media_type', 'Send JSON with Content-Type: application/json.');
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'validation_error', 'Body is not valid JSON.');
  }
}

export function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}
