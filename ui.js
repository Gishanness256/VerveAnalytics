/* Verve Analytics: interface, file reading, commands and exports. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const thread = $('thread'), log = $('log'), q = $('q'), tray = $('tray'), picker = $('f'),
      menu = $('menu'), clip = $('clip'), note = $('err'), box = $('box');
const HINT = note.textContent;
const files = [];          // {name, size, sheets:[{name, table}]}
let pending = [];          // File objects waiting to be sent
let table = null;          // {cols:[], rows:[[]]}
let title = 'data';
let history = [];
let busy = false;
let sources = [];          // last PNG, JPG or PDF files, for "convert to word / excel"
const isSource = f => /\.(png|jpe?g|pdf)$/i.test(f.name);
window.VERVE_OCR = window.VERVE_OCR || { workerPath: 'worker.min.js' };

/* ---------- tabs ---------- */
const nav = document.querySelector('nav');
['Chat', 'Files', 'About'].forEach(name => {
  const b = el('button', { type: 'button', textContent: name === 'Files' ? 'My files' : name });
  b.setAttribute('role', 'tab');
  b.dataset.tab = name;
  b.onclick = () => show(name);
  nav.append(b);
});
function show(name) {
  nav.querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.id === name));
}
show('Chat');

/* ---------- numbers and tables ---------- */
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').trim();
  const neg = /^\(.*\)$/.test(s);
  s = s.replace(/^\((.*)\)$/, '$1').replace(/^(UGX|KES|TZS|USD|\$|£|€)\s*/i, '').replace(/%$/, '');
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  return neg ? -Number(s) : Number(s);
}
const fmt = n => String(Math.round(n * 1e6) / 1e6);

function clean(raw) {
  const rows = raw.map(r => Array.from(r, c => String(c ?? '').replace(/\s+/g, ' ').trim()))
                  .filter(r => r.some(c => c !== ''));
  if (!rows.length) return null;
  const filled = r => r.filter(Boolean).length;
  const widest = rows.reduce((m, r) => Math.max(m, filled(r)), 0);
  // Header: first row that is at least 60% as full as the fullest (skips titles).
  const start = rows.findIndex(r => filled(r) >= Math.max(1, Math.ceil(widest * 0.6)));
  const body = rows.slice(start);
  const width = body.reduce((m, r) => Math.max(m, r.length), 0);
  const keep = [...Array(width).keys()].filter(i => body.some(r => r[i]));
  const seen = {};
  const cols = keep.map((i, n) => {
    const name = body[0][i] || `Column ${n + 1}`;
    const k = name.toLowerCase();
    seen[k] = (seen[k] || 0) + 1;
    return seen[k] > 1 ? `${name} ${seen[k]}` : name;
  });
  const data = body.slice(1).map(r => keep.map(i => r[i] ?? ''))
                   .filter(r => r.join('|').toLowerCase() !== keep.map(i => body[0][i] ?? '').join('|').toLowerCase());
  return { cols, rows: data };
}

/* ---------- text, JSON ---------- */
function splitDelimited(text, d) {
  const out = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (c === d) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  row.push(cell); out.push(row);
  return out;
}
function textRows(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return [];
  const sample = lines.slice(0, 20);
  const score = d => sample.filter(l => l.includes(d)).length / sample.length;
  for (const d of ['\t', '|', ',', ';']) {
    if (score(d) >= 0.6) {
      if (d === '|') return lines.filter(l => !/^[\s|:+-]+$/.test(l))
        .map(l => l.trim().replace(/^\||\|$/g, '').split('|'));
      return splitDelimited(text, d);
    }
  }
  const gap = sample.filter(l => /\S\s{2,}\S/.test(l)).length / sample.length;
  return lines.map(l => l.trim().split(gap >= 0.6 ? /\s{2,}/ : /\s+/));
}
function jsonRows(text, lines) {
  let data = lines ? text.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l)) : JSON.parse(text);
  if (!Array.isArray(data)) data = Object.values(data).find(Array.isArray) || [data];
  if (data.every(Array.isArray)) return data;
  const objs = data.map(o => (o && typeof o === 'object') ? o : { Value: o });
  const keys = [...new Set(objs.flatMap(o => Object.keys(o)))];
  return [keys, ...objs.map(o => keys.map(k =>
    o[k] && typeof o[k] === 'object' ? JSON.stringify(o[k]) : o[k]))];
}

/* ---------- file readers ---------- */
function need(lib, file) {
  if (!window[lib]) throw new Error(`${file} did not load. Put it in the same folder as the page.`);
  return window[lib];
}
async function readPdf(file) {
  const pdf = need('pdfjsLib', 'pdf.min.js');
  pdf.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
  const doc = await pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const items = (await (await doc.getPage(p)).getTextContent()).items.filter(i => i.str.trim());
    items.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
    let y = null, line = [];
    const flush = () => {
      if (!line.length) return;
      line.sort((a, b) => a.transform[4] - b.transform[4]);
      const cells = [];
      for (const i of line) {
        const x = i.transform[4], last = cells[cells.length - 1];
        const gap = (i.height || 10) * 0.8;
        if (last && x - last.end < gap) {
          last.text += (x - last.end > 1 ? ' ' : '') + i.str; last.end = x + i.width;
        } else cells.push({ text: i.str, x, end: x + i.width });
      }
      lines.push(cells); line = [];
    };
    for (const i of items) {
      if (y !== null && Math.abs(i.transform[5] - y) > 3) flush();
      y = i.transform[5]; line.push(i);
    }
    flush();
  }
  if (!lines.length) throw new Error('This PDF has no selectable text (it may be a scan). Type convert to word or convert to excel instead.');
  const widest = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const head = lines.find(l => l.length === widest);
  const mid = c => (c.x + c.end) / 2;
  return lines.slice(lines.indexOf(head)).map(l => {
    const row = Array(head.length).fill('');
    for (const c of l) {
      let best = 0;
      head.forEach((h, i) => { if (Math.abs(mid(h) - mid(c)) < Math.abs(mid(head[best]) - mid(c))) best = i; });
      row[best] = row[best] ? `${row[best]} ${c.text}` : c.text;
    }
    return row;
  });
}
async function readPng(file) {
  const T = need('Tesseract', 'tesseract.min.js');
  const worker = await T.createWorker('eng', 1, { workerPath: 'worker.min.js' });
  try {
    await worker.setParameters({ preserve_interword_spaces: '1' });
    return (await worker.recognize(file)).data.text;
  } finally {
    await worker.terminate();
  }
}
window.readPng = readPng;

async function readFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'xlsx' || ext === 'xls') {
    const X = need('XLSX', 'xlsx.full.min.js');
    const wb = X.read(await file.arrayBuffer(), { type: 'array' });
    return wb.SheetNames.map(n => ({ name: n,
      table: clean(X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' })) }));
  }
  let rows;
  if (ext === 'pdf') rows = await readPdf(file);
  else if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') rows = textRows(await readPng(file));
  else if (ext === 'docx') {
    const m = need('mammoth', 'mammoth.browser.min.js');
    const arrayBuffer = await file.arrayBuffer();
    const html = (await m.convertToHtml({ arrayBuffer })).value;
    const tables = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('table')];
    if (tables.length) return tables.map((t, i) => ({ name: `Table ${i + 1}`,
      table: clean([...t.rows].map(r => [...r.cells].map(c => c.textContent))) }));
    rows = textRows((await m.extractRawText({ arrayBuffer })).value.replace(/\n\n/g, '\n'));
  } else {
    const text = (await file.text()).replace(/^\uFEFF/, '');
    if (ext === 'json' || ext === 'jsonl') rows = jsonRows(text, ext === 'jsonl');
    else if (ext === 'csv') rows = splitDelimited(text, (text.split('\n')[0].match(/;/g) || []).length >
                                                       (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',');
    else if (ext === 'tsv') rows = splitDelimited(text, '\t');
    else rows = textRows(text);
  }
  return [{ name: 'Data', table: clean(rows) }];
}

/* ---------- expressions (no eval) ---------- */
function findCol(name) {
  const k = String(name).trim().replace(/^["'\[]|["'\]]$/g, '').toLowerCase();
  const i = table.cols.findIndex(c => c.toLowerCase() === k);
  if (i < 0) throw new Error(`No column called "${name}". Columns: ${table.cols.join(', ')}.`);
  return i;
}
function tokens(src) {
  const cols = table.cols.map((c, i) => [c.toLowerCase(), i]).sort((a, b) => b[0].length - a[0].length);
  const out = []; let s = src.trim();
  while (s) {
    let m;
    const low = s.toLowerCase();
    const col = cols.find(([c]) => low.startsWith(c) && !(/\w$/.test(c) && /^\w/.test(low.slice(c.length))));
    if (col) { out.push({ t: 'col', v: col[1] }); s = s.slice(col[0].length); }
    else if ((m = s.match(/^("([^"]*)"|'([^']*)')/))) { out.push({ t: 'str', v: m[2] ?? m[3] }); s = s.slice(m[0].length); }
    else if ((m = s.match(/^\d+(\.\d+)?/))) { out.push({ t: 'num', v: Number(m[0]) }); s = s.slice(m[0].length); }
    else if ((m = s.match(/^(>=|<=|!=|<>|==|[-+*\/()<>=])/))) { out.push({ t: 'op', v: m[0] }); s = s.slice(m[0].length); }
    else if ((m = s.match(/^(if|then|else|and|or|contains)\b/i))) { out.push({ t: 'op', v: m[0].toLowerCase() }); s = s.slice(m[0].length); }
    else if ((m = s.match(/^[^\s()<>=!+*\/]+/))) { out.push({ t: 'str', v: m[0], word: true }); s = s.slice(m[0].length); }
    else throw new Error(`I could not read "${s}".`);
    s = s.trimStart();
  }
  return out;
}
// Returns a function (row) => value.
function compile(src) {
  const t = tokens(src); let p = 0;
  const is = v => t[p] && t[p].t === 'op' && t[p].v === v;
  const eat = v => { if (!is(v)) throw new Error(`Expected "${v}" in: ${src}`); p++; };
  const binary = (next, ops) => () => {
    let left = next();
    while (t[p] && t[p].t === 'op' && ops[t[p].v]) {
      const f = ops[t[p++].v], a = left, b = next();
      left = r => f(a(r), b(r));
    }
    return left;
  };
  const math = f => (a, b) => {
    const x = num(a), y = num(b);
    if (x === null || y === null) return '';
    const z = f(x, y);
    return Number.isFinite(z) ? z : '';
  };
  const cmp = f => (a, b) => {
    const x = num(a), y = num(b);
    if (x !== null && y !== null) return f(x, y);
    if (a === '' || b === '') return f === eq || f === ne ? f(String(a), String(b)) : false;
    return f(String(a).toLowerCase(), String(b).toLowerCase());
  };
  const eq = (a, b) => a === b, ne = (a, b) => a !== b;
  function value() {
    const k = t[p++];
    if (!k) throw new Error(`The expression is incomplete: ${src}`);
    if (k.t === 'col') return r => r[k.v];
    if (k.t === 'num') return () => k.v;
    if (k.t === 'str') {
      let s = k.v;
      while (k.word && t[p] && t[p].word) s += ' ' + t[p++].v;
      return () => s;
    }
    if (k.v === '(') { const e = expr(); eat(')'); return e; }
    if (k.v === '-') { const e = value(); return r => math((a, b) => a - b)(0, e(r)); }
    if (k.v === 'if') {
      const c = expr(); eat('then'); const a = expr(); eat('else'); const b = expr();
      return r => c(r) ? a(r) : b(r);
    }
    throw new Error(`Unexpected "${k.v}" in: ${src}`);
  }
  const term = binary(value, { '*': math((a, b) => a * b), '/': math((a, b) => a / b) });
  const sum = binary(term, { '+': math((a, b) => a + b), '-': math((a, b) => a - b) });
  const comparison = binary(sum, {
    '>': cmp((a, b) => a > b), '<': cmp((a, b) => a < b), '>=': cmp((a, b) => a >= b), '<=': cmp((a, b) => a <= b),
    '=': cmp(eq), '==': cmp(eq), '!=': cmp(ne), '<>': cmp(ne),
    contains: (a, b) => String(a).toLowerCase().includes(String(b).toLowerCase())
  });
  const and = binary(comparison, { and: (a, b) => Boolean(a && b) });
  const expr = binary(and, { or: (a, b) => Boolean(a || b) });
  const result = expr();
  if (p < t.length) throw new Error(`I could not understand all of: ${src}`);
  return result;
}

/* ---------- messages ---------- */
const scroll = () => { thread.scrollTop = thread.scrollHeight; };
function say(who, ...kids) {
  $('welcome').hidden = true;
  const bub = el('div', { className: 'bub' }, ...kids);
  log.append(el('div', { className: `msg ${who}` }, bub));
  scroll();
  return bub;
}
const para = text => el('p', { textContent: text });
function tableView(t, highlight = -1, limit = 100) {
  const cell = (tag, v, i) => el(tag, { textContent: v, className: i === highlight ? 'hl' : '' });
  const node = el('div', {},
    el('div', { className: 'wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ...t.cols.map((c, i) => cell('th', c, i)))),
      el('tbody', {}, ...t.rows.slice(0, limit).map(r => el('tr', {}, ...r.map((v, i) => cell('td', v, i))))))));
  if (t.rows.length > limit) node.append(para(`Showing ${limit} of ${t.rows.length} rows. Exports include all of them.`));
  return node;
}
function suggestions() {
  if (!table) return el('div');
  const n = table.cols.find((c, i) => table.rows.some(r => num(r[i]) !== null));
  const list = [n && `sort by ${n} descending`, n && `chart ${n}`, n && `total ${n}`,
                'export excel', 'export pdf', 'help'].filter(Boolean);
  return buttons(list);
}
function buttons(list) {
  return el('div', { className: 'sug' }, ...list.map(s => el('button', { type: 'button', textContent: s, onclick: () => send(s) })));
}
const reply = (text, highlight) => say('ai', para(text), tableView(table, highlight), suggestions());

/* ---------- commands ---------- */
const HELP = [
  'show', 'sort by Sales descending', 'top 5 by Sales',
  'filter Sales > 1000 and Region = North', 'add column Total = Price * Qty',
  'add column Status = if Sales > 1000 then High else Low', 'rename column Qty to Quantity',
  'remove column Notes', 'total Sales  (also average, min, max, count)',
  'chart Sales by Region', 'convert to word / excel  (PNG, JPG or PDF)', 'undo', 'use <file or sheet name>', 'export csv / excel / pdf',
  'You can also paste a table straight into the box.'
];
const change = next => { history.push(table); if (history.length > 50) history.shift(); table = next; };
function sorted(i, desc) {
  return [...table.rows].sort((a, b) => {
    if (a[i] === '' || b[i] === '') return (a[i] === '') - (b[i] === '');   // blanks last
    const x = num(a[i]), y = num(b[i]);
    const d = x !== null && y !== null ? x - y : String(a[i]).localeCompare(String(b[i]), undefined, { numeric: true });
    return desc ? -d : d;
  });
}
function load(t, name) { table = t; title = name.replace(/\.[^.]+$/, ''); history = []; }

function command(input) {
  const s = input.trim().replace(/\.$/, '');
  let m;
  if (/^help$/i.test(s)) return say('ai', para('Commands (use your own column names):'), ...HELP.map(para));
  if ((m = s.match(/^use\s+(.+)$/i))) {
    const k = m[1].toLowerCase();
    for (const f of files) for (const sh of f.sheets) {
      if (sh.table && (f.name.toLowerCase() === k || sh.name.toLowerCase() === k)) {
        load(sh.table, f.name);
        return reply(`Now using ${f.name} (${sh.name}).`);
      }
    }
    throw new Error(`I could not find "${m[1]}" in your files.`);
  }
  if (!table) throw new Error('Attach a file or paste a table first.');
  if (/^show( (table|data))?$/i.test(s)) return reply(`${table.rows.length} rows, ${table.cols.length} columns.`);
  if (/^undo$/i.test(s)) {
    if (!history.length) throw new Error('Nothing to undo.');
    table = history.pop();
    return reply('Undone.');
  }
  if ((m = s.match(/^(?:sort|order)(?:\s+by)?\s+(.+?)(?:\s+(asc|ascending|desc|descending))?$/i))) {
    const i = findCol(m[1]), desc = /^desc/i.test(m[2] || '');
    change({ cols: table.cols, rows: sorted(i, desc) });
    return reply(`Sorted by ${table.cols[i]}, ${desc ? 'descending' : 'ascending'}.`, i);
  }
  if ((m = s.match(/^(top|bottom)\s+(\d+)\s+(?:by\s+)?(.+)$/i))) {
    const i = findCol(m[3]);
    change({ cols: table.cols, rows: sorted(i, m[1].toLowerCase() === 'top').filter(r => r[i] !== '').slice(0, +m[2]) });
    return reply(`${m[1]} ${m[2]} by ${table.cols[i]}. Type undo to get all rows back.`, i);
  }
  if ((m = s.match(/^(?:filter|keep|where)\s+(?:where\s+)?(.+)$/i))) {
    const f = compile(m[1]);
    change({ cols: table.cols, rows: table.rows.filter(r => f(r) === true) });
    return reply(`${table.rows.length} rows match.`);
  }
  if ((m = s.match(/^add\s+(?:a\s+)?column\s+([^=]+?)\s*=\s*(.+)$/i))) {
    const name = m[1].trim();
    if (table.cols.some(c => c.toLowerCase() === name.toLowerCase())) throw new Error(`"${name}" already exists.`);
    const f = compile(m[2]);
    change({ cols: [...table.cols, name], rows: table.rows.map(r => {
      const v = f(r);
      return [...r, typeof v === 'number' ? fmt(v) : String(v)];
    }) });
    return reply(`Added ${name}.`, table.cols.length - 1);
  }
  if ((m = s.match(/^rename(?:\s+column)?\s+(.+?)\s+to\s+(.+)$/i))) {
    const i = findCol(m[1]);
    change({ cols: table.cols.map((c, j) => j === i ? m[2].trim() : c), rows: table.rows });
    return reply('Renamed.', i);
  }
  if ((m = s.match(/^(?:remove|delete|drop)\s+column\s+(.+)$/i))) {
    const i = findCol(m[1]), cut = a => a.filter((_, j) => j !== i), name = table.cols[i];
    change({ cols: cut(table.cols), rows: table.rows.map(cut) });
    return reply(`Removed ${name}.`);
  }
  if ((m = s.match(/^(total|sum|average|mean|min|max|count)(?:\s+of)?\s+(.+)$/i))) {
    const i = findCol(m[2]), op = m[1].toLowerCase();
    const filled = table.rows.filter(r => r[i] !== '');
    const v = filled.map(r => num(r[i])).filter(x => x !== null);
    if (op === 'count') return say('ai', para(`${table.cols[i]}: ${filled.length} filled cells.`));
    if (!v.length) throw new Error(`${table.cols[i]} has no numbers.`);
    const total = v.reduce((a, b) => a + b, 0);
    const out = { total, sum: total, average: total / v.length, mean: total / v.length,
                  min: v.reduce((a, b) => Math.min(a, b)), max: v.reduce((a, b) => Math.max(a, b)) }[op];
    const skipped = filled.length - v.length;
    return say('ai', para(`${op} of ${table.cols[i]}: ${fmt(out)} (${v.length} values${skipped ? `, ${skipped} non-numbers skipped` : ''}).`));
  }
  if ((m = s.match(/^(?:chart|graph|plot)\s+(.+?)(?:\s+by\s+(.+))?$/i))) {
    const v = findCol(m[1]);
    const l = m[2] ? findCol(m[2]) : Math.max(0, table.cols.findIndex((c, i) => table.rows.some(r => r[i] && num(r[i]) === null)));
    const groups = new Map();
    for (const r of table.rows) {
      const n = num(r[v]);
      if (n !== null) groups.set(r[l], (groups.get(r[l]) || 0) + n);
    }
    if (!groups.size) throw new Error(`${table.cols[v]} has no numbers to chart.`);
    const data = [...groups].slice(0, 30);
    const max = data.reduce((a, [, n]) => Math.max(a, Math.abs(n)), 0) || 1;
    const bars = el('div', { className: 'bars' }, ...data.map(([label, n]) => {
      const bar = el('i');
      bar.style.width = `${Math.abs(n) / max * 55}%`;
      return el('div', {}, el('span', { textContent: label, title: label }), bar, fmt(n));
    }));
    return say('ai', para(`${table.cols[v]} by ${table.cols[l]}${groups.size > 30 ? ' (first 30)' : ''}`), bars);
  }
  if ((m = s.match(/^(?:export|download|save)(?:\s+(?:as|to))?\s+(csv|excel|xlsx|pdf)$/i))) {
    exportAs(m[1].toLowerCase());
    return say('ai', para('Download started.'));
  }
  throw new Error('I did not understand that. Type help to see the commands.');
}

/* ---------- exports ---------- */
function exportAs(kind) {
  const name = `${title || 'data'}-verve`;
  // Stop spreadsheet apps running text cells as formulas.
  const safe = v => /^[=+\-@\t\r]/.test(v) && num(v) === null ? `'${v}` : v;
  if (kind === 'csv') {
    const csv = [table.cols, ...table.rows].map(r => r.map(v => `"${safe(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv' }));
    el('a', { href: url, download: `${name}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (kind === 'pdf') {
    const lib = need('jspdf', 'jspdf.umd.min.js');
    const doc = new lib.jsPDF({ orientation: table.cols.length > 6 ? 'landscape' : 'portrait' });
    if (!doc.autoTable) throw new Error('The PDF table add-on did not load. Check your connection.');
    doc.text(title, 14, 14);
    doc.autoTable({ head: [table.cols], body: table.rows, startY: 20, styles: { fontSize: 8 },
                    headStyles: { fillColor: [21, 122, 58] } });
    doc.save(`${name}.pdf`);
  } else {
    const X = need('XLSX', 'xlsx.full.min.js');
    const wb = X.utils.book_new();
    // Real numbers in Excel, but keep IDs with leading zeros or 16+ digits as text.
    const cellValue = v => num(v) !== null && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v) ? Number(v) : v;
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([table.cols, ...table.rows.map(r => r.map(cellValue))]), 'Data');
    X.writeFile(wb, `${name}.xlsx`);
  }
}

/* ---------- PNG / JPG / PDF to Word and Excel ---------- */
async function convert(formats, list) {
  const lib = need('VerveConvert', 'convert.js');
  if (!list.length) throw new Error('Attach a PNG, JPG or PDF first, then type convert to word or convert to excel.');
  if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
  await lib.convert(list, formats);
}

/* ---------- attachments and sending ---------- */
function chip(file, onRemove) {
  const c = el('span', { className: 'chip' }, file.name);
  if (onRemove) {
    const x = el('button', { type: 'button', textContent: '×', onclick: onRemove });
    x.setAttribute('aria-label', `Remove ${file.name}`);
    c.append(x);
  }
  return c;
}
function renderTray() {
  tray.replaceChildren(...pending.map((f, i) => chip(f, () => { pending.splice(i, 1); renderTray(); })));
}
const add = list => { pending.push(...list); renderTray(); };
function renderFiles() {
  $('fl').replaceChildren(...files.map(f => el('div', {}, el('h3', { textContent: `${f.name} (${Math.ceil(f.size / 1024)} KB)` }),
    el('div', { className: 'sug' }, ...f.sheets.filter(s => s.table).map(s => el('button', {
      type: 'button', textContent: `Use ${s.name} (${s.table.rows.length} rows)`,
      onclick: () => { load(s.table, f.name); show('Chat'); reply(`Now using ${f.name} (${s.name}).`); }
    }))))));
}

async function send(typed) {
  if (busy) return;
  const fromBox = typeof typed !== 'string';
  const text = (fromBox ? q.value : typed).trim();
  const attached = fromBox ? pending : [];
  if (!text && !attached.length) return;
  busy = true;
  if (fromBox) { q.value = ''; q.style.height = ''; pending = []; renderTray(); }
  show('Chat');
  const lines = text.split('\n').filter(l => l.trim());
  const pasted = lines.length > 1 && /\t|,|\||;|\S\s{2,}\S/.test(lines[0]);
  say('me', ...attached.map(f => chip(f)), para(pasted ? `Pasted table (${lines.length} lines)` : text));
  const incoming = [...attached].filter(isSource);
  if (incoming.length) sources = incoming;
  const request = !pasted && window.VervePrompts?.conversionRequest(text);
  if (request) {                       // convert the files themselves; no table reading needed
    try {
      const skipped = [...attached].filter(f => !isSource(f));
      if (skipped.length) say('ai', para(`Not converted (only PNG, JPG and PDF): ${skipped.map(f => f.name).join(', ')}. Attach again without a convert command to analyse.`));
      await convert(request.formats, attached.length ? incoming : sources);
    } catch (e) {
      say('ai', para(e.message || String(e)));
    }
    busy = false;
    return;
  }
  const dots = say('ai', el('span', { className: 'dots' }, el('i'), el('i'), el('i')));
  note.textContent = attached.some(f => /\.(png|jpe?g)$/i.test(f.name)) ? 'Reading the image. The first time can take a while.' : HINT;
  await new Promise(r => setTimeout(r, 30));
  const done = [];
  for (const f of attached) {
    try {
      const sheets = await readFile(f);
      const first = sheets.find(s => s.table);
      if (!first) throw new Error('No data found.');
      files.push({ name: f.name, size: f.size, sheets });
      load(first.table, f.name);
      const others = sheets.filter(s => s.table && s !== first).map(s => s.name);
      done.push([`${f.name}: ${first.table.rows.length} rows, ${first.table.cols.length} columns.` +
                 (others.length ? ` Also here: ${others.join(', ')} (type use and the name).` : ''), first.table]);
    } catch (e) {
      const bub = say('ai', para(`${f.name}: ${e.message || e}`));
      if (isSource(f)) bub.append(buttons(['convert to word', 'convert to excel']));
    }
  }
  dots.parentElement.remove();
  note.textContent = HINT;
  renderFiles();
  done.forEach(([msg, t]) => say('ai', para(msg), tableView(t), suggestions()));
  if (incoming.length && done.length) say('ai', para('Need an editable copy of the original?'), buttons(['convert to word', 'convert to excel']));
  try {
    if (pasted) {
      const t = clean(textRows(text));
      if (!t) throw new Error('No data found.');
      load(t, 'pasted');
      reply(`${t.rows.length} rows, ${t.cols.length} columns.`);
    } else if (text && (!attached.length || done.length)) command(text);
  } catch (e) {
    say('ai', para(e.message || String(e)));
  }
  busy = false;
}

$('go').onclick = () => send();
q.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
q.addEventListener('input', () => { q.style.height = '28px'; q.style.height = `${Math.min(q.scrollHeight, 160)}px`; });
const closeMenu = () => { menu.hidden = true; clip.setAttribute('aria-expanded', 'false'); };
clip.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; clip.setAttribute('aria-expanded', !menu.hidden); };
document.addEventListener('click', closeMenu);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
menu.querySelectorAll('[data-a]').forEach(b => { b.onclick = () => { picker.accept = b.dataset.a; picker.click(); }; });
picker.onchange = () => { add(picker.files); picker.value = ''; };
box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drag'); });
box.addEventListener('dragleave', () => box.classList.remove('drag'));
box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('drag'); add(e.dataTransfer.files); });
})();
