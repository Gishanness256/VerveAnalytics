/*  Verve Analytics - prompts.js
    Plain-text command engine: restructure scrambled data, sort/rank it and add
    calculated columns (IF, sums, averages and more). Exposes window.VervePrompts.
    Reads: xlsx, xls, csv (SheetJS), docx (mammoth), pdf (pdf.js). Runs in the browser only. */
(function (g) {
'use strict';
const WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

/* ---------- helpers ---------- */
const blank = v => v === null || v === undefined || v === '';
const cl = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const unq = s => cl(s).replace(/^["'“‘\[]+|["'”’\]]+$/g, '').trim();
const copy = T => ({ cols: T.cols.slice(), rows: T.rows.map(r => r.slice()) });
const lev = (a, b) => { const d = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };

/* Turns "$1,200.50", "UGX 5,000", "(300)", "12%" into numbers; leaves IDs/phones as text. */
function coerce(v) {
  if (typeof v !== 'string') return v;
  const s = v.trim(); if (!s) return '';
  const m = s.match(/^(\()?\s*([-+])?\s*(?:[A-Z]{3}\s+|[$€£¥]\s*)?([-+])?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(%)?\s*\)?$/);
  if (!m) return s;
  if (!m[5] && ((m[4].length > 1 && m[4][0] === '0') || m[4].length >= 10)) return s;
  let n = parseFloat(m[4].replace(/,/g, '') + (m[5] || ''));
  if (m[2] === '-' || m[3] === '-' || m[1]) n = -n;
  return m[6] ? n / 100 : n;
}
const nn = v => blank(v) ? NaN : typeof v === 'number' ? v : (c => typeof c === 'number' ? c : NaN)(coerce(String(v)));
const toNum = v => typeof v === 'number' ? v : blank(v) ? 0 : typeof v === 'boolean' ? +v : nn(v);
const truthy = v => v === true || (typeof v === 'number' && v !== 0) || (typeof v === 'string' && v !== '' && v.toLowerCase() !== 'false');
const names = h => { const seen = {}; return h.map((x, i) => { let n = cl(x) || 'Column ' + (i + 1); const k = n.toLowerCase(); if (seen[k]) { seen[k]++; n += ' ' + seen[k]; } else seen[k] = 1; return n; }); };

/* ---------- 1. RESTRUCTURING scrambled data ---------- */
/* items: [label, value] pairs, or null for a record break -> one row per record */
function records(items) {
  const cols = [], idx = {}, recs = []; let cur = null;
  const flush = () => { if (cur) recs.push(cur); cur = null; };
  for (const it of items) {
    if (!it) { flush(); continue; }
    const k = cl(it[0]), kl = k.toLowerCase();
    if (!(kl in idx)) { idx[kl] = cols.length; cols.push(k); }
    if (cur && kl in cur) flush();
    (cur = cur || {})[kl] = it[1];
  }
  flush();
  return { cols, rows: recs.map(r => cols.map(c => coerce(r[c.toLowerCase()] ?? ''))) };
}
function chunk(tokens, hints, notes) {
  const n = hints.n || hints.names.length;
  if (n < 1 || n > 50) throw new Error('Please choose between 1 and 50 columns.');
  const cols = hints.names ? hints.names.slice(0, n) : [];
  while (cols.length < n) cols.push('Column ' + (cols.length + 1));
  const rows = [];
  for (let i = 0; i < tokens.length; i += n) { const r = tokens.slice(i, i + n).map(coerce); while (r.length < n) r.push(''); rows.push(r); }
  notes.push(`I read the entries in order and placed every ${n} values into one row.` + (tokens.length % n ? ' The last row was incomplete, so I left blanks.' : ''));
  return { cols, rows };
}
function structureText(lines, hints, notes) {
  const L = lines.map(s => String(s).replace(/\u00a0/g, ' ').trim()), real = L.filter(Boolean);
  if (!real.length) return null;
  if (hints) {
    const n = hints.n || hints.names.length, com = real.every(l => l.split(',').length === n);
    return chunk(real.flatMap(l => /[\t|;]/.test(l) ? l.split(/\s*[\t|;]\s*/) : com ? l.split(/\s*,\s*/) : [l]).filter(Boolean), hints, notes);
  }
  const KV = /^([^:=]{1,40}?)\s*[:=]\s*(.*)$/, SEG = /\s*[,;|]\s*(?=[A-Za-z][^:=,;|]{0,30}\s*[:=])/;
  if (real.filter(l => KV.test(l) && !/^\w+:\/\//.test(l)).length >= real.length * 0.6) {
    const items = [];
    for (const l of L) {
      if (!l || /^[-=_*#~]{3,}$/.test(l)) { items.push(null); continue; }
      const segs = l.split(SEG);
      segs.forEach(sg => { const m = sg.match(KV); if (m) items.push([m[1], m[2]]); });
      if (segs.length > 1) items.push(null);
    }
    notes.push('I found "label: value" entries and turned each label into a column, with one row per record.');
    return records(items);
  }
  for (const re of [/\t/, /\s*\|\s*/, /\s*;\s*/, /\s*,\s*/, /\s{2,}/]) {
    const counts = real.map(l => l.split(re).length), freq = {};
    counts.forEach(c => freq[c] = (freq[c] || 0) + 1);
    const mode = +Object.keys(freq).sort((a, b) => freq[b] - freq[a])[0];
    if (mode < 2 || freq[mode] < real.length * 0.6) continue;
    const rows = real.map(l => { const p = l.split(re); if (p.length > mode) p.splice(mode - 1, p.length - mode + 1, p.slice(mode - 1).join(' ')); while (p.length < mode) p.push(''); return p; });
    const head = rows[0].every(c => c && typeof coerce(c) === 'string');
    notes.push('I split each line into columns' + (head ? ' and used the first line as the headings.' : ' and gave them generic headings.'));
    return { cols: head ? names(rows[0]) : rows[0].map((_, i) => 'Column ' + (i + 1)), rows: (head ? rows.slice(1) : rows).map(r => r.map(coerce)) };
  }
  notes.push('I could not see columns in this text, so every line is one entry. Tell me how the entries are laid out, for example "restructure into 3 columns Name, Age, City".');
  return { cols: ['Entry'], rows: real.map(l => [l]) };
}
function structureRows(raw, hints, notes) {
  let rows = raw.map(r => (r || []).map(c => typeof c === 'string' ? c.trim() : c)).filter(r => r.some(c => !blank(c)));
  if (!rows.length) return null;
  if (hints) return chunk(rows.flat().filter(c => !blank(c)), hints, notes);
  const w = Math.max(...rows.map(r => r.length)), keep = [...Array(w).keys()].filter(j => rows.some(r => !blank(r[j])));
  rows = rows.map(r => keep.map(j => r[j]));
  if (keep.length === 1) return structureText(rows.map(r => String(r[0])), null, notes);
  if (keep.length === 2) {
    const labs = rows.map(r => cl(r[0]).toLowerCase());
    if (labs.every(Boolean) && rows.every(r => typeof coerce(String(r[0])) === 'string') && new Set(labs).size <= rows.length / 2) {
      notes.push('Your data was a list of label and value pairs, so I turned each repeating group into one row.');
      return records(rows.map(r => [r[0], r[1]]));
    }
  }
  const need = Math.max(2, Math.ceil(keep.length * 0.6)), h = Math.max(0, rows.findIndex(r => r.filter(c => !blank(c)).length >= need));
  if (h > 0) notes.push(`I skipped ${h} title row${h > 1 ? 's' : ''} above the table.`);
  rows = rows.slice(h);
  const head = rows[0].every(c => blank(c) || typeof coerce(String(c)) === 'string');
  const cols = head ? names(rows[0]) : keep.map((_, i) => 'Column ' + (i + 1)), hk = cols.join('|').toLowerCase();
  const data = (head ? rows.slice(1) : rows).map(r => r.map(coerce)).filter(r => r.join('|').toLowerCase() !== hk);
  notes.push('I cleaned the headings and converted numbers such as "$1,200" or "12%" into real numbers.');
  return { cols, rows: data };
}
function hintsOf(s) {
  const h = {}; let m = s.match(/(\d+)\s+columns?/i); if (m) h.n = +m[1];
  m = s.match(/(?:columns?|headings?|headers?|fields?)\s*(?:called|named|are|:)?\s*:?\s*(.+)$/i);
  if (m) { const nm = m[1].split(/\s*(?:,|\||;|\band\b)\s*/).map(unq).filter(Boolean); if (nm.length) h.names = nm; }
  return h.n || h.names ? h : null;
}

/* ---------- 2. FILE READING ---------- */
async function extract(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase(), buf = await file.arrayBuffer();
  if (['xlsx', 'xls', 'csv', 'tsv'].includes(ext)) {
    if (!g.XLSX) throw new Error('The Excel reader did not load. Check your internet connection and reload the page.');
    const w = g.XLSX.read(buf);
    return { sheets: w.SheetNames.map(n => ({ name: n, rows: g.XLSX.utils.sheet_to_json(w.Sheets[n], { header: 1, blankrows: false, defval: '' }) })) };
  }
  if (ext === 'docx') {
    if (!g.mammoth) throw new Error('The Word reader did not load. Check your internet connection and reload the page.');
    const html = (await g.mammoth.convertToHtml({ arrayBuffer: buf.slice(0) })).value, doc = new DOMParser().parseFromString(html, 'text/html');
    const tables = [...doc.querySelectorAll('table')].map((t, i) => ({ name: 'Table ' + (i + 1), rows: [...t.rows].map(r => [...r.cells].map(c => cl(c.textContent))) }));
    if (tables.length) return { sheets: tables };
    return { lines: (await g.mammoth.extractRawText({ arrayBuffer: buf })).value.split(/\r?\n/) };
  }
  if (ext === 'pdf') {
    const lib = g.pdfjsLib; if (!lib) throw new Error('The PDF reader did not load. Check your internet connection and reload the page.');
    if (!lib.GlobalWorkerOptions.workerSrc) {
      try { lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([await (await fetch(WORKER)).text()], { type: 'text/javascript' })); }
      catch (e) { lib.GlobalWorkerOptions.workerSrc = WORKER; }
    }
    const pdf = await lib.getDocument({ data: buf }).promise, lines = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const rows = {};
      (await (await pdf.getPage(p)).getTextContent()).items.forEach(it => { if (it.str.trim()) (rows[Math.round(it.transform[5] / 3)] = rows[Math.round(it.transform[5] / 3)] || []).push(it); });
      Object.keys(rows).map(Number).sort((a, b) => b - a).forEach(y => {
        let s = '', end = null;
        rows[y].sort((a, b) => a.transform[4] - b.transform[4]).forEach(it => { const x = it.transform[4]; if (end !== null) s += x - end > 8 ? '\t' : x - end > 1 ? ' ' : ''; s += it.str; end = x + it.width; });
        lines.push(s.trim());
      });
    }
    if (!lines.some(Boolean)) throw new Error('This PDF has no selectable text (it may be a scan), so I cannot read it without an AI/OCR service.');
    return { lines };
  }
  throw new Error('I can read xlsx, xls, csv, docx and pdf files.');
}

/* ---------- 3. FORMULA LANGUAGE (plain words + Excel-style functions) ---------- */
const OPS = [
  ['ge', /^(?:is\s+)?(?:greater\s+than\s+or\s+equal\s+to|at\s+least|not\s+less\s+than|>=|≥)/i],
  ['le', /^(?:is\s+)?(?:less\s+than\s+or\s+equal\s+to|at\s+most|no\s+more\s+than|not\s+more\s+than|<=|≤)/i],
  ['ne', /^(?:is\s+not\s+equal\s+to|is\s+not|isn't|does\s+not\s+equal|not\s+equal\s+to|!=|<>)/i],
  ['gt', /^(?:is\s+)?(?:greater\s+than|more\s+than|larger\s+than|bigger\s+than|higher\s+than|above|exceeds|over|>)/i],
  ['lt', /^(?:is\s+)?(?:less\s+than|fewer\s+than|smaller\s+than|lower\s+than|below|under|<)/i],
  ['eq', /^(?:is\s+equal\s+to|equal\s+to|equals|is|==|=)/i],
  ['contains', /^(?:contains|includes)/i], ['starts', /^starts?\s+with/i], ['ends', /^ends?\s+with/i],
  ['and', /^(?:and|&&)/i], ['or', /^(?:or|\|\|)/i], ['not', /^(?:not|!)/i],
  ['if', /^if/i], ['then', /^then/i], ['else', /^(?:else|otherwise)/i], ['where', /^(?:where|when)/i],
  ['+', /^(?:\+|plus|added\s+to)/i], ['-', /^(?:-|minus)/i], ['*', /^(?:\*|×|times|multiplied\s+by)/i], ['/', /^(?:\/|÷|divided\s+by)/i],
  ['%', /^(?:%|mod)/i], ['^', /^\^/],
  ['by', /^(?:by|per|for\s+(?:each|every)|within\s+each|within|grouped\s+by)/i],
  ['(', /^\(/], [')', /^\)/], [',', /^,/]
];
const AGGOF = /^(running\s+total|running\s+sum|cumulative\s+(?:total|sum)|sum|total|average|avg|mean|minimum|maximum|min|max|lowest|highest|smallest|largest|count|number|median|rank)\s+(?:of|for)\s+/i;
const AGGMAP = { 'running total': 'CUMSUM', 'running sum': 'CUMSUM', 'cumulative total': 'CUMSUM', 'cumulative sum': 'CUMSUM', sum: 'SUM', total: 'SUM', average: 'AVERAGE', avg: 'AVERAGE', mean: 'AVERAGE', minimum: 'MIN', min: 'MIN', lowest: 'MIN', smallest: 'MIN', maximum: 'MAX', max: 'MAX', highest: 'MAX', largest: 'MAX', count: 'COUNT', number: 'COUNT', median: 'MEDIAN', rank: 'RANK' };
const FUNCS = 'IF, AND, OR, NOT, SUM, AVERAGE, MIN, MAX, COUNT, MEDIAN, SUMIF, COUNTIF, AVERAGEIF, CUMSUM, RANK, ROUND, ABS, SQRT, POWER, MOD, INT, UPPER, LOWER, LEN, CONCAT';

function resolveCol(T, name) {
  const n = unq(name).replace(/^(?:the\s+)?(?:column\s+)?/i, '').toLowerCase();
  let j = T.cols.findIndex(c => c.toLowerCase() === n);
  if (j < 0 && n.length >= 3) { const m = T.cols.map((c, i) => [c, i]).filter(([c]) => c.toLowerCase().includes(n)); if (m.length === 1) j = m[0][1]; }
  if (j < 0 && n.length >= 4) { const b = T.cols.map((c, i) => [lev(c.toLowerCase(), n), i]).sort((a, b) => a[0] - b[0])[0]; if (b && b[0] <= Math.max(1, n.length >> 2)) j = b[1]; }
  if (j < 0) throw new Error(`I can't find a column called "${unq(name)}". Your columns are: ${T.cols.join(', ')}.`);
  return j;
}
function lex(src, T) {
  const out = [], cols = T.cols.map((c, j) => ({ c: String(c), l: String(c).toLowerCase(), j })).sort((a, b) => b.c.length - a.c.length);
  const wb = (mm, rest) => !(/\w$/.test(mm) && /^\w/.test(rest));
  let s = src, m;
  while ((s = s.replace(/^\s+/, '')).length) {
    const low = s.toLowerCase();
    if ((m = s.match(/^"([^"]*)"|^'([^']*)'|^[“‘]([^”’]*)[”’]/))) { out.push({ t: 'str', v: m[1] ?? m[2] ?? m[3], raw: m[0] }); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^\[([^\]]+)\]/))) { out.push({ t: 'col', j: resolveCol(T, m[1]), raw: m[0] }); s = s.slice(m[0].length); continue; }
    const pm = s.match(AGGOF), cm = cols.find(x => low.startsWith(x.l) && wb(x.l, s.slice(x.l.length)));
    if (cm && (!pm || cm.l.length >= pm[0].length)) { out.push({ t: 'col', j: cm.j, raw: cm.c }); s = s.slice(cm.l.length); continue; }
    if (pm) { out.push({ t: 'aggof', v: AGGMAP[pm[1].toLowerCase().replace(/\s+/g, ' ')], raw: pm[0] }); s = s.slice(pm[0].length); continue; }
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:%|percent\b|per\s?cent\b)/i))) { out.push({ t: 'num', v: parseFloat(m[1]) / 100, raw: m[0] }); s = s.slice(m[0].length).replace(/^\s*of(?=\s)/i, '*'); if (s[0] === '*') out.push({ t: '*', raw: 'of' }), s = s.slice(1); continue; }
    if ((m = s.match(/^([A-Za-z_]\w*)\(/)) && (!/^(?:if|and|or|not|then|else|where)$/i.test(m[1]) || m[1] === m[1].toUpperCase())) { out.push({ t: 'func', v: m[1], raw: m[1] }); s = s.slice(m[1].length); continue; }
    let hit = false;
    for (const [t, re] of OPS) { const mm = s.match(re); if (mm && wb(mm[0], s.slice(mm[0].length))) { out.push({ t, raw: mm[0] }); s = s.slice(mm[0].length); hit = true; break; } }
    if (hit) continue;
    if ((m = s.match(/^(\d+(?:\.\d+)?|\.\d+)/))) { out.push({ t: 'num', v: parseFloat(m[1]), raw: m[0] }); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^[A-Za-z_\u00C0-\u024F][\w\u00C0-\u024F']*/))) {
      const rest = s.slice(m[0].length); out.push({ t: /^\s*\(/.test(rest) ? 'func' : 'word', v: m[0], raw: m[0] }); s = rest; continue;
    }
    throw new Error(`I didn't understand "${s.slice(0, 12)}" in "${src}".`);
  }
  return out;
}
function compare(op, a, b) {
  if (op === 'contains') return String(a).toLowerCase().includes(String(b).toLowerCase());
  if (op === 'starts') return String(a).toLowerCase().startsWith(String(b).toLowerCase());
  if (op === 'ends') return String(a).toLowerCase().endsWith(String(b).toLowerCase());
  const x = nn(a), y = nn(b); let c;
  if (Number.isFinite(x) && Number.isFinite(y)) c = x - y;
  else { const p = cl(a).toLowerCase(), q = cl(b).toLowerCase(); c = p === q ? 0 : p.localeCompare(q, undefined, { numeric: true }); }
  return { eq: c === 0, ne: c !== 0, gt: c > 0, lt: c < 0, ge: c >= 0, le: c <= 0 }[op];
}
function critFn(c) {
  if (typeof c === 'number') return v => nn(v) === c;
  const m = String(c).match(/^(>=|<=|<>|!=|>|<|=)?\s*([\s\S]*)$/), op = { '>=': 'ge', '<=': 'le', '<>': 'ne', '!=': 'ne', '>': 'gt', '<': 'lt', '=': 'eq' }[m[1] || '='];
  return v => compare(op, v, m[2]);
}
function calcOn(kind, a, rs) {
  const v = rs.map(a).filter(x => !blank(x)), nums = v.map(toNum).filter(Number.isFinite), sum = nums.reduce((s, x) => s + x, 0);
  switch (kind) {
    case 'SUM': return sum;
    case 'AVERAGE': return nums.length ? sum / nums.length : NaN;
    case 'MIN': return nums.length ? Math.min(...nums) : NaN;
    case 'MAX': return nums.length ? Math.max(...nums) : NaN;
    case 'COUNT': return v.length;
    case 'MEDIAN': { const s = nums.sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; }
  }
}
const ROWF = {
  IF: (c, a, b) => truthy(c) ? a : (b === undefined ? '' : b), AND: (...x) => x.every(truthy), OR: (...x) => x.some(truthy), NOT: x => !truthy(x),
  ROUND: (x, n = 0) => { const k = 10 ** toNum(n); return Math.round(toNum(x) * k) / k; }, ABS: x => Math.abs(toNum(x)), SQRT: x => Math.sqrt(toNum(x)),
  POWER: (x, y) => Math.pow(toNum(x), toNum(y)), MOD: (x, y) => toNum(x) % toNum(y), INT: x => Math.floor(toNum(x)),
  UPPER: x => String(x).toUpperCase(), LOWER: x => String(x).toLowerCase(), LEN: x => String(x).length, CONCAT: (...x) => x.join(''),
  SUM: (...x) => x.reduce((s, v) => s + toNum(v), 0), AVERAGE: (...x) => x.reduce((s, v) => s + toNum(v), 0) / x.length,
  MIN: (...x) => Math.min(...x.map(toNum)), MAX: (...x) => Math.max(...x.map(toNum)), COUNT: (...x) => x.filter(v => !blank(v)).length
};
/* compile(text, table) -> function(rowIndex) */
function compile(src, T) {
  const toks = lex(src, T), idx = () => [...Array(T.rows.length).keys()]; let p = 0;
  const isT = t => toks[p] && toks[p].t === t;
  const take = t => { if (!isT(t)) throw new Error(toks[p] ? `I didn't expect "${toks[p].raw}" in "${src}".` : `The formula "${src}" seems unfinished: I expected "${t}".`); return toks[p++]; };
  const suggest = w => { const b = T.cols.map(c => [lev(c.toLowerCase(), w.toLowerCase()), c]).sort((a, b) => a[0] - b[0])[0]; return b && w.length >= 4 && b[0] <= 2 ? b[1] : null; };
  function expr(bare) {
    if (isT('if')) { p++; const c = orx(false); take('then'); const a = expr(true); let b = () => ''; if (isT('else')) { p++; b = expr(true); } return r => truthy(c(r)) ? a(r) : b(r); }
    return orx(bare);
  }
  function orx(bare) { let l = andx(bare); while (isT('or')) { p++; const a = l, b = andx(bare); l = r => truthy(a(r)) || truthy(b(r)); } return l; }
  function andx(bare) { let l = notx(bare); while (isT('and')) { p++; const a = l, b = notx(bare); l = r => truthy(a(r)) && truthy(b(r)); } return l; }
  function notx(bare) { if (isT('not')) { p++; const n = notx(bare); return r => !truthy(n(r)); } return cmp(bare); }
  function cmp(bare) {
    const l = add(bare), op = toks[p] && ['eq', 'ne', 'gt', 'lt', 'ge', 'le', 'contains', 'starts', 'ends'].includes(toks[p].t) ? toks[p++].t : null;
    if (!op) return l;
    const alts = [add(true)];
    while (isT('or') && toks[p + 1] && ['word', 'str', 'num'].includes(toks[p + 1].t) && !(toks[p + 2] && ['eq', 'ne', 'gt', 'lt', 'ge', 'le', 'contains'].includes(toks[p + 2].t))) { p++; alts.push(add(true)); }
    return r => alts.some(b => compare(op, l(r), b(r)));
  }
  function add(bare) { let l = mul(bare); while (isT('+') || isT('-')) { const o = toks[p++].t, a = l, b = mul(false); l = o === '+' ? r => toNum(a(r)) + toNum(b(r)) : r => toNum(a(r)) - toNum(b(r)); } return l; }
  function mul(bare) { let l = unary(bare); while (isT('*') || isT('/') || isT('%')) { const o = toks[p++].t, a = l, b = unary(false); l = o === '*' ? r => toNum(a(r)) * toNum(b(r)) : o === '/' ? r => toNum(a(r)) / toNum(b(r)) : r => toNum(a(r)) % toNum(b(r)); } return l; }
  function unary(bare) { if (isT('-')) { p++; const u = unary(false); return r => -toNum(u(r)); } const b = primary(bare); if (isT('^')) { p++; const e = unary(false); return r => Math.pow(toNum(b(r)), toNum(e(r))); } return b; }
  function primary(bare) {
    const t = toks[p]; if (!t) throw new Error(`The formula "${src}" seems unfinished.`);
    switch (t.t) {
      case 'num': case 'str': p++; return () => t.v;
      case 'col': { p++; const f = r => T.rows[r][t.j]; f.col = t.j; return f; }
      case '(': { p++; const e = expr(bare); take(')'); return e; }
      case 'aggof': {
        p++; const a = unary(false); let cond = null, grp = null;
        if (isT('where')) { p++; cond = orx(false); }
        if (isT('by')) { p++; grp = primary(false); }
        return agg(t.v, a, cond, grp);
      }
      case 'func': {
        p++; take('('); const args = [];
        if (!isT(')')) do { args.push(expr(true)); } while (isT(',') && p++ >= 0);
        take(')'); return call(t.v.toUpperCase(), args);
      }
      case 'word': {
        if (!bare) { const s = suggest(t.v); throw new Error(`I can't find a column called "${t.v}"${s ? `. Did you mean "${s}"?` : `. Your columns are: ${T.cols.join(', ')}.`}`); }
        const w = []; while (isT('word')) w.push(toks[p++].v); const str = w.join(' '), s = suggest(str);
        if (s && s.toLowerCase() !== str.toLowerCase() && lev(s.toLowerCase(), str.toLowerCase()) <= 1) throw new Error(`I can't find "${str}". Did you mean the column "${s}"? (Put text values in quotes.)`);
        return () => str;
      }
    }
    throw new Error(`I didn't expect "${t.raw}" in "${src}".`);
  }
  function agg(kind, a, cond, grp, dir) {
    const ok = r => !cond || truthy(cond(r)), gk = r => grp ? String(grp(r)).toLowerCase() : '', memo = new Map();
    if (kind === 'CUMSUM') { let out; return r => { if (!out) { out = []; const acc = new Map(); idx().forEach(i => { const k = gk(i); acc.set(k, (acc.get(k) || 0) + (ok(i) ? toNum(a(i)) || 0 : 0)); out[i] = acc.get(k); }); } return out[r]; }; }
    if (kind === 'RANK') {
      const asc = /^asc/i.test(dir || '');
      return r => { const k = gk(r); if (!memo.has(k)) memo.set(k, idx().filter(i => gk(i) === k).map(a).filter(x => !blank(x)).map(toNum)); const v = a(r); if (blank(v)) return NaN; const x = toNum(v); return 1 + memo.get(k).filter(y => asc ? y < x : y > x).length; };
    }
    return r => { const k = gk(r); if (!memo.has(k)) memo.set(k, calcOn(kind, a, idx().filter(i => ok(i) && gk(i) === k))); return memo.get(k); };
  }
  function call(N, args) {
    N = { AVG: 'AVERAGE', MEAN: 'AVERAGE', RUNNINGTOTAL: 'CUMSUM' }[N] || N;
    if (['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'MEDIAN', 'CUMSUM', 'RANK'].includes(N) && (args.length === 1 || N === 'CUMSUM' || N === 'RANK' || N === 'MEDIAN')) {
      return agg(N, args[0], null, null, args[1] && args[1](0));
    }
    if (['SUMIF', 'COUNTIF', 'AVERAGEIF'].includes(N)) {
      if (args.length < 2 || args[0].col === undefined) throw new Error(`${N} needs a column, a condition and (optionally) a column to total, for example ${N}(Region, "North", Sales).`);
      const rng = args[0], crit = args[1], tgt = N === 'COUNTIF' ? rng : (args[2] || rng), kind = N === 'SUMIF' ? 'SUM' : N === 'COUNTIF' ? 'COUNT' : 'AVERAGE', memo = new Map();
      return r => { const c = crit(r), k = String(c); if (!memo.has(k)) { const test = critFn(c); memo.set(k, calcOn(kind, tgt, idx().filter(i => test(rng(i))))); } return memo.get(k); };
    }
    if (!ROWF[N]) throw new Error(`I don't know the function "${N}". I know: ${FUNCS}.`);
    return r => ROWF[N](...args.map(f => f(r)));
  }
  const f = expr(false);
  if (p < toks.length) throw new Error(`I couldn't understand "${toks.slice(p).map(t => t.raw).join(' ')}" in "${src}".`);
  return f;
}

/* ---------- 4. SESSION + COMMANDS ---------- */
/* "convert to word", "turn this PDF into Excel", "make it editable" -> { formats: ['docx', 'xlsx'] } or null.
   A bare "convert" still means restructure, and "export excel" still exports the current table. */
const KIND = '(?:(?:an?|editable|ms|microsoft)\\s+)*(?:word|docx|excel|xlsx|spreadsheet|document)s?(?:\\s+(?:document|file|sheet|spreadsheet|workbook|format)s?)*';
const KINDS = `(${KIND}(?:\\s*(?:,|&|\\+|/|\\band\\b|\\bor\\b)\\s*${KIND})*)`;
const CONVERT = [
  new RegExp(`^(?:convert|turn|transform|change)\\b.*?\\b(?:to|into|as)\\s+${KINDS}$`, 'i'),
  new RegExp(`^(?:png|jpe?g|pdf|image|photo|picture|scan)s?\\s+(?:to|into)\\s+${KINDS}$`, 'i'),
  /^(?:convert|make)\s+(?:(?:it|this|that|them|these)\s+|(?:the\s+|my\s+)?(?:pngs?|jpe?gs?|pdfs?|images?|photos?|pictures?|scans?|files?)\s+)?editable()$/i
];
function conversionRequest(raw) {
  const t = cl(raw).replace(/[.!?]+$/, '').replace(/^(?:(?:please|pls|kindly|can you|could you|would you|i want to|i would like to|i'd like to)\s+)+/i, '').replace(/\s+please$/i, '');
  for (const re of CONVERT) {
    const m = t.match(re); if (!m) continue;
    const formats = [];
    if (/word|docx/i.test(m[1])) formats.push('docx');
    if (/excel|xlsx|spreadsheet/i.test(m[1])) formats.push('xlsx');
    return { formats: formats.length ? formats : ['docx', 'xlsx'] };
  }
  return null;
}
const HELP = [
  'Here is what you can tell me, in plain text:',
  '• Restructure: "restructure", "restructure into 4 columns", "restructure with columns Name, Age, City"',
  '• Sort / rank: "sort by Sales descending", "rank by Score", "sort by Region then by Sales high to low", "top 5 by Sales", "bottom 3 by Cost"',
  '• New column: "add column Total = Price * Qty", "add column Commission = 10% of Sales", "add column Profit = Revenue minus Cost"',
  '• IF logic: "add column Status = if Sales > 1000 then High else if Sales > 500 then Medium else Low" (also: and, or, not, contains, at least, at most)',
  '• Sums and more: "add column Share = Sales / sum of Sales", "add column Region Total = sum of Sales by Region", "add column Running Total = running total of Sales", "add rank column by Sales"',
  '• Excel functions work too: SUM, AVERAGE, MIN, MAX, COUNT, MEDIAN, SUMIF, COUNTIF, AVERAGEIF, ROUND, ABS, SQRT, POWER, MOD, IF, AND, OR, NOT, UPPER, LOWER, CONCAT',
  '• Summaries: "total Sales by Region", "average Score per Class", "what is the average of Sales"',
  '• Tidy up: "keep rows where Sales > 100", "remove rows where Region is North", "remove duplicates", "rename column Qty to Quantity", "delete column Notes"',
  '• Convert PNG, JPG or PDF: "convert to word", "convert to excel", "convert to editable docx and xlsx"',
  '• Other: "show columns", "show table", "undo", "reset", "download excel", "download csv"'
].join('\n');

function createSession() {
  const S = { tables: [], active: null };
  const view = T => ({ title: T.name, cols: T.cols, rows: T.rows });
  function build(src, hints) {
    const notes = [], r = src.type === 'rows' ? structureRows(src.rows, hints, notes) : structureText(src.lines, hints, notes);
    return r && r.cols.length ? { ...r, notes } : null;
  }
  function add(name, src) {
    const b = build(src, null); if (!b) return null;
    const T = { name, src, cols: b.cols, rows: b.rows, notes: b.notes, undo: [] }; T.base = copy(T); S.tables.push(T); S.active = T; return T;
  }
  const info = T => ({ title: T.name, notes: T.notes, view: view(T) });
  S.loadRows = (name, rows) => { const T = add(name, { type: 'rows', rows }); if (!T) throw new Error(`I could not find any data in ${name}.`); return [info(T)]; };
  S.loadLines = (name, lines) => { const T = add(name, { type: 'text', lines }); if (!T) throw new Error(`I could not find any data in ${name}.`); return [info(T)]; };
  /* a table that already has clean headings (the interface reads the files itself) */
  S.loadTable = (name, cols, rows) => {
    const data = rows.map(r => cols.map((_, i) => coerce(r[i] ?? '')));
    const T = { name, src: { type: 'rows', rows: [cols, ...rows] }, cols: cols.slice(), rows: data, notes: [], undo: [] };
    T.base = copy(T); S.tables.push(T); S.active = T; return T;
  };
  S.load = async file => {
    const x = await extract(file), made = [];
    if (x.sheets) x.sheets.forEach(s => { const T = add(x.sheets.length > 1 ? `${file.name} - ${s.name}` : file.name, { type: 'rows', rows: s.rows }); if (T) made.push(T); });
    else { const T = add(file.name, { type: 'text', lines: x.lines }); if (T) made.push(T); }
    if (!made.length) throw new Error(`I could not find any data in ${file.name}.`);
    S.active = made[0]; return made.map(info);
  };
  S.run = input => { try { return dispatch(input); } catch (e) { return { handled: true, ok: false, message: e.message }; } };

  function dispatch(raw) {
    let t = cl(raw).replace(/[.!]+$/, '');
    for (let k = 0; k < 2; k++) t = t.replace(/^(?:please|pls|kindly|can you|could you|would you|i want you to|i want to|i would like to|i'd like to|let's|lets)\s+/i, '');
    const L = t.toLowerCase(), T = S.active; let m;
    const need = () => { if (!T) throw new Error('Attach an Excel, CSV, Word or PDF file first. Then tell me what to do with it.'); };
    const snap = () => { T.undo.push(copy(T)); if (T.undo.length > 20) T.undo.shift(); };
    const done = (message, o = {}) => ({ handled: true, ok: true, message, table: T && view(T), ...o });
    const col = n => resolveCol(T, n);
    if (/^(help|commands|what can you do|how do i use( this)?)\b/.test(L)) return { handled: true, ok: true, message: HELP };
    if (/^undo\b/.test(L)) { need(); const u = T.undo.pop(); if (!u) throw new Error('There is nothing to undo.'); T.cols = u.cols; T.rows = u.rows; return done('Undone. Your table is back to the previous version.'); }
    if (/^(reset|start over|revert)\b/.test(L)) { need(); snap(); const b = copy(T.base); T.cols = b.cols; T.rows = b.rows; return done('Back to the first organised version of your data. Say "undo" to return to your latest changes.', { changed: true }); }
    if (/^(download|export|save)\b/.test(L)) { need(); return done('Preparing your file.', { action: 'download', format: /csv/.test(L) ? 'csv' : 'xlsx' }); }
    if ((m = L.match(/^(?:use|switch to|work on|open|select)\s+(?:sheet|table|file)?\s*(.+)$/)) && S.tables.length > 1) {
      const k = m[1].trim(), n = /^\d+$/.test(k) ? S.tables[+k - 1] : S.tables.find(x => x.name.toLowerCase().includes(k));
      if (!n) throw new Error('I could not find that table. Your tables are: ' + S.tables.map((x, i) => `${i + 1}. ${x.name}`).join(', '));
      S.active = n; return { handled: true, ok: true, message: `Now working on ${n.name}.`, table: view(n) };
    }
    /* image / PDF to Word and Excel (the interface does the work: action "convert") */
    const cv = conversionRequest(t);
    if (cv) return { handled: true, ok: true, action: 'convert', formats: cv.formats, message: 'Converting your file.' };
    /* restructure */
    if (/^(?:re-?organi[sz]e|organi[sz]e|restructure|re-?structure|tidy|clean(?:\s+up)?|structure|convert)\b/.test(L)) {
      need(); const b = build(T.src, hintsOf(t)); if (!b) throw new Error('I could not find data to restructure.');
      snap(); T.cols = b.cols; T.rows = b.rows; T.base = copy(T);
      return done(`${b.notes.join(' ')}\nYou now have ${T.rows.length} rows and ${T.cols.length} columns: ${T.cols.join(', ')}.`, { changed: true });
    }
    /* add a rank column */
    if ((m = t.match(/^(?:add|create|insert|make|generate)\s+(?:an?\s+)?(?:new\s+)?rank(?:ing)?\s+column\b(.*)$/i))) {
      need(); const { keys } = sortSpec(m[1], 'desc'); if (!keys.length) throw new Error('Rank by which column? For example: "add rank column by Sales".');
      const { j, dir } = keys[0], vals = T.rows.map(r => r[j]);
      return setCol('Rank', vals.map(v => blank(v) ? '' : 1 + vals.filter(w => !blank(w) && (dir === 'desc' ? cmpv(w, v) > 0 : cmpv(w, v) < 0)).length), `Added a Rank column (${dir === 'desc' ? 'highest' : 'lowest'} value = 1) based on ${T.cols[j]}.`);
    }
    /* sort / rank */
    if ((m = t.match(/^(sort|rank|order|arrange)\b(.*)$/i)) && (m[1].toLowerCase() !== 'arrange' || /\bby\b/i.test(m[2]))) {
      need(); const { keys } = sortSpec(m[2], m[1].toLowerCase() === 'rank' ? 'desc' : 'asc');
      if (!keys.length) throw new Error('Sort by which column? For example: "sort by Sales descending".');
      snap();
      T.rows = T.rows.map((r, i) => [r, i]).sort((x, y) => { for (const { j, dir } of keys) { const a = x[0][j], b = y[0][j]; if (blank(a) || blank(b)) { if (blank(a) && blank(b)) continue; return blank(a) ? 1 : -1; } const c = cmpv(a, b); if (c) return dir === 'desc' ? -c : c; } return x[1] - y[1]; }).map(x => x[0]);
      const sh = keys[0].j;
      return done(`Sorted by ${keys.map(k => `${T.cols[k.j]} (${k.dir === 'desc' ? 'high to low' : 'low to high'})`).join(', then ')}.`, { changed: true, hl: sh });
    }
    /* top / bottom / first / last N */
    if ((m = t.match(/^(?:show\s+|give me\s+|list\s+|keep\s+|get\s+|display\s+)?(?:only\s+)?(?:the\s+)?(top|bottom|first|last)\s+(\d+)(?:\s+(?:rows|records|entries|items|results|lines))?(?:\s+(?:by|on|according to|based on|using|for|in)\s+(.+))?$/i))) {
      need(); const w = m[1].toLowerCase(), n = +m[2]; snap();
      if (w === 'first') T.rows = T.rows.slice(0, n); else if (w === 'last') T.rows = T.rows.slice(-n);
      else {
        if (!m[3]) throw new Error(`${w === 'top' ? 'Top' : 'Bottom'} ${n} by which column? For example: "top ${n} by Sales".`);
        const j = col(m[3].replace(/\b(descending|ascending|desc|asc)\b/ig, '')), desc = w === 'top';
        T.rows = T.rows.filter(r => !blank(r[j])).sort((a, b) => desc ? cmpv(b[j], a[j]) : cmpv(a[j], b[j])).slice(0, n);
        return done(`Kept the ${w} ${n} rows by ${T.cols[j]}. Say "undo" to bring the other rows back.`, { changed: true, hl: j });
      }
      return done(`Kept the ${w} ${n} rows. Say "undo" to bring the other rows back.`, { changed: true });
    }
    /* add a calculated column */
    const ac = parseAdd(t);
    if (ac) {
      need(); const f = compile(ac.expr, T); let bad = 0;
      const vals = T.rows.map((_, r) => { let v = f(r); if (typeof v === 'number') { if (!Number.isFinite(v)) { bad++; return ''; } return Math.round(v * 1e10) / 1e10; } return typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v; });
      return setCol(ac.name, vals, `Added the column "${ac.name}" = ${ac.expr}.`, bad ? ` ${bad} row${bad > 1 ? 's' : ''} could not be calculated (blank or text values, or dividing by zero), so I left them empty.` : '');
    }
    /* filter rows */
    if ((m = t.match(/^(filter|keep|show only|show|remove|delete|drop|exclude)\s+(?:only\s+)?(?:the\s+)?(?:rows|records|entries|data|items)?\s*(?:where|with|if|when|for which)\s+(.+)$/i))) {
      need(); const drop = /^(remove|delete|drop|exclude)$/i.test(m[1]), f = compile(m[2], T), before = T.rows.length; snap();
      T.rows = T.rows.filter((_, r) => truthy(f(r)) !== drop);
      return done(`${drop ? 'Removed' : 'Kept'} rows where ${m[2]}. ${T.rows.length} of ${before} rows remain. Say "undo" to restore them.`, { changed: true });
    }
    if (/^(?:remove|delete|drop)\s+(?:all\s+)?(?:the\s+)?duplicates?(?:\s+rows)?$/.test(L)) { need(); snap(); const seen = new Set(), b = T.rows.length; T.rows = T.rows.filter(r => { const k = JSON.stringify(r).toLowerCase(); return seen.has(k) ? false : (seen.add(k), true); }); return done(`Removed ${b - T.rows.length} duplicate row${b - T.rows.length === 1 ? '' : 's'}.`, { changed: true }); }
    if ((m = t.match(/^(?:remove|delete|drop)\s+(?:the\s+)?column\s+(.+)$/i))) { need(); const j = col(m[1]); snap(); const nm = T.cols[j]; T.cols.splice(j, 1); T.rows.forEach(r => r.splice(j, 1)); return done(`Deleted the column "${nm}".`, { changed: true }); }
    if ((m = t.match(/^rename\s+(?:the\s+)?(?:column\s+)?(.+?)\s+(?:to|as|into)\s+(.+)$/i))) { need(); const j = col(m[1]); snap(); const old = T.cols[j]; T.cols[j] = unq(m[2]); return done(`Renamed "${old}" to "${T.cols[j]}".`, { changed: true, hl: j }); }
    /* group summaries */
    const g1 = t.match(/^(?:show\s+|give me\s+|what is\s+|what's\s+)?(?:the\s+)?(sum|total|average|avg|mean|count|min|minimum|max|maximum)\s+(?:of\s+)?(.+?)\s+(?:by|per|for each|grouped by|for every)\s+(.+)$/i),
      g2 = t.match(/^group\s+by\s+(.+?)\s*(?:and|,|then)?\s*(sum|total|average|avg|mean|count|min|minimum|max|maximum)\s+(?:of\s+)?(.+)$/i);
    if (g1 || g2) {
      need(); const kind = AGGMAP[(g1 ? g1[1] : g2[2]).toLowerCase()], vj = col(g1 ? g1[2] : g2[3]), gj = col(g1 ? g1[3] : g2[1]), groups = new Map();
      T.rows.forEach((r, i) => { const k = String(r[gj]); (groups.get(k) || groups.set(k, []).get(k)).push(i); });
      const f = r => T.rows[r][vj], label = `${kind === 'SUM' ? 'Total' : kind[0] + kind.slice(1).toLowerCase()} ${T.cols[vj]}`;
      const rows = [...groups].map(([k, rs]) => [k, Math.round(calcOn(kind, f, rs) * 1e6) / 1e6]);
      return { handled: true, ok: true, message: `${label} for each ${T.cols[gj]}. (Your main table is unchanged. To store this in your table, use "add column ... = ${kind === 'SUM' ? 'sum' : 'average'} of ${T.cols[vj]} by ${T.cols[gj]}".)`, table: { title: `${label} by ${T.cols[gj]}`, cols: [T.cols[gj], label], rows } };
    }
    /* quick answers: "what is the average of Sales" */
    if (T && (/^(?:what(?:'s| is| are)|calculate|compute|find|work out|show me|give me|tell me|how (?:much|many))\b/.test(L) || AGGOF.test(t))) {
      try {
        const f = compile(t.replace(/^(?:what(?:'s| is| are)|calculate|compute|find|work out|show me|give me|tell me|how (?:much|many))\s+(?:is\s+|are\s+)?(?:the\s+)?/i, ''), T), v = T.rows.map((_, r) => f(r));
        if (v.length && v.every(x => x === v[0])) return { handled: true, ok: true, message: `${typeof v[0] === 'number' ? Math.round(v[0] * 1e6) / 1e6 : v[0]}` };
        return { handled: true, ok: false, message: 'That gives a different value on every row. To store it, say "add column NAME = ..." with the formula.' };
      } catch (e) { /* not a formula - fall through */ }
    }
    if (/^(?:show|display|view|list)\s+(?:the\s+)?(?:column|columns|headings|headers|fields)\b/.test(L)) { need(); return done('Your columns are: ' + T.cols.join(', ') + '.'); }
    if (/^(?:show|display|view|preview|print)\b(?:\s+(?:me\s+)?(?:the\s+|my\s+)?(?:table|data|sheet|all|everything|rows))?$/.test(L)) { need(); return done(`Here is your data: ${T.rows.length} rows and ${T.cols.length} columns.`); }
    return { handled: false };

    /* ----- inner helpers ----- */
    function setCol(name, vals, msg, extra = '') {
      snap(); let j = T.cols.findIndex(c => c.toLowerCase() === name.toLowerCase());
      if (j >= 0) { T.rows.forEach((r, i) => r[j] = vals[i]); msg = msg.replace('Added', 'Replaced'); } else { j = T.cols.length; T.cols.push(name); T.rows.forEach((r, i) => r.push(vals[i])); }
      return done(msg + extra, { changed: true, hl: j });
    }
  }
  function cmpv(a, b) { const na = typeof a === 'number', nb = typeof b === 'number'; if (na && nb) return a - b; if (na !== nb) return na ? -1 : 1; return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }); }
  function sortSpec(spec, defDir) {
    const T = S.active, ASC = /\b(ascending|asc|a\s*(?:-|to)\s*z|(?:low|small)(?:est)?\s*(?:to|->)\s*(?:high|big|large)(?:est)?|(?:smallest|lowest|oldest)\s+first|increasing)\b/i,
      DESC = /\b(descending|desc|z\s*(?:-|to)\s*a|(?:high|big|large)(?:est)?\s*(?:to|->)\s*(?:low|small)(?:est)?|(?:largest|highest|biggest|newest)\s+first|decreasing)\b/i;
    spec = spec.replace(/\b(the|data|table|rows|records|entries|my|everything|results|list|sheet|them|it)\b/gi, ' ').replace(/^\s*(?:by|on|according to|based on|using|against|from)\s+/i, '');
    const keys = spec.split(/\s*(?:,|\band then\b|\bthen\b)\s*(?:by\s+)?/i).map(k => k.trim()).filter(Boolean).map(k => {
      const dir = DESC.test(k) ? 'desc' : ASC.test(k) ? 'asc' : defDir;
      return { j: resolveCol(T, k.replace(DESC, '').replace(ASC, '').replace(/^(?:by|on)\s+/i, '')), dir };
    });
    return { keys };
  }
  function parseAdd(t) {
    const m = t.match(/^(?:add|create|insert|make|generate|build|calculate|compute|work out|new)\s+(.*)$/i); if (!m) return null;
    let body = m[1], r;
    if (!/^(?:an?\s+|the\s+)?(?:new\s+)?column\b/i.test(body) && (r = body.match(/^(.*?)\s+(?:as|into|in|to)\s+(?:an?\s+)?(?:new\s+)?column\s*(?:called|named|titled)?\s*[:"']?\s*"?([^"]+?)"?$/i))) return { expr: r[1], name: unq(r[2]) };
    const hasCol = /^(?:an?\s+|the\s+)?(?:new\s+)?column\b/i.test(body);
    if (hasCol) body = body.replace(/^(?:an?\s+|the\s+)?(?:new\s+)?column\s*/i, '');
    else if (!/^(?:calculate|compute|work out)\b/i.test(t) && !(r = body.match(/^(.+?)\s+column\s*(?:=|:|\bas\b|\bequals\b)\s*(.+)$/i))) return null;
    if (r && !hasCol) return { name: unq(r[1]), expr: r[2] };
    const s = body.match(/^(?:(?:called|named|titled)\s+)?(?:"([^"]+)"|'([^']+)'|(.+?))\s*(?:=|:|\bas\b|\bto be\b|\bequal to\b|\bequals\b|\bthat is\b|\bwhich is\b)\s*(.+)$/i);
    if (s) return { name: unq(s[1] || s[2] || s[3]), expr: s[4] };
    if (!hasCol) return null;
    return { name: cl(body).slice(0, 30).replace(/^./, c => c.toUpperCase()), expr: body };
  }
  return S;
}

/* ---------- 5. EXPORT ---------- */
function exportTable(v, kind) {
  const aoa = [v.cols, ...v.rows], base = String(v.title || 'verve-data').replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_');
  let blob, name;
  if (kind === 'csv' || !g.XLSX) {
    const csv = aoa.map(r => r.map(c => { const s = String(c == null ? '' : c); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
    blob = new Blob(['\ufeff' + csv], { type: 'text/csv' }); name = base + '_organised.csv';
  } else {
    const wb = g.XLSX.utils.book_new(); g.XLSX.utils.book_append_sheet(wb, g.XLSX.utils.aoa_to_sheet(aoa), 'Data');
    blob = new Blob([g.XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/octet-stream' }); name = base + '_organised.xlsx';
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); return name;
}

g.VervePrompts = { version: '1.0', createSession, exportTable, conversionRequest, help: HELP };
})(typeof window !== 'undefined' ? window : globalThis);
