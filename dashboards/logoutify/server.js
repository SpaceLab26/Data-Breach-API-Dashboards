// Logoutify dashboard: local proxy server.
// Serves the UI and forwards lookups to the Logoutify API with the API key
// kept on the server. Binds to 127.0.0.1 only.
//
// Usage:  LOGOUTIFY_API_KEY=xxxx node server.js
//    or:  put LOGOUTIFY_API_KEY=xxxx in a .env file next to this script.

const http = require('http');
const fs = require('fs');
const path = require('path');

loadDotEnv(path.join(__dirname, '.env'));

const API_KEY = (process.env.LOGOUTIFY_API_KEY || '').trim();
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '127.0.0.1';
const API_URL = 'https://logoutify.com/api_usage';
// Logoutify search methods this dashboard exposes.
const ALLOWED_METHODS = new Set(['email', 'username', 'ip', 'expanded', 'email_disposable']);
const MIN_INTERVAL_MS = 1000; // Logoutify publishes no rate limit; stay conservative

// Plain-text replies the API documents as errors.
const ERROR_TEXTS = [
  'A search method is required',
  'An API key is required',
  'You have exceeded the limit of queries',
  'Invalid or expired API key',
  'A search query is required',
  'does not have access to the API',
];
// Catches error sentences the docs don't list.
const ERROR_LIKE = /\b(api key|your plan|access to the api|not allowed|exceeded|invalid|error|forbidden|unauthori[sz]ed)\b/i;

const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/vendor/jspdf.js': ['node_modules/jspdf/dist/jspdf.umd.min.js', 'text/javascript; charset=utf-8'],
  '/vendor/autotable.js': ['node_modules/jspdf-autotable/dist/jspdf.plugin.autotable.min.js', 'text/javascript; charset=utf-8'],
};

// Serialize upstream calls so bulk runs stay under the rate limit.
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

// Logoutify answers with a JSON array, JSON false, or plain text depending on
// the method and outcome. Turn every case into one shape for the browser:
// { success, found, result: [...], disposable?, error?, raw }
function normalize(method, status, text) {
  const trimmed = text.trim();
  const errorHit = ERROR_TEXTS.find(e => trimmed.includes(e));
  if (errorHit) return { success: false, error: trimmed.slice(0, 300), raw: trimmed };
  if (status >= 400) return { success: false, error: `HTTP ${status}: ${trimmed.slice(0, 200)}`, raw: trimmed };

  if (method === 'email_disposable') {
    const t = trimmed.toLowerCase().replace(/^"|"$/g, '');
    if (t === 'disposable' || t === 'not disposable') {
      return { success: true, found: t === 'disposable' ? 1 : 0, result: [], disposable: t === 'disposable', raw: trimmed };
    }
    return { success: false, error: 'Unexpected reply: ' + trimmed.slice(0, 200), raw: trimmed };
  }

  if (!trimmed || trimmed === '[]' || trimmed === 'false' || /^no results found\.?$/i.test(trimmed)) {
    return { success: true, found: 0, result: [], raw: trimmed };
  }

  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { parsed = undefined; }
  if (Array.isArray(parsed)) return { success: true, found: parsed.length, result: parsed, raw: parsed };
  if (parsed && typeof parsed === 'object') return { success: true, found: 1, result: [parsed], raw: parsed };

  // Every method but "expanded" is documented to return JSON, so any other
  // plain text is an error message. The documented "expanded" output isn't
  // JSON, so keep that text as a record unless it reads like an error.
  if (method !== 'expanded' || ERROR_LIKE.test(trimmed.slice(0, 300))) {
    return { success: false, error: trimmed.slice(0, 300), raw: trimmed };
  }
  return { success: true, found: 1, result: [{ title: '(unparsed response)', text: trimmed.slice(0, 5000) }], raw: trimmed };
}

async function handleQuery(req, res, url) {
  if (!API_KEY) return sendJson(res, 500, { success: false, error: 'Server has no LOGOUTIFY_API_KEY set.' });
  const q = (url.searchParams.get('q') || '').trim();
  const method = url.searchParams.get('method') || '';
  if (!q) return sendJson(res, 400, { success: false, error: 'Missing query.' });
  if (q.length > 256) return sendJson(res, 400, { success: false, error: 'Query too long.' });
  if (!ALLOWED_METHODS.has(method)) return sendJson(res, 400, { success: false, error: 'Invalid search method.' });

  const upstreamUrl = `${API_URL}?method=${encodeURIComponent(method)}&key=${encodeURIComponent(API_KEY)}&query=${encodeURIComponent(q)}`;
  try {
    const upstream = await throttled(() =>
      fetch(upstreamUrl, { headers: { Accept: 'application/json, text/plain' }, signal: AbortSignal.timeout(30000) })
    );
    const body = normalize(method, upstream.status, await upstream.text());
    const status = body.success ? 200 : body.error.includes('exceeded the limit') ? 429 : upstream.status >= 400 ? upstream.status : 502;
    sendJson(res, status, body);
  } catch (err) {
    // Never echo upstreamUrl: it contains the API key.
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

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Logoutify dashboard running at http://${HOST}:${PORT}`);
    if (!API_KEY) console.warn('WARNING: LOGOUTIFY_API_KEY is not set; lookups will fail.');
  });
}
module.exports = { normalize };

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
