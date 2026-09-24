// Tonight — HTTP entry point. Zero npm dependencies: node:http, node:sqlite,
// node:crypto. See docs/04-api-architecture.md for the request pipeline.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, dirname, extname, normalize as normalizePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openDatabase } from './db.js';
import { resolveUser } from './auth.js';
import { readJsonBody, sendError, sendJson, clientIp, corsHeaders, SECURITY_HEADERS } from './lib/http.js';
import { ApiError, notFound } from './lib/errors.js';
import { consume } from './lib/ratelimit.js';
import routes from './routes/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(here, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

// ── Router ────────────────────────────────────────────────────────────────
// Routes declare `GET /api/venues/:id`; the compiled matcher pulls params out.
const compiled = routes.map(([method, pattern, handler, options = {}]) => {
  const segments = pattern.split('/').filter(Boolean);
  return { method, segments, handler, options, pattern };
});

function matchRoute(method, pathname) {
  const parts = pathname.split('/').filter(Boolean);
  for (const route of compiled) {
    if (route.method !== method) continue;
    if (route.segments.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      const seg = route.segments[i];
      if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(parts[i]);
      else if (seg !== parts[i]) { ok = false; break; }
    }
    if (ok) return { route, params };
  }
  return null;
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    try {
      if (url.pathname.startsWith('/api/')) {
        for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      }
      if (!url.pathname.startsWith('/api/')) return await serveStatic(url.pathname, res);

      const matched = matchRoute(req.method, url.pathname);
      if (!matched) throw notFound(`No route for ${req.method} ${url.pathname}`);

      const user = resolveUser(req);
      const ip = clientIp(req);
      // Authenticated callers are limited per account, so one bad actor can't
      // burn a whole coffee shop's shared IP budget.
      consume(matched.route.options.limit || 'default', user ? `u${user.id}` : ip);

      const ctx = {
        req,
        res,
        user,
        ip,
        params: matched.params,
        query: Object.fromEntries(url.searchParams),
        body: await readJsonBody(req),
      };

      const result = await matched.route.handler(ctx);
      // Handlers that own the socket (SSE) return undefined.
      if (result === undefined || res.headersSent) return;

      const { status = 200, headers = {}, ...payload } = result;
      if (headers['Set-Cookie']) res.setHeader('Set-Cookie', headers['Set-Cookie']);
      sendJson(res, status, payload.body !== undefined ? payload.body : payload);
    } catch (err) {
      if (res.headersSent) { try { res.end(); } catch { /* client gone */ } return; }
      sendError(res, err);
    }
  });
}

async function serveStatic(pathname, res) {
  const clean = normalizePath(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(PUBLIC_DIR, clean === '/' ? 'index.html' : clean);
  if (!filePath.startsWith(PUBLIC_DIR)) throw new ApiError(403, 'forbidden', 'Nope.');

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, 'index.html');
  } catch {
    // Client-side routes (/venue/12, /admin) fall through to the app shell.
    filePath = join(PUBLIC_DIR, 'index.html');
  }

  const body = await readFile(filePath);
  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=300',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  openDatabase();
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, () => {
    console.log(`\n  Tonight — where is everyone going?\n  http://localhost:${port}\n`);
  });
}
