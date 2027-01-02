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
const session = window.VervePrompts.createSession();   // runs every command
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
function buttons(list) {
  return el('div', { className: 'sug' }, ...list.map(s => el('button', { type: 'button', textContent: s, onclick: () => send(s) })));
}
function suggestions() {
  const t = session.active;
  if (!t) return el('div');
  const n = t.cols.find((c, i) => t.rows.some(r => typeof r[i] === 'number'));
  return buttons([n && `who has the highest ${n}`, n && `sort by ${n} descending`, n && `chart ${n}`, 'summary',
                  'export excel', 'export pdf', 'help'].filter(Boolean));
}

/* ---------- commands ---------- */
function load(cols, rows, name) {
  // Dates become YYYY-MM-DD so that they sort correctly.
  const clean = window.VerveParsers.normaliseDates(rows);
  return session.loadTable(name, cols, clean);
}
function chartView({ value, label }) {
  const t = session.active, groups = new Map();
  for (const r of t.rows) {
    const n = num(r[value]);
    if (n !== null) groups.set(r[label], (groups.get(r[label]) || 0) + n);
  }
  const data = [...groups].slice(0, 30);
  const max = data.reduce((a, [, n]) => Math.max(a, Math.abs(n)), 0) || 1;
  const bars = el('div', { className: 'bars' }, ...data.map(([name, n]) => {
    const bar = el('i');
    bar.style.width = `${Math.abs(n) / max * 55}%`;
    return el('div', {}, el('span', { textContent: name, title: name }), bar, fmt(n));
  }));
  return groups.size > 30 ? el('div', {}, bars, para('Showing the first 30.')) : bars;
}
const lines = text => String(text).split('\n').map(para);

function command(input) {
  const r = session.run(input.trim());
  if (r.action === 'convert') return void convert(r.formats, sources).catch(e => say('ai', para(e.message || String(e))));
  if (r.action === 'download') {
    const name = window.VervePrompts.exportTable(r.table, r.format);
    return say('ai', para(`Download started: ${name}`));
  }
  const parts = lines(r.message || (r.ok ? 'Done.' : 'I did not understand that.'));
  if (r.chart) parts.push(chartView(r.chart));
  if (r.table && r.ok) parts.push(tableView(r.table, r.hl ?? -1));
  if (r.suggest) parts.push(buttons(r.suggest));
  else if (r.ok && r.table) parts.push(suggestions());
  return say('ai', ...parts);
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
      onclick: () => {
        session.active = s.loaded; show('Chat');
        say('ai', para(`Now using ${f.name} (${s.name}).`), tableView(s.loaded), suggestions());
      }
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
  const pasted = lines.length > 1 && (window.VerveParsers.looksLikeData(text) || /\t|\||\S\s{2,}\S/.test(lines[0]));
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
      const usable = sheets.filter(s => s.table);
      usable.forEach(s => { s.loaded = load(s.table.cols, s.table.rows, usable.length > 1 ? `${f.name} - ${s.name}` : f.name); });
      session.active = first.loaded;
      const others = sheets.filter(s => s.table && s !== first).map(s => s.name);
      done.push([`${f.name}: ${first.table.rows.length} rows, ${first.table.cols.length} columns.` +
                 (others.length ? ` Also here: ${others.join(', ')} (type use and the name).` : ''), first.loaded]);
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
      const loaded = load(t.cols, t.rows, 'Pasted data');
      say('ai', para(`${t.rows.length} rows, ${t.cols.length} columns.`), tableView(loaded), suggestions());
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
