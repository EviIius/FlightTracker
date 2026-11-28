/**
 * Production entry point: one Node process serves the built frontend (dist/) and the API.
 * Runs anywhere Node 22 runs — a VPS, Fly.io, Render, Railway, a home server, Docker.
 *
 *   npm run build && npm start          # http://localhost:8787
 */
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib';
import { loadConfig } from './config.ts';
import { createApiHandler } from './handler.ts';

// Settings from a local .env file (see .env.example). Real environment variables win.
if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
const handleApi = createApiHandler({ config });
const staticRoot = config.staticDir ? resolve(config.staticDir) : null;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest)|image\/svg)/;

type Encoding = 'br' | 'gzip' | 'identity';
const compressedCache = new Map<string, Buffer>();

function pickEncoding(req: IncomingMessage): Encoding {
  const accept = String(req.headers['accept-encoding'] ?? '');
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return 'identity';
}

function compress(body: Buffer, encoding: Encoding, cacheKey?: string): Buffer {
  if (encoding === 'identity' || body.length < 1024) return body;
  const key = cacheKey ? `${encoding}:${cacheKey}` : undefined;
  const cached = key ? compressedCache.get(key) : undefined;
  if (cached) return cached;
  const out =
    encoding === 'br'
      ? brotliCompressSync(body, { params: { [zlib.BROTLI_PARAM_QUALITY]: cacheKey ? 9 : 4 } })
      : gzipSync(body, { level: cacheKey ? 9 : 5 });
  if (key && compressedCache.size < 2000) compressedCache.set(key, out);
  return out;
}

function send(req: IncomingMessage, res: ServerResponse, status: number, headers: Record<string, string>, body: Buffer, cacheKey?: string) {
  const type = headers['Content-Type'] ?? '';
  const encoding = COMPRESSIBLE.test(type) ? pickEncoding(req) : 'identity';
  const payload = compress(body, encoding, cacheKey);
  const finalHeaders: Record<string, string> = { ...headers, 'Content-Length': String(payload.length) };
  if (payload !== body) {
    finalHeaders['Content-Encoding'] = encoding;
    finalHeaders.Vary = finalHeaders.Vary ? `${finalHeaders.Vary}, Accept-Encoding` : 'Accept-Encoding';
  }
  res.writeHead(status, finalHeaders);
  res.end(req.method === 'HEAD' ? undefined : payload);
}

function cacheControlFor(path: string) {
  if (path.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (path.startsWith('/data/')) return 'public, max-age=86400, stale-while-revalidate=604800';
  if (path.endsWith('.html') || path === '/') return 'no-cache';
  return 'public, max-age=3600';
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string) {
  if (!staticRoot) {
    send(req, res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Static serving disabled (API only).'));
    return;
  }
  const decoded = decodeURIComponent(pathname);
  let file = resolve(join(staticRoot, normalize(decoded)));
  if (file !== staticRoot && !file.startsWith(staticRoot + sep)) {
    send(req, res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Forbidden'));
    return;
  }
  let info = await stat(file).catch(() => null);
  if (info?.isDirectory()) {
    file = join(file, 'index.html');
    info = await stat(file).catch(() => null);
  }
  let servedPath = decoded;
  if (!info) {
    // SPA fallback for client-side routes; real asset misses stay 404.
    if (extname(decoded)) {
      send(req, res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Not found'));
      return;
    }
    file = join(staticRoot, 'index.html');
    servedPath = '/index.html';
    info = await stat(file).catch(() => null);
    if (!info) {
      send(req, res, 503, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Frontend not built. Run `npm run build` or use `npm run dev`.'));
      return;
    }
  }
  const body = await readFile(file);
  send(
    req,
    res,
    200,
    {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': cacheControlFor(servedPath),
      'X-Content-Type-Options': 'nosniff',
    },
    body,
    `${file}:${info.mtimeMs}`,
  );
}

async function handleApiRequest(req: IncomingMessage, res: ServerResponse, url: URL) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value);
  }
  const response = await handleApi(new Request(url, { method: req.method, headers }));
  const outHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    outHeaders[key.replace(/(^|-)([a-z])/g, (_, dash: string, c: string) => dash + c.toUpperCase())] = value;
  });
  send(req, res, response.status, outHeaders, Buffer.from(await response.arrayBuffer()));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const started = performance.now();
  try {
    if (url.pathname.startsWith('/api/')) await handleApiRequest(req, res, url);
    else await serveStatic(req, res, url.pathname);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(req, res, 500, { 'Content-Type': 'application/json' }, Buffer.from('{"error":{"code":"internal","message":"Internal error"}}'));
  } finally {
    if (url.pathname.startsWith('/api/')) {
      console.log(`${req.method} ${url.pathname}${url.search} ${res.statusCode} ${Math.round(performance.now() - started)}ms`);
    }
  }
});

server.listen(config.port, config.host, () => {
  const mode = config.opensky.clientId ? 'authenticated' : 'anonymous';
  console.log(`FlightTracker listening on http://localhost:${config.port}`);
  console.log(`  OpenSky: ${config.opensky.enabled ? `${mode}, global refresh every ${config.opensky.minIntervalS}s` : 'disabled'}`);
  console.log(`  Regional/aircraft feed: ${config.adsbx.enabled ? config.adsbx.id : 'disabled'}`);
  console.log(`  Static files: ${staticRoot ?? 'disabled'}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
