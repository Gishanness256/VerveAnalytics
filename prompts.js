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
      case 'col': { p++; const