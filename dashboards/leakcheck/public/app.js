'use strict';

const $ = id => document.getElementById(id);
const COLUMNS = ['Query', 'Type', 'Status', 'Source', 'Breach date', 'Email', 'Username', 'Password', 'Other fields'];
const SKIP_KEYS = new Set(['source', 'fields', 'email', 'username', 'password']);

let results = [];   // one entry per query: { query, type, status, error, quota, raw, hits }
let running = false;
let stopRequested = false;

// ---------- setup ----------
fetch('/api/status').then(r => r.json()).then(s => {
  const pill = $('keyStatus');
  pill.textContent = s.keyConfigured ? 'API key configured' : 'No API key on server';
  pill.className = 'pill ' + (s.keyConfigured ? 'ok' : 'err');
}).catch(() => { $('keyStatus').textContent = 'Server unreachable'; $('keyStatus').className = 'pill err'; });

$('entries').addEventListener('input', updateCount);
document.querySelectorAll('input[name=type]').forEach(r => r.addEventListener('change', () => {
  const ph = { email: 'name@example.com\nother@example.com', username: 'johndoe\nj_smith42', phone: '15551234567\n447700900123' };
  $('entries').placeholder = ph[currentType()];
  updateCount();
}));
$('fileInput').addEventListener('change', loadFile);
$('submitBtn').addEventListener('click', run);
$('stopBtn').addEventListener('click', () => { stopRequested = true; $('stopBtn').disabled = true; });
$('clearBtn').addEventListener('click', () => {
  if (running) return;
  $('entries').value = ''; results = []; updateCount(); render();
});
$('maskPw').addEventListener('change', render);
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
function currentType() { return document.querySelector('input[name=type]:checked').value; }

function normalize(value, type) {
  let v = value.trim().replace(/^["']|["']$/g, '').trim();
  if (type === 'phone') v = v.replace(/\D/g, '');
  if (type === 'email') v = v.toLowerCase();
  return v;
}

function validate(v, type) {
  if (!v) return 'empty';
  if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Not a valid email address';
  if (type === 'phone' && (v.length < 7 || v.length > 15)) return 'Phone must be 7–15 digits (include country code)';
  if (type === 'username' && v.length < 3) return 'Username must be at least 3 characters';
  return null;
}

function parseEntries() {
  const type = currentType();
  const seen = new Set();
  const list = [];
  for (const line of $('entries').value.split(/\r?\n/)) {
    const v = normalize(line, type);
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
      .filter((l, i) => !(i === 0 && /^(email|username|user|phone|phone number|query|value)$/i.test(l.replace(/["']/g, ''))));
    const existing = $('entries').value.trim();
    $('entries').value = (existing ? existing + '\n' : '') + lines.join('\n');
    updateCount();
    e.target.value = '';
  };
  reader.readAsText(file);
}

// ---------- running ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function query(q, type) {
  for (let attempt = 0; attempt < 4; attempt++) {
    let res, body;
    try {
      res = await fetch(`/api/query?type=${type}&q=${encodeURIComponent(q)}`);
      body = await res.json().catch(() => ({ success: false, error: res.statusText }));
    } catch (err) {
      return { ok: false, error: 'Network error: ' + err.message, body: null };
    }
    if (res.status === 429 && attempt < 3) { await sleep(1500 * (attempt + 1)); continue; }
    if (!res.ok || body.success === false) return { ok: false, error: body.error || `HTTP ${res.status}`, body };
    return { ok: true, body };
  }
}

async function run() {
  if (running) return;
  const type = currentType();
  const entries = parseEntries();
  if (!entries.length) { $('entries').focus(); return; }

  const invalid = entries.map(v => [v, validate(v, type)]).filter(([, err]) => err);
  const valid = entries.filter(v => !validate(v, type));
  if (invalid.length && !confirm(`${invalid.length} entr${invalid.length === 1 ? 'y is' : 'ies are'} not valid for type "${type}" and will be skipped:\n\n` +
      invalid.slice(0, 8).map(([v, e]) => `• ${v} — ${e}`).join('\n') + (invalid.length > 8 ? '\n…' : '') + '\n\nContinue?')) return;

  results = invalid.map(([v, e]) => ({ query: v, type, status: 'error', error: 'Skipped: ' + e, raw: null, hits: [] }));
  render();

  running = true; stopRequested = false;
  setBusy(true);
  const delay = Math.max(350, Number($('delay').value) || 400);

  for (let i = 0; i < valid.length; i++) {
    if (stopRequested) break;
    progress(i, valid.length, valid[i]);
    const r = await query(valid[i], type);
    const entry = { query: valid[i], type, raw: r.body, hits: [] };
    if (!r.ok) {
      Object.assign(entry, { status: 'error', error: r.error });
    } else {
      entry.hits = Array.isArray(r.body.result) ? r.body.result : [];
      entry.status = r.body.found > 0 || entry.hits.length ? 'found' : 'clean';
      entry.found = r.body.found ?? entry.hits.length;
      entry.quota = r.body.quota;
    }
    results.push(entry);
    render();
    if (i < valid.length - 1 && !stopRequested) await sleep(delay);
  }

  progress(valid.length, valid.length, stopRequested ? 'Stopped' : 'Done');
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
function mask(pw) {
  if (!pw) return '';
  if (!$('maskPw').checked) return pw;
  return pw.length <= 2 ? '**' : pw[0] + '*'.repeat(Math.min(pw.length - 2, 8)) + pw[pw.length - 1];
}

function otherFields(hit) {
  const parts = [];
  for (const [k, v] of Object.entries(hit)) {
    if (SKIP_KEYS.has(k) || v === null || v === undefined || v === '') continue;
    parts.push(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  }
  if (Array.isArray(hit.fields) && hit.fields.length) parts.push(`fields: ${hit.fields.join(', ')}`);
  return parts.join('; ');
}

function sourceLabel(src) {
  if (!src) return '';
  if (typeof src === 'string') return src;
  const flags = [src.unverified && 'unverified', src.compilation && 'compilation', src.passwordless && 'passwordless'].filter(Boolean);
  return (src.name || '') + (flags.length ? ` (${flags.join(', ')})` : '');
}

// Returns flat rows (arrays matching COLUMNS) for table + exports.
function flatRows() {
  const rows = [];
  for (const r of results) {
    if (r.status !== 'found' || !r.hits.length) {
      const status = r.status === 'error' ? 'Error' : r.status === 'found' ? `Found (${r.found})` : 'Not found';
      rows.push({ cls: r.status, cells: [r.query, r.type, status, '', '', '', '', '', r.error || ''] });
      continue;
    }
    for (const h of r.hits) {
      rows.push({ cls: 'found', cells: [
        r.query, r.type, `Found (${r.found})`, sourceLabel(h.source),
        (h.source && h.source.breach_date) || '', h.email || '', h.username || '', mask(h.password || ''), otherFields(h),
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
  const quota = [...results].reverse().find(r => r.quota !== undefined)?.quota;
  $('stats').innerHTML = results.length ? [
    ['Queried', results.length], ['Found', found], ['Not found', clean], ['Errors', errors], ['Total records', hits],
    ...(quota !== undefined ? [['Quota left', quota]] : []),
  ].map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('') : '';

  $('rawView').textContent = JSON.stringify(results.map(r => ({ query: r.query, type: r.type, response: r.raw ?? { error: r.error } })), null, 2);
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
  download(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `leakcheck-${stamp()}.csv`);
}

function exportPdf() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const found = results.filter(r => r.status === 'found').length;
  doc.setFontSize(16);
  doc.text('LeakCheck Report', 40, 40);
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(`Generated ${new Date().toLocaleString()}  ·  ${results.length} queried  ·  ${found} found  ·  ` +
    `passwords ${$('maskPw').checked ? 'masked' : 'NOT masked'}`, 40, 58);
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
        d.cell.styles.textColor = t.startsWith('Found') ? [200, 40, 40] : t === 'Error' ? [190, 120, 0] : [30, 140, 80];
      }
    },
    didDrawPage: () => {
      doc.setFontSize(8);
      doc.text(`Page ${doc.getNumberOfPages()}`, doc.internal.pageSize.getWidth() - 70, doc.internal.pageSize.getHeight() - 20);
    },
  });
  doc.save(`leakcheck-${stamp()}.pdf`);
}

updateCount();
