// LeakCheck dashboard: local proxy server.
// Serves the UI and forwards lookups to the LeakCheck Pro API v2 with the
// API key kept on the server. Binds to 127.0.0.1 only.
//
// Usage:  LEAKCHECK_API_KEY=xxxx node server.js
//    or:  put LEAKCHECK_API_KEY=xxxx in a .env file next to this script.

const http = require('http');
const fs = require('fs');
const path = require('path');

loadDotEnv(path.join(__dirname, '.env'));

const API_KEY = (process.env.LEAKCHECK_API_KEY || '').trim();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const API_BASE = 'https://leakcheck.io/api/v2/query/';
const ALLOWED_TYPES = new Set(['email', 'username', 'phone']);
const MIN_INTERVAL_MS = 350; // Pro plan default limit is 3 requests/second

const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/vendor/jspdf.js': ['node_modules/jspdf/dist/jspdf.umd.min.js', 'text/javascript; charset=utf-8'],
  '/vendor/autotable.js': ['node_modules/jspdf-autotable/dist/jspdf.plugin.autotable.min.js', 'text/javascript; charset=utf-8'],
};

// Serialize upstream calls so bulk runs never exceed the rate limit.
let queue = Promise.resolve();
let lastCall = 0;
function throttled(fn) {
  const run = queue.then(async () => {
    const wait = lastCall + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCall = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
}

async function handleQuery(req, res, url) {
  if (!API_KEY) return sendJson(res, 500, { success: false, error: 'Server has no LEAKCHECK_API_KEY set.' });
  const q = (url.searchParams.get('q') || '').trim();
  const type = url.searchParams.get('type') || '';
  if (!q) return sendJson(res, 400, { success: false, error: 'Missing query.' });
  if (q.length > 256) return sendJson(res, 400, { success: false, error: 'Query too long.' });
  if (!ALLOWED_TYPES.has(type)) return sendJson(res, 400, { success: false, error: 'Invalid type.' });

  try {
    const upstream = await throttled(() =>
      fetch(API_BASE + encodeURIComponent(q) + '?type=' + type, {
        headers: { 'X-API-Key': API_KEY, Accept: 'application/json' },
        signal: AbortSignal.timeout(30000),
      })
    );
    const text = await upstream.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { success: false, error: text.slice(0, 300) || upstream.statusText }; }
    sendJson(res, upstream.status, body);
  } catch (err) {
    sendJson(res, 502, { success: false, error: 'Upstream request failed: ' + err.message });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });

  if (url.pathname === '/api/status') return sendJson(res, 200, { keyConfigured: Boolean(API_KEY) });
  if (url.pathname === '/api/query') return handleQuery(req, res, url);

  const entry = STATIC[url.pathname];
  if (!entry) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(__dirname, entry[0]), (err, data) => {
    if (err) { res.writeHead(500); return res.end('Missing file: ' + entry[0]); }
    res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-store' });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`LeakCheck dashboard running at http://${HOST}:${PORT}`);
  if (!API_KEY) console.warn('WARNING: LEAKCHECK_API_KEY is not set; lookups will fail.');
});

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}
