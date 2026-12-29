/*  Verve Analytics - parsers.js
    Turns CSV, TSV, TXT, JSON, Excel and pasted text into rows for prompts.js.
    Load AFTER prompts.js and operations.js. Word and PDF are still read by prompts.js.
    Exposes window.VerveParsers. */
(function (g) {
'use strict';

const DELIMS = ['\t', ',', ';', '|'];
const ext = name => (String(name).split('.').pop() || '').toLowerCase();
const pad = n => String(n).padStart(2, '0');

/* ---------- 1. DELIMITED TEXT (handles quotes, "" and line breaks in cells) ---------- */
function parseDelimited(text, delim) {
  const s = String(text).replace(/^\ufeff/, '');
  delim = delim || detectDelimiter(s) || ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ''; };
  const endRow = () => { endCell(); if (row.some(c => c !== '')) rows.push(row); row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === delim) endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

/* The delimiter that appears the same number of times on most of the first 20 lines. */
function detectDelimiter(text) {
  const lines = String(text).split(/\r?\n/).filter(l => l.trim()).slice(0, 20);
  let best = null, score = 0;
  for (const d of DELIMS) {
    const freq = {};
    lines.forEach(l => { const n = l.replace(/"[^"]*"/g, '').split(d).length - 1; if (n) freq[n] = (freq[n] || 0) + 1; });
    const s = Math.max(0, ...Object.values(freq)) / (lines.length || 1);
    if (s > score) { score = s; best = d; }
  }
  return score >= 0.6 ? best : null;
}

/* ---------- 2. JSON and JSON Lines ---------- */
function flatten(value, prefix = '', out = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value))
    Object.entries(value).forEach(([k, v]) => flatten(v, prefix ? prefix + '.' + k : k, out));
  else out[prefix || 'Value'] = Array.isArray(value) ? value.map(v => typeof v === 'object' ? JSON.stringify(v) : v).join(', ') : value ?? '';
  return out;
}

function parseJSON(text) {
  const s = String(text).replace(/^\ufeff/, '').trim();
  let data;
  try { data = JSON.parse(s); }
  catch (e) {
    try { data = s.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l)); }
    catch (e2) { throw new Error('This JSON has a mistake in it, so I could not read it.'); }
  }
  if (!Array.isArray(data)) data = Object.values(data || {}).find(Array.isArray) || [data];
  if (!data.length) return [];
  if (data.every(Array.isArray)) return data;
  const records = data.map(d => flatten(d));
  const cols = [...new Set(records.flatMap(Object.keys))];
  return [cols, ...records.map(r => cols.map(c => r[c] ?? ''))];
}

/* ---------- 3. DATES -> YYYY-MM-DD, so that they sort correctly ---------- */
const SLASH = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/;

function iso(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/* Works one column at a time. 03/04/2026 is read as day/month unless
   another value in the same column shows it must be month/day. */
function normaliseDates(rows) {
  const out = rows.map(r => r.slice());
  const width = Math.max(0, ...out.map(r => r.length));
  for (let j = 0; j < width; j++) {
    const hits = out.map(r => typeof r[j] === 'string' && r[j].match(SLASH)).filter(Boolean);
    const monthFirst = hits.some(m => +m[2] > 12) && !hits.some(m => +m[1] > 12);
    out.forEach(r => {
      const m = typeof r[j] === 'string' && r[j].match(SLASH);
      if (m) r[j] = iso(+m[3], +m[monthFirst ? 1 : 2], +m[monthFirst ? 2 : 1]) || r[j];
    });
  }
  return out;
}

/* ---------- 4. EXCEL (keeps dates as dates instead of numbers like 45678) ---------- */
function parseWorkbook(buffer) {
  const X = g.XLSX;
  if (!X) throw new Error('The Excel reader did not load. Check your internet connection and reload the page.');
  const book = X.read(buffer, { cellNF: true });
  const date1904 = !!book.Workbook?.WBProps?.date1904;
  return book.SheetNames.map(name => {
    const sheet = book.Sheets[name];
    Object.keys(sheet).filter(k => k[0] !== '!').forEach(k => {
      const c = sheet[k];
      if (c.t !== 'n' || !c.z || !X.SSF.is_date(c.z) || c.v < 1) return; /* below 1 = time only */
      const d = X.SSF.parse_date_code(c.v, { date1904 });
      sheet[k] = { t: 's', v: `${d.y}-${pad(d.m)}-${pad(d.d)}` + (d.H || d.M ? ` ${pad(d.H)}:${pad(d.M)}` : '') };
    });
    return { name, rows: X.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' }) };
  });
}

/* ---------- 5. ONE ENTRY POINT ---------- */
/* Returns { sheets: [{name, rows}] } or { lines: [] }, or null for types prompts.js handles. */
async function parseFile(file) {
  const type = ext(file.name);
  if (type === 'xlsx' || type === 'xls') return { sheets: parseWorkbook(await file.arrayBuffer()) };
  if (!['csv', 'tsv', 'txt', 'json', 'jsonl'].includes(type)) return null;
  return parseText(await file.text(), type);
}

function parseText(text, type = '') {
  const s = String(text).trim();
  let rows;
  if (type.startsWith('json') || (!type && /^[\[{]/.test(s))) rows = parseJSON(s);
  else {
    const delim = type === 'tsv' ? '\t' : detectDelimiter(s);
    if (!delim && type !== 'csv') return { lines: s.split(/\r?\n/) };
    rows = parseDelimited(s, delim);
  }
  return { sheets: [{ name: 'Data', rows: normaliseDates(rows) }] };
}

/* Is this chat message a pasted table rather than a command? */
const COMMAND = /^(please|can|could|would|sort|rank|order|arrange|add|create|calculate|compute|filter|keep|show|remove|delete|drop|rename|restructure|clean|tidy|round|multiply|divide|subtract|increase|decrease|fill|group|what|how|top|bottom|total|sum|average|undo|reset|download|export)\b/i;
function looksLikeData(text) {
  const s = String(text).trim();
  if (/^(\[\s*[\[{]|\{\s*")/.test(s)) return true;
  const lines = s.split(/\r?\n/).filter(l => l.trim()), delim = detectDelimiter(s);
  if (lines.length < 2 || !delim || COMMAND.test(s)) return false;
  const width = parseDelimited(lines[0], delim)[0]?.length;
  return width > 1 && lines.every(l => parseDelimited(l, delim)[0]?.length === width);
}

/* ---------- 6. PLUG INTO THE SESSION ---------- */
function extend(session) {
  const baseLoad = session.load, baseRun = session.run;

  function addAll(label, parsed) {
    const first = session.tables.length, made = [];
    if (parsed.lines) made.push(...session.loadLines(label, parsed.lines));
    else parsed.sheets.filter(s => s.rows.length).forEach(s =>
      made.push(...session.loadRows(parsed.sheets.length > 1 ? `${label} - ${s.name}` : label, s.rows)));
    if (!made.length) throw new Error(`I could not find any data in ${label}.`);
    session.active = session.tables[first];
    return made;
  }

  session.load = async file => {
    const parsed = await parseFile(file);
    return parsed ? addAll(file.name, parsed) : baseLoad(file);
  };

  session.run = input => {
    if (!looksLikeData(input)) return baseRun(input);
    try {
      const [first] = addAll('Pasted data', parseText(input));
      const T = session.active;
      return { handled: true, ok: true, table: first.view,
        message: `Loaded your pasted data: ${T.rows.length} rows and ${T.cols.length} columns.` };
    } catch (e) { return { handled: true, ok: false, message: e.message }; }
  };
  return session;
}

g.VerveParsers = { parseDelimited, detectDelimiter, parseJSON, parseWorkbook, parseText, parseFile, normaliseDates, looksLikeData, extend };

const P = g.VervePrompts;
if (P) { const create = P.createSession; P.createSession = () => extend(create()); }
else if (g.console) g.console.warn('parsers.js must be loaded after prompts.js');
})(typeof window !== 'undefined' ? window : globalThis);
