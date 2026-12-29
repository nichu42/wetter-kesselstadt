/**
 * Wetter Kesselstadt - Local Development Server & Bunny Edge Simulator
 *
 * Simulates Bunny CDN behavior locally with 100% dev-prod parity:
 * 1. Serves static site files (HTML, CSS, JS, fonts, images)
 * 2. Proxies /api/* requests to upstream APIs (openSenseMap, DWD, Open-Meteo)
 * 3. Enforces cache TTLs and edge headers matching Bunny Edge Scripting
 *
 * Requirements: Node.js 18+ (Zero external npm dependencies)
 * Usage: node dev-server.mjs
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const PORT = parseInt(process.env.PORT, 10) || 8080;
const HOST = process.env.HOST || '127.0.0.1';

// Upstream configurations matching the production Bunny Edge Script
const UPSTREAM = {
  '/api/sensors': {
    target: 'https://api.opensensemap.org/boxes/62f77dc305b75c001bb659fc/sensors',
    ttlMs: 60 * 1000, // 60 seconds
    label: 'openSenseMap Sensors'
  },
  '/api/dwd/gemeinde': {
    target: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Gemeinden&outputFormat=application/json&CQL_FILTER=WARNCELLID%3D806435014",
    ttlMs: 90 * 1000, // 90 seconds
    label: 'DWD Gemeinde Warnungen'
  },
  '/api/dwd/kreis': {
    target: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Landkreise&outputFormat=application/json&CQL_FILTER=GC_WARNCELLID%3D'106435000'",
    ttlMs: 90 * 1000, // 90 seconds
    label: 'DWD Landkreis Warnungen'
  },
  '/api/forecast': {
    target: 'https://api.open-meteo.com/v1/dwd-icon?latitude=50.1314&longitude=8.8953&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,is_day&forecast_days=7&timezone=Europe%2FBerlin',
    ttlMs: 1800 * 1000, // 30 minutes
    label: 'Open-Meteo DWD ICON'
  }
};

// CSP mirroring bunny/edge-script.js (minus upgrade-insecure-requests, which would break http://localhost)
const CSP_HEADER = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: https://wetter-kesselstadt.de; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

// MIME Types dictionary
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

// ANSI color helpers
const c = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m'
};

function timestamp() {
  return new Date().toLocaleTimeString('de-DE', { hour12: false });
}

// In-memory Edge Cache simulating Bunny Edge Cache API
const EDGE_CACHE = new Map();

/**
 * Handle API Proxy requests with simulated Bunny Edge Caching
 */
async function handleApiRequest(req, res, pathname) {
  const route = UPSTREAM[pathname];
  if (!route) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Endpoint not found' }));
  }

  // Security check: only GET and HEAD are allowed
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method Not Allowed' }));
  }

  const now = Date.now();
  const cached = EDGE_CACHE.get(pathname);
  const ttlSec = Math.round(route.ttlMs / 1000);

  // Cache HIT check
  if (cached && now - cached.fetchedAt < route.ttlMs) {
    const remainingSec = Math.max(0, Math.round((route.ttlMs - (now - cached.fetchedAt)) / 1000));
    console.log(
      `${c.dim}[${timestamp()}]${c.reset} ${c.green}[EDGE HIT]${c.reset}  ${pathname} ${c.dim}(gültig noch ${remainingSec}s)${c.reset}`
    );

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${ttlSec}, s-maxage=${ttlSec}`,
      'X-Simulated-By': 'Bunny-Edge-Script-Dev',
      'X-Edge-Cache': 'HIT',
      'X-Cache-Remaining-Seconds': remainingSec
    });
    return res.end(req.method === 'HEAD' ? null : cached.body);
  }

  // Cache MISS -> Fetch from upstream
  console.log(
    `${c.dim}[${timestamp()}]${c.reset} ${c.yellow}[EDGE MISS -> UPSTREAM]${c.reset} ${pathname} -> ${c.dim}${route.label}${c.reset}`
  );

  try {
    const upstreamRes = await fetch(route.target, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Wetter-Kesselstadt-LocalDev/1.0'
      }
    });

    if (!upstreamRes.ok) {
      throw new Error(`Upstream returned HTTP ${upstreamRes.status}`);
    }

    const bodyText = await upstreamRes.text();

    // Store in simulated edge cache
    EDGE_CACHE.set(pathname, {
      body: bodyText,
      fetchedAt: now
    });

    const sizeKb = (Buffer.byteLength(bodyText) / 1024).toFixed(1);
    console.log(
      `${c.dim}[${timestamp()}]${c.reset} ${c.green}[CACHED]${c.reset}   ${pathname} (${sizeKb} kB, TTL: ${ttlSec}s)`
    );

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${ttlSec}, s-maxage=${ttlSec}`,
      'X-Simulated-By': 'Bunny-Edge-Script-Dev',
      'X-Edge-Cache': 'MISS'
    });
    return res.end(req.method === 'HEAD' ? null : bodyText);
  } catch (err) {
    console.error(
      `${c.dim}[${timestamp()}]${c.reset} ${c.red}[UPSTREAM ERROR]${c.reset} ${pathname}: ${err.message}`
    );

    // Stale cache fallback if available
    if (cached) {
      console.warn(
        `${c.dim}[${timestamp()}]${c.reset} ${c.magenta}[STALE SERVED]${c.reset} Serving stale cached data for ${pathname}`
      );
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Simulated-By': 'Bunny-Edge-Script-Dev',
        'X-Edge-Cache': 'STALE'
      });
      return res.end(req.method === 'HEAD' ? null : cached.body);
    }

    res.writeHead(502, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Failed to fetch from upstream API', details: err.message }));
  }
}

/**
 * Handle static files simulating Bunny Storage
 */
function isInsideRoot(filePath) {
  return filePath === ROOT_DIR || filePath.startsWith(ROOT_DIR + path.sep);
}

function hasDotfileSegment(filePath) {
  return path.relative(ROOT_DIR, filePath).split(path.sep)
    .some(segment => segment.length > 1 && segment.startsWith('.'));
}

function handleStaticFile(req, res, pathname) {
  // Malformed percent-encoding (e.g. GET /%) must not crash the server.
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('400 - Bad Request');
  }
  if (decoded.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('400 - Bad Request');
  }

  // Contain the request inside the repo root; deny dotfiles/dirs (.git, .github, .env, ...)
  const resolved = path.resolve(ROOT_DIR, '.' + path.sep + decoded.replace(/\\/g, '/'));
  if (!isInsideRoot(resolved) || hasDotfileSegment(resolved)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403 - Forbidden');
  }

  let filePath = resolved;

  // If requesting a directory or root, look for index.html
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  } else if (!fs.existsSync(filePath)) {
    // Try clean URLs (e.g. /ueber -> /ueber.html or /ueber/index.html)
    if (fs.existsSync(filePath + '.html')) {
      filePath = filePath + '.html';
    } else if (fs.existsSync(path.join(filePath, 'index.html'))) {
      filePath = path.join(filePath, 'index.html');
    }
  }

  // Re-check after clean-URL fallbacks, before serving anything.
  if (!isInsideRoot(filePath) || hasDotfileSegment(filePath)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403 - Forbidden');
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, { 'Content-Type': contentType, 'Content-Security-Policy': CSP_HEADER });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404 - Datei nicht gefunden</h1><p>Wetter Kesselstadt Dev Server</p>');
  }
}

// HTTP Server
const server = http.createServer((req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = parsedUrl.pathname;

    if (pathname.startsWith('/api/')) {
      handleApiRequest(req, res, pathname);
    } else {
      handleStaticFile(req, res, pathname);
    }
  } catch (err) {
    console.error(`[${timestamp()}] [ERROR] ${req.method} ${req.url}: ${err.message}`);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('500 - Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`
${c.bold}===================================================================${c.reset}
  ${c.cyan}${c.bold}Wetter Kesselstadt - Lokaler Dev-Server & Bunny Simulator${c.reset}
${c.bold}===================================================================${c.reset}
  ${c.bold}Server läuft auf:${c.reset}   ${c.green}http://localhost:${PORT}${c.reset}  (${c.dim}oder http://127.0.0.1:${PORT}${c.reset})
  ${c.bold}Modus:${c.reset}              100% Dev-Prod-Parity
  ${c.bold}API Endpunkte:${c.reset}
    • /api/sensors       -> openSenseMap Box (TTL: 60s)
    • /api/dwd/gemeinde  -> DWD Gemeinde Hanau (TTL: 90s)
    • /api/dwd/kreis     -> DWD Main-Kinzig-Kreis (TTL: 90s)
    • /api/forecast      -> Open-Meteo ICON Vorhersage (TTL: 30m)
${c.bold}===================================================================${c.reset}
${c.dim}Drücke Strg+C zum Beenden.${c.reset}
`);
});
