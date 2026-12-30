/*  Verve Analytics - export.js
    Downloads the current table as Excel, CSV, TSV, JSON, text, Markdown, Word or PDF.
    Load AFTER prompts.js, operations.js and parsers.js. PDF also needs jsPDF and jsPDF-AutoTable.
    Exposes window.VerveExport. */
(function (g) {
'use strict';

const P = g.VervePrompts;
if (!P) { if (g.console) g.console.warn('export.js must be loaded after prompts.js'); return; }

const str = c => String(c ?? '');
const escapeHtml = c => str(c).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
/* Stops a spreadsheet from running text such as =HYPERLINK(...) as a formula. */
const safe = c => typeof c === 'string' && /^[=+\-@\t\r]/.test(c) && isNaN(Number(c)) ? "'" + c : str(c);

const delimited = (v, d) => [v.cols, ...v.rows].map(r => r.map(c => {
  const s = safe(c);
  return s.includes(d) || /["\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}).join(d)).join('\r\n');

/* Repeated column names get a number, so that no value is lost. */
function toJSON(v) {
  const seen = {};
  const keys = v.cols.map(c => { seen[c] = (seen[c] || 0) + 1; return seen[c] > 1 ? `${c} (${seen[c]})` : c; });
  return JSON.stringify(v.rows.map(r => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? '']))), null, 2);
}

function toText(v) {
  const all = [v.cols, ...v.rows].map(r => r.map(c => str(c).replace(/\s+/g, ' ')));
  const widths = v.cols.map((_, i) => all.reduce((w, r) => Math.max(w, (r[i] || '').length), 0));
  return all.map(r => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\r\n');
}

function toMarkdown(v) {
  const line = r => '| ' + r.map(c => str(c).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ') + ' |';
  return [line(v.cols), line(v.cols.map(() => '---')), ...v.rows.map(line)].join('\n');
}

function toWord(v) {
  const row = (r, tag) => '<tr>' + r.map(c => `<${tag}>${escapeHtml(c)}</${tag}>`).join('') + '</tr>';
  return `<html><head><meta charset="utf-8"><style>body{font-family:Calibri,Arial}table{border-collapse:collapse}
th,td{border:1px solid #999;padding:4px 8px}th{background:#157a3a;color:#fff}</style></head><body>
<h2>${escapeHtml(v.title)}</h2><table><thead>${row(v.cols, 'th')}</thead><tbody>${v.rows.map(r => row(r, 'td')).join('')}</tbody></table></body></html>`;
}

function toPDF(v) {
  const doc = new g.jspdf.jsPDF({ orientation: v.cols.length > 6 ? 'landscape' : 'portrait' });
  doc.text(str(v.title || 'Verve Analytics'), 14, 15);
  doc.autoTable({ head: [v.cols.map(str)], body: v.rows.map(r => r.map(str)), startY: 20,
    styles: { fontSize: 9 }, headStyles: { fillColor: [21, 122, 58] }, horizontalPageBreak: v.cols.length > 10 });
  return doc.output('blob');
}

const FORMATS = {
  csv:  { type: 'text/csv', make: v => '\ufeff' + delimited(v, ',') },
  tsv:  { type: 'text/tab-separated-values', make: v => '\ufeff' + delimited(v, '\t') },
  json: { type: 'application/json', make: toJSON },
  txt:  { type: 'text/plain', make: toText },
  md:   { type: 'text/markdown', make: toMarkdown },
  doc:  { type: 'application/msword', make: v => '\ufeff' + toWord(v) },
  pdf:  { type: 'application/pdf', make: toPDF }
};

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  return name;
}

const excel = P.exportTable;
function exportTable(view, kind) {
  const f = FORMATS[kind];
  if (!f) return excel(view, kind);   /* Excel stays with prompts.js */
  const base = str(view.title || 'verve-data').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_');
  return save(new Blob([f.make(view)], { type: f.type }), `${base}_organised.${kind}`);
}

/* "download pdf", "export as Word", "save as json" ... */
const ASK = /\b(?:download|export|save)\b[^,;\n]*?\b(excel|xlsx|csv|tsv|json|text|txt|markdown|md|word|docx?|pdf)\b/i;
const NAMES = { excel: 'xlsx', text: 'txt', markdown: 'md', word: 'doc', docx: 'doc' };
function formatFrom(input) {
  const m = String(input).match(ASK);
  return m && (NAMES[m[1].toLowerCase()] || m[1].toLowerCase());
}

const create = P.createSession;
P.createSession = () => {
  const session = create(), run = session.run;
  session.run = input => {
    const r = run(input);
    if (r.action !== 'download') return r;
    r.format = formatFrom(input) || r.format;
    if (r.format === 'pdf' && !g.jspdf?.jsPDF?.API?.autoTable)
      return { handled: true, ok: false, message: 'The PDF tool did not load. Check your internet connection and reload the page.' };
    return r;
  };
  return session;
};
P.exportTable = exportTable;
g.VerveExport = { exportTable, formatFrom, toJSON, toText, toMarkdown, toWord, delimited };
})(typeof window !== 'undefined' ? window : globalThis);
