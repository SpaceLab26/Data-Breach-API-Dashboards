'use strict';

const $ = id => document.getElementById(id);
const COLUMNS = ['Query', 'Method', 'Status', 'Breach', 'Domain', 'Email', 'Username', 'IP', 'Other fields'];
const SKIP_KEYS = new Set(['title', 'source', 'Source', 'domain', 'email', 'username', 'ip']);
const METHODS = {
  email: { label: 'Email', placeholder: 'name@example.com\nother@example.com', hint: 'Searches Logoutify breach data for email addresses.' },
  username: { label: 'Username', placeholder: 'johndoe\nj_smith42', hint: 'Searches Logoutify breach data for usernames.' },
  ip: { label: 'IP address', placeholder: '203.0.113.7\n2001:db8::1', hint: 'Searches Logoutify breach data for IP addresses.' },
  expanded: { label: 'Expanded', placeholder: 'name@example.com\njohndoe', hint: 'Breach data from sources beyond Logoutify’s own; needs a plan that includes it.' },
  email_disposable: { label: 'Disposable', placeholder: 'name@example.com', hint: 'Checks whether an email’s domain is a disposable-mail service.' },
};

let results = [];   // one entry per query: { query, method, status, error, raw, hits, disposable }
let running = false;
let stopRequested = false;

// ---------- setup ----------
fetch('/api/status').then(r => r.json()).then(s => {
  const pill = $('keyStatus');
  pill.textContent = s.keyConfigured ? 'API key configured' : 'No API key on server';
  pill.className = 'pill ' + (s.keyConfigured ? 'ok' : 'err');
}).catch(() => { $('keyStatus').textContent = 'Server unreachable'; $('keyStatus').className = 'pill err'; });

function onMethodChange() {
  const m = METHODS[currentMethod()];
  $('entries').placeholder = m.placeholder;
  $('methodHint').textContent = m.hint;
  updateCount();
}
$('entries').addEventListener('input', updateCount);
document.querySelectorAll('input[name=type]').forEach(r => r.addEventListener('change', onMethodChange));
$('fileInput').addEventListener('change', loadFile);
$('submitBtn').addEventListener('click', run);
$('stopBtn').addEventListener('click', () => { stopRequested = true; $('stopBtn').disabled = true; });
$('clearBtn').addEventListener('click', () => {
  if (running) return;
  $('entries').value = ''; results = []; updateCount(); render();
});
$('filter').addEventListener('input', render);
$('csvBtn').addEventListener('click', exportCsv);
$('pdfBtn').addEventListener('click', exportPdf);
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  $('tableView').hidden = t.dataset.view !== 'table';
  $('rawView').hidden = t.dataset.view !== 'raw';
}));
$('entries').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run(); });

// ---------- input ----------
function currentMethod() { return document.querySelector('input[name=type]:checked').value; }

function normalize(value, method) {
  let v = value.trim().replace(/^["']|["']$/g, '').trim();
  if (method === 'email' || method === 'email_disposable') v = v.toLowerCase();
  return v;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6_RE = /^[0-9a-f:]+$/i;

function validate(v, method) {
  if (!v) return 'empty';
  if ((method === 'email' || method === 'email_disposable') && !EMAIL_RE.test(v)) return 'Not a valid email address';
  if (method === 'ip' && !IPV4_RE.test(v) && !(v.includes(':') && IPV6_RE.test(v))) return 'Not a valid IP address';
  if (method === 'username' && v.length < 3) return 'Username must be at least 3 characters';
  return null;
}

function parseEntries() {
  const method = currentMethod();
  const seen = new Set();
  const list = [];
  for (const line of $('entries').value.split(/\r?\n/)) {
    const v = normalize(line, method);
    if (!v || seen.has(v)) continue;
    seen.add(v);
    list.push(v);
  }
  return list;
}

function updateCount() {
  const n = parseEntries().length;
  $('lineCount').textContent = `${n} unique entr${n === 1 ? 'y' : 'ies'}`;
}

function loadFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    // For CSVs, take the first column of each row; skip an obvious header row.
    const lines = String(reader.result).split(/\r?\n/)
      .map(l => l.split(/[,;\t]/)[0].trim())
      .filter(Boolean)
      .filter((l, i) => !(i === 0 && /^(email|username|user|ip|ip address|query|value)$/i.test(l.replace(/["']/g, ''))));
    const existing = $('entries').value.trim();
    $('entries').value = (existing ? existing + '\n' : '') + lines.join('\n');
    updateCount();
    e.target.value = '';
  };
  reader.readAsText(file);
}

// ---------- running ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function query(q, method) {
  let res, body;
  try {
    res = await fetch(`/api/query?method=${method}&q=${encodeURIComponent(q)}`);
    body = await res.json().catch(() => ({ success: false, error: res.statusText }));
  } catch (err) {
    return { ok: false, error: 'Network error: ' + err.message, body: null, quotaHit: false };
  }
  if (!res.ok || body.success === false) {
    return { ok: false, error: body.error || `HTTP ${res.status}`, body, quotaHit: res.status === 429 };
  }
  return { ok: true, body };
}

async function run() {
  if (running) return;
  const method = currentMethod();
  const entries = parseEntries();
  if (!entries.length) { $('entries').focus(); return; }

  const invalid = entries.map(v => [v, validate(v, method)]).filter(([, err]) => err);
  const valid = entries.filter(v => !validate(v, method));
  if (invalid.length && !confirm(`${invalid.length} entr${invalid.length === 1 ? 'y is' : 'ies are'} not valid for "${METHODS[method].label}" and will be skipped:\n\n` +
      invalid.slice(0, 8).map(([v, e]) => `• ${v} — ${e}`).join('\n') + (invalid.length > 8 ? '\n…' : '') + '\n\nContinue?')) return;

  results = invalid.map(([v, e]) => ({ query: v, method, status: 'error', error: 'Skipped: ' + e, raw: null, hits: [] }));
  render();

  running = true; stopRequested = false;
  setBusy(true);
  const delay = Math.max(1000, Number($('delay').value) || 1000);
  let stopReason = '';

  for (let i = 0; i < valid.length; i++) {
    if (stopRequested) { stopReason = 'Stopped'; break; }
    progress(i, valid.length, valid[i]);
    const r = await query(valid[i], method);
    const entry = { query: valid[i], method, raw: r.body ? r.body.raw : null, hits: [] };
    if (!r.ok) {
      Object.assign(entry, { status: 'error', error: r.error });
    } else if (method === 'email_disposable') {
      entry.disposable = r.body.disposable;
      entry.status = r.body.disposable ? 'found' : 'clean';
    } else {
      entry.hits = Array.isArray(r.body.result) ? r.body.result : [];
      entry.status = entry.hits.length ? 'found' : 'clean';
    }
    results.push(entry);
    render();
    // Out of queries: every remaining request would fail the same way.
    if (r.quotaHit) { stopReason = 'Stopped: query limit reached'; break; }
    if (i < valid.length - 1 && !stopRequested) await sleep(delay);
  }

  progress(results.filter(r => !String(r.error || '').startsWith('Skipped')).length, valid.length, stopReason || 'Done');
  running = false;
  setBusy(false);
}

function setBusy(busy) {
  $('submitBtn').disabled = busy;
  $('submitBtn').textContent = busy ? 'Running…' : 'Submit';
  $('stopBtn').disabled = !busy;
  $('clearBtn').disabled = busy;
  $('entries').readOnly = busy;
  document.querySelectorAll('input[name=type]').forEach(r => r.disabled = busy);
  $('progressWrap').hidden = false;
}

function progress(done, total, label) {
  $('progressBar').style.width = (total ? (done / total) * 100 : 100) + '%';
  $('progressText').textContent = `${done} / ${total}` + (label ? ` — ${label}` : '');
}

// ---------- flattening ----------
function str(v) { return v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v).trim(); }

function otherFields(hit) {
  return Object.entries(hit)
    .filter(([k, v]) => !SKIP_KEYS.has(k) && str(v) !== '')
    .map(([k, v]) => `${k}: ${str(v)}`)
    .join('; ');
}

function statusText(r) {
  if (r.status === 'error') return 'Error';
  if (r.method === 'email_disposable') return r.disposable ? 'Disposable' : 'Not disposable';
  return r.status === 'found' ? `Found (${r.hits.length})` : 'Not found';
}

// Returns flat rows (arrays matching COLUMNS) for table + exports.
function flatRows() {
  const rows = [];
  for (const r of results) {
    const label = METHODS[r.method].label;
    if (!r.hits.length) {
      rows.push({ cls: r.status, cells: [r.query, label, statusText(r), '', '', '', '', '', r.error || ''] });
      continue;
    }
    for (const h of r.hits) {
      const hit = h && typeof h === 'object' ? h : { value: h };
      rows.push({ cls: 'found', cells: [
        r.query, label, statusText(r), str(hit.title ?? hit.source ?? hit.Source), str(hit.domain),
        str(hit.email), str(hit.username), str(hit.ip), otherFields(hit),
      ] });
    }
  }
  const f = $('filter').value.trim().toLowerCase();
  return f ? rows.filter(r => r.cells.some(c => String(c).toLowerCase().includes(f))) : rows;
}

// ---------- rendering ----------
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render() {
  const rows = flatRows();
  const tbody = $('resultsTable').tBodies[0];
  tbody.innerHTML = rows.length
    ? rows.map(r => `<tr>${r.cells.map((c, i) =>
        i === 2 ? `<td class="status ${r.cls}">${esc(c)}</td>` :
        i === 7 ? `<td class="mono">${esc(c)}</td>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
    : `<tr class="empty"><td colspan="9">${results.length ? 'No rows match the filter.' : 'No results yet. Enter queries and press Submit.'}</td></tr>`;

  const found = results.filter(r => r.status === 'found').length;
  const clean = results.filter(r => r.status === 'clean').length;
  const errors = results.filter(r => r.status === 'error').length;
  const hits = results.reduce((n, r) => n + r.hits.length, 0);
  const isDisposable = results.length && results.every(r => r.method === 'email_disposable');
  $('stats').innerHTML = results.length ? [
    ['Queried', results.length],
    [isDisposable ? 'Disposable' : 'Found', found],
    [isDisposable ? 'Not disposable' : 'Not found', clean],
    ['Errors', errors],
    ...(isDisposable ? [] : [['Total records', hits]]),
  ].map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('') : '';

  $('rawView').textContent = JSON.stringify(results.map(r => ({ query: r.query, method: r.method, response: r.raw ?? { error: r.error } })), null, 2);
  $('csvBtn').disabled = $('pdfBtn').disabled = !results.length;
}

// ---------- exports ----------
function stamp() { return new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19); }

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportCsv() {
  const cell = v => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // block spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [COLUMNS, ...flatRows().map(r => r.cells)].map(row => row.map(cell).join(','));
  download(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `logoutify-${stamp()}.csv`);
}

function exportPdf() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const found = results.filter(r => r.status === 'found').length;
  doc.setFontSize(16);
  doc.text('Logoutify Report', 40, 40);
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(`Generated ${new Date().toLocaleString()}  ·  ${results.length} queried  ·  ${found} found`, 40, 58);
  doc.autoTable({
    head: [COLUMNS],
    body: flatRows().map(r => r.cells),
    startY: 72,
    styles: { fontSize: 7, cellPadding: 3, overflow: 'linebreak' },
    headStyles: { fillColor: [79, 140, 255] },
    columnStyles: { 8: { cellWidth: 200 } },
    didParseCell: d => {
      if (d.section === 'body' && d.column.index === 2) {
        const t = String(d.cell.raw);
        d.cell.styles.textColor = (t.startsWith('Found') || t === 'Disposable') ? [200, 40, 40] : t === 'Error' ? [190, 120, 0] : [30, 140, 80];
      }
    },
    didDrawPage: () => {
      doc.setFontSize(8);
      doc.text(`Page ${doc.getNumberOfPages()}`, doc.internal.pageSize.getWidth() - 70, doc.internal.pageSize.getHeight() - 20);
    },
  });
  doc.save(`logoutify-${stamp()}.pdf`);
}

onMethodChange();
