/*  Verve Analytics - convert.js
    Converts PNG, JPG and PDF files into editable .docx and .xlsx files, in the browser.
    Uses SheetJS (xlsx), pdf.js (PDF) and Tesseract.js (images and scanned pages).
    Load it last. Adds a menu button; ui.js calls VerveConvert.convert() for typed commands.
    Also exposes window.VerveConvert. */
(function (g) {
'use strict';
const PDF_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const OCR_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
const MAX_PAGES = 50;

/* Optional: set window.VERVE_OCR = { workerPath, corePath, langPath } to self-host the OCR engine. */
const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

/* ---------- 1. LAYOUT: positioned words -> paragraphs and tables ---------- */
/* words: [{x0,y0,x1,y1,text}] with y increasing downwards */
function toLines(words) {
  const lines = [];
  words.slice().sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1)).forEach(w => {
    const mid = (w.y0 + w.y1) / 2, l = lines[lines.length - 1];
    if (l && mid >= l.y0 && mid <= l.y1) l.words.push(w);
    else lines.push({ words: [w], y0: w.y0, y1: w.y1 });
  });
  lines.forEach(l => {
    l.words.sort((a, b) => a.x0 - b.x0);
    l.y0 = median(l.words.map(w => w.y0)); l.y1 = median(l.words.map(w => w.y1)); l.h = l.y1 - l.y0;
    l.segs = [];
    l.words.forEach(w => {                        /* a wide gap starts a new cell */
      const s = l.segs[l.segs.length - 1];
      if (s && w.x0 - s.x1 < l.h * 1.1) { s.text += (w.x0 - s.x1 > l.h * 0.12 ? ' ' : '') + w.text; s.x1 = Math.max(s.x1, w.x1); }
      else l.segs.push({ x0: w.x0, x1: w.x1, text: w.text });
    });
  });
  return lines;
}
/* Column bands: stretches of the page width used by the cells of a block of lines. */
function bands(lines) {
  const segs = lines.filter(l => l.segs.length > 1).flatMap(l => l.segs);
  const allow = Math.floor(lines.length * 0.12);  /* tolerate a few cells that span columns */
  const edges = segs.flatMap(s => [[s.x0, 1], [s.x1, -1]]).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out = []; let depth = 0, start = null;
  edges.forEach(([x, d]) => {
    depth += d;
    if (start === null && depth > allow) start = x;
    else if (start !== null && depth <= allow) { out.push({ x0: start, x1: x }); start = null; }
  });
  return out;
}
function toRow(line, cols) {
  const row = cols.map(() => '');
  line.segs.forEach(s => {
    let best = 0, score = -Infinity;
    cols.forEach((c, i) => { const o = Math.min(s.x1, c.x1) - Math.max(s.x0, c.x0); if (o > score) { score = o; best = i; } });
    row[best] += (row[best] ? ' ' : '') + s.text;
  });
  return row;
}
function layout(words) {
  const lines = toLines(words); if (!lines.length) return [];
  const h = median(lines.map(l => l.h)), left = Math.min(...words.map(w => w.x0)), right = Math.max(...words.map(w => w.x1));
  const close = (a, b) => b.y0 - a.y1 < h * 2.2, blocks = [];
  let i = 0, prev = null;
  while (i < lines.length) {
    if (lines[i].segs.length > 1) {
      let j = i + 1;
      while (j < lines.length && close(lines[j - 1], lines[j]) &&
        (lines[j].segs.length > 1 || (j + 1 < lines.length && lines[j + 1].segs.length > 1 && close(lines[j], lines[j + 1])))) j++;
      const part = lines.slice(i, j), cols = bands(part);
      if (part.length > 1 && cols.length > 1) {
        blocks.push({ type: 'table', rows: part.map(l => toRow(l, cols)), widths: cols.map(c => c.x1 - c.x0) });
        i = j; prev = null; continue;
      }
    }
    const l = lines[i++], x0 = l.segs[0].x0, x1 = l.segs[l.segs.length - 1].x1, text = l.segs.map(s => s.text).join('\t');
    const heading = l.h > h * 1.3 && text.length < 100;
    const centred = Math.abs((x0 + x1) / 2 - (left + right) / 2) < h * 1.5 && x0 - left > h * 3;
    const last = blocks[blocks.length - 1];
    /* join wrapped lines so the text reflows properly when edited */
    if (prev && last && last.type === 'p' && !heading && !last.heading && !centred && !last.centred &&
      l.y0 - prev.y1 < h * 0.9 && prev.x1 > left + (right - left) * 0.82 && !/^([•\-*▪]|\d+[.)]|[a-z][.)])\s/i.test(text)) last.text += ' ' + text;
    else blocks.push({ type: 'p', text, heading, centred });
    prev = { y1: l.y1, x1 };
  }
  return blocks;
}

/* ---------- 2. READING: images and PDFs -> words ---------- */
const script = src => new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = src; s.onload = ok;
  s.onerror = () => no(new Error('The OCR engine could not be downloaded. Check your internet connection.'));
  document.head.appendChild(s);
});
async function startOcr(progress) {
  if (!g.Tesseract || !g.Tesseract.createWorker) await script(OCR_CDN);
  progress('Starting text recognition (the first time needs internet)…');
  const opts = Object.assign({}, g.VERVE_OCR);
  const w = await g.Tesseract.createWorker('eng', 1, opts);
  await w.setParameters({ preserve_interword_spaces: '1' });
  return w;
}
/* Whiten long straight lines (table borders), which otherwise confuse OCR. */
function removeRules(canvas) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  const img = ctx.getImageData(0, 0, W, H), d = img.data, dark = new Uint8Array(W * H), kill = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) dark[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.6 + d[i * 4 + 2] * 0.1 < 170 ? 1 : 0;
  const scan = (outer, inner, at, min) => {
    for (let a = 0; a < outer; a++) for (let b = 0, run = 0; b <= inner; b++) {
      if (b < inner && dark[at(a, b)]) { run++; continue; }
      if (run >= min) for (let k = b - run; k < b; k++) kill[at(a, k)] = 1;
      run = 0;
    }
  };
  scan(H, W, (y, x) => y * W + x, Math.max(90, W * 0.06));
  scan(W, H, (x, y) => y * W + x, 90);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (kill[i] || (dark[i] === 0 && d[i * 4] < 235 && (kill[i - 1] || kill[i + 1] || kill[i - W] || kill[i + W])))
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
function blankCanvas(w, h) {
  const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  return c;
}
async function ocr(worker, canvas) {
  removeRules(canvas);
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  const found = data.words && data.words.length ? data.words
    : (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)));
  return found.filter(w => w.confidence > 25 && !/^[|_\[\]{}—~=]+$/.test(w.text.trim()) && w.text.trim())
    .map(w => ({ ...w.bbox, text: w.text.replace(/^[|\[\]]+|[|\[\]]+$/g, '') })).filter(w => w.text);
}
async function imagePage(file, getOcr) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });  /* respects phone rotation */
  const longest = Math.max(bmp.width, bmp.height), k = longest < 2000 ? Math.min(3, 2000 / longest) : longest > 3500 ? 3500 / longest : 1;
  const c = blankCanvas(bmp.width * k, bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return ocr(await getOcr(), c);
}
function pdfWords(items, viewport) {
  const out = [];
  items.forEach(it => {
    if (!it.str.trim()) return;
    const [a, b, , , e, f] = it.transform, size = Math.hypot(a, b);
    const [x, y] = viewport.convertToViewportPoint(e, f), perChar = it.width / it.str.length;
    let m; const re = /\S+(?:\s\S+)*/g;           /* runs of 2+ spaces separate cells */
    while ((m = re.exec(it.str))) out.push({ x0: x + m.index * perChar, x1: x + (m.index + m[0].length) * perChar, y0: y - size * 0.8, y1: y + size * 0.2, text: m[0] });
  });
  return out;
}
async function pdfPages(file, getOcr, progress) {
  const lib = g.pdfjsLib; if (!lib) throw new Error('The PDF reader did not load. Check that pdf.min.js is beside the page.');
  if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
  const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  if (pdf.numPages > MAX_PAGES) throw new Error(`This PDF has ${pdf.numPages} pages. Please split it into parts of ${MAX_PAGES} pages or fewer.`);
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    progress(`Reading page ${n} of ${pdf.numPages}…`);
    const page = await pdf.getPage(n), view = page.getViewport({ scale: 1 });
    let words = pdfWords((await page.getTextContent()).items, view);
    if (words.map(w => w.text).join('').length < 20) {   /* scanned page: render it and OCR it */
      const vp = page.getViewport({ scale: Math.min(4, 2500 / Math.max(view.width, view.height)) });
      const c = blankCanvas(vp.width, vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const scanned = await ocr(await getOcr(), c);
      if (scanned.length) words = scanned;
    }
    pages.push(words);
  }
  return pages;
}
/* Returns [ blocks of page 1, blocks of page 2, ... ] */
async function read(file, progress = () => {}) {
  let worker = null;
  const getOcr = async () => worker || (worker = await startOcr(progress));
  try {
    const ext = file.name.split('.').pop().toLowerCase();
    let pages;
    if (ext === 'pdf' || file.type === 'application/pdf') pages = await pdfPages(file, getOcr, progress);
    else if (/^(png|jpe?g)$/.test(ext) || /^image\/(png|jpeg)$/.test(file.type)) { progress('Reading the image…'); pages = [await imagePage(file, getOcr)]; }
    else throw new Error('I can convert PNG, JPG and PDF files.');
    const out = pages.map(layout);
    if (!out.some(p => p.length)) throw new Error('I could not find any readable text. Try a sharper, straight, well-lit picture.');
    return out;
  } finally { if (worker) await worker.terminate(); }
}

/* ---------- 3. WRITING .docx (a zip of XML files, no extra library) ---------- */
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let offset = 0;
  const rec = (size, fields) => { const b = new Uint8Array(size), v = new DataView(b.buffer); fields.forEach(([at, val, len]) => len === 4 ? v.setUint32(at, val, true) : v.setUint16(at, val, true)); return b; };
  Object.entries(files).forEach(([name, text]) => {
    const n = enc.encode(name), d = enc.encode(text), crc = crc32(d);
    const local = rec(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [12, 33, 2], [14, crc, 4], [18, d.length, 4], [22, d.length, 4], [26, n.length, 2]]);
    dir.push(rec(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [14, 33, 2], [16, crc, 4], [20, d.length, 4], [24, d.length, 4], [28, n.length, 2], [42, offset, 4]]), n);
    parts.push(local, n, d); offset += 30 + n.length + d.length;
  });
  const size = dir.reduce((s, b) => s + b.length, 0), count = dir.length / 2;
  const end = rec(22, [[0, 0x06054b50, 4], [8, count, 2], [10, count, 2], [12, size, 4], [16, offset, 4]]);
  return [...parts, ...dir, end];
}
const esc = s => String(s).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const run = (text, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${text.split('\t').map(t => `<w:t xml:space="preserve">${esc(t)}</w:t>`).join('<w:tab/>')}</w:r>`;
const para = (text, { centred, heading } = {}) => `<w:p>${centred ? '<w:pPr><w:jc w:val="center"/></w:pPr>' : ''}${run(text, heading ? '<w:b/><w:sz w:val="28"/>' : '')}</w:p>`;
function wordTable(b) {
  const total = b.widths.reduce((s, w) => s + w, 0), widths = b.widths.map(w => Math.max(500, Math.round(9026 * w / total)));
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` +
    b.rows.map(r => `<w:tr>${r.map((c, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${run(c)}</w:p></w:tc>`).join('')}</w:tr>`).join('') +
    '</w:tbl><w:p/>';
}
function docxParts(pages) {
  const body = pages.map(p => p.map(b => b.type === 'table' ? wordTable(b) : para(b.text, b)).join('')).join('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return {
    '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    '_rels/.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'word/styles.xml': `${head}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>`,
    'word/document.xml': `${head}<w:document xmlns:w="${W}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`
  };
}
const toDocx = pages => new Blob(zip(docxParts(pages)), { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

/* ---------- 4. WRITING .xlsx (one sheet per page) ---------- */
/* Real numbers become number cells; IDs, phone numbers, codes and dates stay as text. */
function cell(s) {
  const m = s.match(/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%)?$/);
  if (!m || /^-?0\d/.test(s) || s.replace(/\D/g, '').length > (/,/.test(s) ? 15 : 9)) return s;
  const n = parseFloat(s.replace(/,/g, '')), dp = m[1] ? '.' + '0'.repeat(m[1].length - 1) : '';
  return m[2] ? { t: 'n', v: n / 100, z: '0' + dp + '%' } : { t: 'n', v: n, z: (/,/.test(s) ? '#,##0' : '0') + dp };
}
function toXlsx(pages) {
  const X = g.XLSX; if (!X) throw new Error('The Excel writer did not load. Check that xlsx.full.min.js is beside the page.');
  const wb = X.utils.book_new();
  pages.forEach((blocks, n) => {
    const aoa = [], widths = [];
    blocks.forEach(b => {
      if (b.type === 'p') { aoa.push([b.text]); return; }
      if (aoa.length) aoa.push([]);
      b.rows.forEach(r => { r.forEach((c, i) => widths[i] = Math.min(50, Math.max(widths[i] || 8, c.length + 2))); aoa.push(r.map(cell)); });
      aoa.push([]);
    });
    const ws = X.utils.aoa_to_sheet(aoa);
    ws['!cols'] = Array.from(widths, w => ({ wch: w || 8 }));
    X.utils.book_append_sheet(wb, ws, 'Page ' + (n + 1));
  });
  return new Blob([X.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/* ---------- 5. USER INTERFACE ---------- */
function save(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function el(tag, cls, text, parent) {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (parent) parent.appendChild(e); return e;
}
function setup() {
  const menu = document.getElementById('menu'), log = document.getElementById('log');
  if (!menu || !log) return;
  const input = el('input', '', '', document.body);
  input.type = 'file'; input.multiple = true; input.hidden = true; input.id = 'convertFile';
  input.accept = '.png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf';
  const btn = el('button', 'btn', 'Convert to Word / Excel', menu); btn.type = 'button';
  btn.addEventListener('click', e => {
    e.stopPropagation(); menu.hidden = true;
    const clip = document.getElementById('clip'); if (clip) clip.setAttribute('aria-expanded', 'false');
    input.click();
  });
  input.addEventListener('change', () => { convert([...input.files]); input.value = ''; });
}

/* Shows progress and download buttons in the chat. formats: ['docx'], ['xlsx'] or both. */
let queue = Promise.resolve();                      /* one file at a time, to save memory */
function convert(files, formats = ['docx', 'xlsx']) {
  const log = document.getElementById('log'), thread = document.getElementById('thread');
  [...files].forEach(file => {
    const welcome = document.getElementById('welcome'); if (welcome) welcome.hidden = true;
    const bub = el('div', 'bub', '', el('div', 'msg ai', '', log));
    el('p', '', `Converting ${file.name}`, bub);
    const status = el('p', '', 'Waiting…', bub); status.setAttribute('role', 'status');
    const bottom = () => { if (thread) thread.scrollTop = thread.scrollHeight; };
    bottom();
    queue = queue.then(async () => {
      try {
        const pages = await read(file, t => { status.textContent = t; });
        const base = file.name.replace(/\.[^.]+$/, '');
        const tables = pages.flat().filter(b => b.type === 'table').length;
        status.textContent = `Ready: ${pages.length} page${pages.length > 1 ? 's' : ''}, ${tables} table${tables === 1 ? '' : 's'} found. Check names and figures against the original.`;
        const row = el('div', 'sug', '', bub);
        [['Download Word (.docx)', 'docx', toDocx], ['Download Excel (.xlsx)', 'xlsx', toXlsx]]
          .filter(([, kind]) => formats.includes(kind)).forEach(([label, kind, make]) => {
            const b = el('button', '', label, row); b.type = 'button';
            b.addEventListener('click', () => { try { save(make(pages), `${base}.${kind}`); } catch (e) { status.textContent = e.message; } });
          });
      } catch (e) { status.textContent = e && e.message ? e.message : 'That file could not be converted.'; }
      bottom();
    });
  });
  return queue;
}

g.VerveConvert = { read, layout, toDocx, toXlsx, convert };
if (typeof document !== 'undefined') setup();
})(typeof window !== 'undefined' ? window : globalThis);
