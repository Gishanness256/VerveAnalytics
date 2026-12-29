/*  Verve Analytics - operations.js
    Arithmetic, statistics, sequential (row-by-row) calculations and multi-step commands.
    Load AFTER prompts.js. It wraps VervePrompts.createSession(), so anything not
    handled here is passed to prompts.js unchanged. Also exposes window.VerveOps. */
(function (g) {
'use strict';

/* ================= 1. PURE MATHS ================= */
const blank = v => v === null || v === undefined || v === '';
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const nums = a => a.filter(isNum);
const tidy = v => !Number.isFinite(v) ? '' : Math.abs(v) < 1e15 ? Math.round(v * 1e10) / 1e10 : v;

const add = (a, b) => a + b, subtract = (a, b) => a - b, multiply = (a, b) => a * b;
const divide = (a, b) => b === 0 ? NaN : a / b;
const modulo = (a, b) => b === 0 ? NaN : a % b;
const power = (a, b) => Math.pow(a, b);
const percentOf = (p, x) => p / 100 * x;
const roundTo = (x, step, mode = 'round') => step ? tidy(Math[mode](tidy(x / step)) * step) : NaN;

/* Column statistics: blanks and text are ignored, never counted as zero. */
const sum = a => nums(a).reduce(add, 0);
const product = a => nums(a).length ? nums(a).reduce(multiply, 1) : NaN;
const count = a => a.filter(v => !blank(v)).length;
const average = a => nums(a).length ? sum(a) / nums(a).length : NaN;
const min = a => nums(a).reduce((m, v) => v < m ? v : m, Infinity);
const max = a => nums(a).reduce((m, v) => v > m ? v : m, -Infinity);
const range = a => nums(a).length ? max(a) - min(a) : NaN;
function percentile(a, p) {
  const s = nums(a).sort(subtract); if (!s.length) return NaN;
  const i = (s.length - 1) * Math.min(Math.max(p, 0), 100) / 100, lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}
const median = a => percentile(a, 50);
function mode(a) {
  const f = new Map(); let best = '', top = 0;
  a.filter(v => !blank(v)).forEach(v => { const c = (f.get(v) || 0) + 1; f.set(v, c); if (c > top) { top = c; best = v; } });
  return best;
}
function variance(a) { const n = nums(a); if (n.length < 2) return NaN; const m = average(n); return sum(n.map(v => (v - m) ** 2)) / (n.length - 1); }
const stdev = a => Math.sqrt(variance(a));
const unique = a => new Set(a.filter(v => !blank(v)).map(v => String(v).toLowerCase())).size;

/* Sequences: one output per input, in the current row order. */
function running(a, fn) { const seen = []; return a.map(v => { if (!blank(v)) seen.push(v); return isNum(v) ? fn(seen) : ''; }); }
const lag = (a, k = 1) => a.map((_, i) => i - k >= 0 && i - k < a.length ? a[i - k] : '');
const difference = a => a.map((v, i) => i && isNum(v) && isNum(a[i - 1]) ? v - a[i - 1] : '');
const percentChange = a => a.map((v, i) => i && isNum(v) && isNum(a[i - 1]) && a[i - 1] !== 0 ? (v - a[i - 1]) / Math.abs(a[i - 1]) : '');
const movingAverage = (a, k) => a.map((_, i) => { const w = a.slice(i - k + 1, i + 1); return i >= k - 1 && w.every(isNum) ? average(w) : ''; });
const percentOfTotal = a => { const t = sum(a); return a.map(v => isNum(v) && t !== 0 ? v / t : ''); };
const series = (n, start = 1, step = 1) => Array.from({ length: n }, (_, i) => tidy(start + i * step));
const fillDown = a => { let last = ''; return a.map(v => blank(v) ? last : (last = v)); };

/* Safe calculator for "what is 15% of 200,000" (no eval). Returns null if not pure arithmetic. */
function calculate(text) {
  const s = String(text).toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/multiplied by|times|×/g, '*').replace(/(\d)\s*x\s*(?=\d)/g, '$1*')
    .replace(/divided by|÷/g, '/').replace(/plus/g, '+').replace(/minus/g, '-')
    .replace(/to the power of/g, '^').replace(/\bmod\b/g, 'm')
    .replace(/(\d+(?:\.\d+)?)\s*(?:%|percent)\s*of/g, '($1/100)*')
    .replace(/(\d+(?:\.\d+)?)\s*(?:%|percent)(?!\s*[\d(.])/g, '($1/100)')
    .replace(/%/g, 'm').replace(/\s+/g, '');
  if (!/^[\d.+\-*/^m()]+$/.test(s) || !/\d.*[+\-*/^m]/.test(s)) return null;
  const t = s.match(/\d+(?:\.\d+)?|\.\d+|\S/g); let p = 0, bad = false;
  const expr = () => { let v = term(); while (t[p] === '+' || t[p] === '-') v = t[p++] === '+' ? v + term() : v - term(); return v; };
  const term = () => { let v = unary(); while (['*', '/', 'm'].includes(t[p])) { const o = t[p++], w = unary(); v = o === '*' ? v * w : o === '/' ? divide(v, w) : modulo(v, w); } return v; };
  const unary = () => t[p] === '-' ? (p++, -unary()) : t[p] === '+' ? (p++, unary()) : pow();
  const pow = () => { const v = atom(); return t[p] === '^' ? (p++, power(v, unary())) : v; };
  const atom = () => { if (t[p] === '(') { p++; const v = expr(); if (t[p++] !== ')') bad = true; return v; } const v = parseFloat(t[p++]); if (Number.isNaN(v)) bad = true; return v; };
  const v = expr();
  return bad || p < t.length ? null : v;
}

/* ================= 2. TABLE HELPERS ================= */
const lev = (a, b) => { const d = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };
const unq = s => String(s).trim().replace(/^["'“‘\[]+|["'”’\]]+$/g, '').trim();
function find(T, name) {                       /* column index, or -1 */
  const n = unq(name).replace(/^the\s+/i, '').replace(/^column\s+|\s+column$/gi, '').toLowerCase();
  if (!n) return -1;
  let j = T.cols.findIndex(c => c.toLowerCase() === n);
  if (j < 0 && n.length >= 3) { const m = T.cols.map((c, i) => [c.toLowerCase(), i]).filter(x => x[0].includes(n)); if (m.length === 1) j = m[0][1]; }
  if (j < 0 && n.length >= 5) { const m = T.cols.map((c, i) => [lev(c.toLowerCase(), n), i]).filter(x => x[0] <= 1); if (m.length === 1) j = m[0][1]; }
  return j;
}
function need(T, name) { const j = find(T, name); if (j < 0) throw new Error(`I can't find a column called "${unq(name)}". Your columns are: ${T.cols.join(', ')}.`); return j; }
const values = (T, j) => T.rows.map(r => r[j]);
function numeric(T, name) { const j = need(T, name); if (!nums(values(T, j)).length) throw new Error(`The column "${T.cols[j]}" has no numbers in it.`); return j; }
/* Apply a sequence function separately inside each group (keeps row order). */
function grouped(T, j, gj, fn) {
  if (gj < 0) return fn(values(T, j));
  const groups = new Map(), out = [];
  T.rows.forEach((r, i) => { const k = String(r[gj]).toLowerCase(); (groups.get(k) || groups.set(k, []).get(k)).push(i); });
  groups.forEach(ids => fn(ids.map(i => T.rows[i][j])).forEach((v, k) => out[ids[k]] = v));
  return out;
}
const snapshot = T => ({ cols: T.cols.slice(), rows: T.rows.map(r => r.slice()) });
const view = (T, title) => ({ title: title || T.name, cols: T.cols, rows: T.rows });
function write(T, name, vals, message) {       /* add or replace a column, with undo */
  T.undo.push(snapshot(T)); if (T.undo.length > 20) T.undo.shift();
  let j = T.cols.findIndex(c => c.toLowerCase() === name.toLowerCase());
  if (j < 0) { j = T.cols.length; T.cols.push(name); }
  const skipped = vals.filter(v => v === '' || (typeof v === 'number' && !Number.isFinite(v))).length;
  T.rows.forEach((r, i) => r[j] = typeof vals[i] === 'number' ? tidy(vals[i]) : vals[i]);
  return { handled: true, ok: true, changed: true, hl: j, table: view(T),
    message: message + (skipped ? ` ${skipped} row${skipped > 1 ? 's are' : ' is'} blank where there was nothing to calculate.` : '') };
}
const say = (message, table) => ({ handled: true, ok: true, message, table });
const show = v => typeof v === 'number' ? (Number.isFinite(v) ? Number(v.toFixed(6)).toLocaleString('en-US', { maximumFractionDigits: 6 }) : 'not available') : String(v);

/* ================= 3. COMMANDS ================= */
const N = '(-?\\d[\\d,]*(?:\\.\\d+)?)';
const num = s => parseFloat(String(s).replace(/,/g, ''));
const STATS = { median, mode, range, variance, 'standard deviation': stdev, 'std dev': stdev, stdev, product, 'unique count': unique, 'distinct count': unique };
const list = (T, s) => { const parts = s.split(/\s*(?:,|\+|&|\band\b)\s*/i).filter(Boolean), ids = parts.map(p => find(T, p)); return ids.length > 1 && ids.every(j => j >= 0) ? ids : null; };

function operate(T, text) {
  let t = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, ''), m;
  t = t.replace(/^(?:(?:please|pls|kindly|can you|could you|would you)\s+)+/i, '');

  /* calculator (works without a file) */
  const expression = t.replace(/^(?:calculate|compute|work out|what is|what's|=)\s*/i, '');
  const answer = calculate(expression);
  if (answer !== null) { if (!Number.isFinite(answer)) throw new Error('That calculation has no result (check for division by zero).'); return say(`${expression} = ${show(tidy(answer))}`); }
  if (!T) return null;

  /* optional "... as NewColumn" and "... by/per Group" endings */
  let as = null, body = t;
  if ((m = body.match(/^(.*?)\s+(?:as|into)\s+(?:a\s+)?(?:new\s+)?(?:column\s+)?(?:called\s+|named\s+)?([^=]+)$/i)) && !/\bif\b|=/.test(body)) { body = m[1]; as = unq(m[2]); }
  const lead = '^(?:(?:add|create|calculate|compute|show|get|find|give me|what is|what\'s)\\s+)?(?:(?:a|an|the)\\s+)?(?:column\\s+(?:for|of|with)\\s+)?';
  const re = s => new RegExp(lead + s + '$', 'i');
  const split = s => { const x = s.match(/^(.*?)\s+(?:by|per|for each|within each)\s+(.+)$/i); if (find(T, s) < 0 && x && find(T, x[2]) >= 0) return [x[1], find(T, x[2])]; return [s, -1]; };
  const seq = (col, label, fn) => { const [c, gj] = split(col), j = numeric(T, c), name = as || `${label} ${T.cols[j]}`; return write(T, name, grouped(T, j, gj, fn), `Added "${name}"${gj >= 0 ? `, restarting for each ${T.cols[gj]}` : ''}, following the current row order.`); };

  /* --- sequential calculations --- */
  if ((m = body.match(re('(?:running|cumulative) (total|sum|average|count|max|maximum|min|minimum) (?:of |for )?(.+)')))) {
    const k = m[1].toLowerCase(), fn = /total|sum/.test(k) ? sum : k === 'average' ? average : k === 'count' ? count : k.startsWith('max') ? max : min;
    return seq(m[2], `Running ${k}`, a => running(a, fn));
  }
  if ((m = body.match(re('(\\d+)[- ]?(?:row|point|period|day|week|month)?[- ]?(?:moving|rolling) average (?:of |for )?(.+)')))) {
    const k = +m[1]; if (k < 2) throw new Error('A moving average needs at least 2 rows.');
    return seq(m[2], `${k}-row average`, a => movingAverage(a, k));
  }
  if ((m = body.match(re('(?:percent|percentage|%) (?:change|growth) (?:of |in |for )?(.+)')))) return seq(m[1], 'Change % in', percentChange);
  if ((m = body.match(re('(?:difference|change) (?:of |in |for )(.+?)(?: from (?:the )?previous(?: row)?)?')))) return seq(m[1], 'Change in', difference);
  if ((m = body.match(re('(?:percent|percentage|%|share) of (?:the )?total (?:of |for )?(.+)')))) return seq(m[1], 'Share of total', percentOfTotal);
  if ((m = body.match(re('(previous|next) (?:value of |row of )?(.+)')))) { const k = m[1].toLowerCase() === 'previous' ? 1 : -1; const [c, gj] = split(m[2]), j = need(T, c), name = as || `${k > 0 ? 'Previous' : 'Next'} ${T.cols[j]}`; return write(T, name, grouped(T, j, gj, a => lag(a, k)), `Added "${name}".`); }
  if ((m = body.match(new RegExp(`^(?:number (?:the |all )?rows|add (?:row |serial )numbers?|add (?:a )?sequence)(?: (?:starting )?(?:from|at) ${N})?(?: (?:step(?:ping)?|in steps of|by) ${N})?$`, 'i'))))
    return write(T, as || 'No.', series(T.rows.length, m[1] ? num(m[1]) : 1, m[2] ? num(m[2]) : 1), 'Numbered the rows.');
  if ((m = body.match(/^fill (?:down )?(?:the )?(?:blanks? (?:in|of) )?(.+?)(?: down)?$/i))) { const j = need(T, m[1]); return write(T, T.cols[j], fillDown(values(T, j)), `Filled blank cells in ${T.cols[j]} with the value above.`); }

  /* --- arithmetic on columns --- */
  const change = (colName, fn, words) => { const j = numeric(T, colName), name = as || T.cols[j]; return write(T, name, values(T, j).map(v => isNum(v) ? fn(v) : as ? '' : v), `${words} ${T.cols[j]}${as ? `, saved as "${as}"` : ''}. Say "undo" to reverse it.`); };
  const pair = (a, b, fn, label) => { const x = numeric(T, a), y = numeric(T, b), name = as || `${T.cols[x]} ${label} ${T.cols[y]}`; return write(T, name, T.rows.map(r => isNum(r[x]) && isNum(r[y]) ? fn(r[x], r[y]) : ''), `Added "${name}".`); };

  if ((m = body.match(new RegExp(`^(increase|decrease|reduce|raise) (.+?) by ${N}\\s*(%|percent)?$`, 'i')))) {
    const down = /decrease|reduce/i.test(m[1]), k = num(m[3]), pct = !!m[4];
    return change(m[2], v => v + (down ? -1 : 1) * (pct ? percentOf(k, v) : k), `${down ? 'Decreased' : 'Increased'} by ${m[3]}${pct ? '%' : ''}:`);
  }
  if ((m = body.match(new RegExp(`^add ${N} to (.+)$`, 'i')))) return change(m[2], v => v + num(m[1]), `Added ${m[1]} to`);
  if ((m = body.match(new RegExp(`^subtract ${N} from (.+)$`, 'i')))) return change(m[2], v => v - num(m[1]), `Subtracted ${m[1]} from`);
  if ((m = body.match(new RegExp(`^(multiply|divide) (.+?) by ${N}$`, 'i')))) {
    const k = num(m[3]), times = m[1].toLowerCase() === 'multiply';
    if (!times && k === 0) throw new Error('I cannot divide by zero.');
    return change(m[2], v => times ? v * k : v / k, `${times ? 'Multiplied' : 'Divided'} by ${m[3]}:`);
  }
  if ((m = body.match(/^(multiply|divide) (.+?) (?:by|and) (.+)$/i))) return m[1].toLowerCase() === 'multiply' ? pair(m[2], m[3], multiply, 'x') : pair(m[2], m[3], divide, 'per');
  if ((m = body.match(/^subtract (.+?) from (.+)$/i))) return pair(m[2], m[1], subtract, 'minus');
  if ((m = body.match(/^round( up| down)? (.+?)(?: (up|down))?(?: to (?:(\d+) (?:decimals?|decimal places|dp)|(?:the )?nearest ([\d,.]+)))?$/i))) {
    const dir = (m[1] || m[3] || '').trim().toLowerCase(), how = dir === 'up' ? 'ceil' : dir === 'down' ? 'floor' : 'round';
    const step = m[5] ? num(m[5]) : m[4] ? 10 ** -m[4] : 1;
    if (find(T, m[2]) >= 0) return change(m[2], v => roundTo(v, step, how), 'Rounded');
  }

  /* --- totals and averages across several columns, per row --- */
  if ((m = body.match(re('(?:row )?(total|sum|average|mean|minimum|min|maximum|max)(?: across| of)? (.+?)(?: (?:per|for each|in each) row)?')))) {
    const ids = find(T, m[2]) < 0 && list(T, m[2]);
    if (ids) {
      const k = m[1].toLowerCase(), fn = /total|sum/.test(k) ? sum : /average|mean/.test(k) ? average : k.startsWith('min') ? min : max;
      const name = as || `Row ${/total|sum/.test(k) ? 'total' : fn === average ? 'average' : k.slice(0, 3)}`;
      return write(T, name, T.rows.map(r => { const a = ids.map(j => r[j]); return nums(a).length ? fn(a) : ''; }), `Added "${name}" from ${ids.map(j => T.cols[j]).join(', ')}.`);
    }
  }

  /* --- statistics --- */
  if ((m = body.match(re(`(${Object.keys(STATS).join('|')}) (?:of |for |in )?(.+)`)))) {
    const k = m[1].toLowerCase(), [c, gj] = split(m[2]), j = /mode|count/.test(k) ? need(T, c) : numeric(T, c);
    if (gj < 0) return say(`${m[1]} of ${T.cols[j]}: ${show(STATS[k](values(T, j)))}`);
    const groups = new Map(); T.rows.forEach(r => (groups.get(String(r[gj])) || groups.set(String(r[gj]), []).get(String(r[gj]))).push(r[j]));
    const label = `${m[1]} of ${T.cols[j]}`, rows = [...groups].map(([key, a]) => { const v = STATS[k](a); return [key, typeof v === 'number' ? tidy(v) : v]; });
    return say(`${label} for each ${T.cols[gj]}.`, { title: label, cols: [T.cols[gj], label], rows });
  }
  if ((m = body.match(re('(\\d{1,3})(?:st|nd|rd|th)? percentile (?:of |for )?(.+)')))) { const j = numeric(T, m[2]); return say(`${m[1]}th percentile of ${T.cols[j]}: ${show(percentile(values(T, j), +m[1]))}`); }
  if ((m = body.match(re('(?:summary|statistics|stats|totals|describe)(?: (?:of|for) (.+))?')))) {
    const ids = m[1] ? [numeric(T, m[1])] : T.cols.map((_, j) => j).filter(j => nums(values(T, j)).length >= count(values(T, j)) / 2 && nums(values(T, j)).length);
    if (!ids.length) throw new Error('I could not find any number columns to summarise.');
    const rows = ids.map(j => { const a = values(T, j); return [T.cols[j], nums(a).length, ...[sum, average, median, min, max, stdev].map(f => tidy(f(a)))]; });
    return say('Summary of your number columns (your table is unchanged).', { title: 'Summary', cols: ['Column', 'Numbers', 'Total', 'Average', 'Median', 'Lowest', 'Highest', 'Std dev'], rows });
  }
  return null;
}

/* ================= 4. MULTI-STEP COMMANDS ================= */
const VERBS = 'sort|rank|arrange|add|create|insert|calculate|compute|filter|keep|remove|delete|drop|exclude|rename|restructure|clean|tidy|round|multiply|divide|subtract|increase|decrease|reduce|raise|fill|download|export|undo|reset';
const AFTER_THEN = VERBS + '|order|make|generate|number|show|top|bottom|first|last|group|running|cumulative|use|switch|total|sum|average|median|summary|percent|percentage|difference';
/* "remove duplicates, sort by Sales then add running total of Sales" -> three steps */
function steps(text, T) {
  const quoted = [];
  const masked = String(text).replace(/"[^"]*"|“[^”]*”/g, q => `\u0001${quoted.push(q) - 1}\u0001`);
  const naming = /\b(?:columns?|headings?|headers?) (?:called|named)\b|\bwith columns\b|\binto \d+ columns\b/i.test(masked);
  const soft = naming ? '' : `|\\s*,\\s*(?:and\\s+)?(?=(?:${VERBS})\\b)|\\s+and\\s+(?=(?:${VERBS})\\b)`;
  const re = new RegExp(`\\s*(?:\\n+|;)\\s*|\\s*,?\\s*\\b(?:and then|then|after that|afterwards|finally)\\s+(?=(?:${AFTER_THEN})\\b)${soft}`, 'i');
  return masked.split(re).map(s => s.replace(/\u0001(\d+)\u0001/g, (_, i) => quoted[i]).trim().replace(/^(?:first|firstly)[,\s]+(?!\d)/i, '')).filter(Boolean);
}

const HELP = [
  '• Calculator: "what is 15% of 200,000"',
  '• Arithmetic: "increase Salary by 10%", "add 500 to Fees", "multiply Price by Qty", "subtract Cost from Revenue", "round Total to nearest 100"',
  '• Across columns: "total of Maths, English and Science", "average of Test 1 and Test 2 per row"',
  '• Sequences: "running total of Sales by Region", "difference in Sales", "percentage change in Sales", "3 row moving average of Sales", "percentage of total Sales", "number the rows from 101", "fill down Region"',
  '• Statistics: "median of Score", "standard deviation of Score by Class", "90th percentile of Score", "summary"',
  '• Several steps: "remove duplicates, sort by Date then add running total of Amount"'
].join('\n');

function extend(session) {
  const base = session.run;
  function one(input) {
    try { const r = operate(session.active, input); if (r) return r; }
    catch (e) { return { handled: true, ok: false, message: e.message }; }
    const r = base(input);
    if (r.handled && r.message && /^(help|commands|what can you do|how do i use)/i.test(input.trim())) r.message += '\n' + HELP;
    return r;
  }
  session.run = input => {
    const list = steps(input, session.active);
    if (list.length < 2) return one(list[0] || input);
    /* all steps succeed, or nothing changes; one "undo" reverses the whole chain */
    const active = session.active;
    const before = session.tables.map(T => ({ T, ...snapshot(T), base: T.base, undo: T.undo.slice() }));
    const messages = []; let last, action = {};
    for (let i = 0; i < list.length; i++) {
      last = one(list[i]);
      if (!last.handled || !last.ok) {
        before.forEach(b => Object.assign(b.T, { cols: b.cols, rows: b.rows, base: b.base, undo: b.undo }));
        session.active = active;
        return { handled: true, ok: false, message: `Step ${i + 1} ("${list[i]}") did not work: ${last.message || 'I did not understand it.'}\nNo changes were made.` };
      }
      messages.push(`${i + 1}. ${last.message}`);
      if (last.action) action = { action: last.action, format: last.format };
    }
    let changed = false;
    before.forEach(b => {
      if (JSON.stringify([b.cols, b.rows]) === JSON.stringify([b.T.cols, b.T.rows])) return;
      changed = true; b.T.undo = [...b.undo, { cols: b.cols, rows: b.rows }].slice(-20);
    });
    const table = action.action ? view(session.active) : last.table || (session.active && view(session.active));
    return { handled: true, ok: true, changed, hl: last.hl, message: messages.join('\n'), table, ...action };
  };
  return session;
}

g.VerveOps = { add, subtract, multiply, divide, modulo, power, percentOf, roundTo, sum, product, count, average, min, max, range, median, percentile, mode, variance, stdev, unique, running, lag, difference, percentChange, movingAverage, percentOfTotal, series, fillDown, calculate, steps, operate, extend, help: HELP };
const P = g.VervePrompts;
if (P) { const create = P.createSession; P.createSession = () => extend(create()); }
else if (g.console) g.console.warn('operations.js must be loaded after prompts.js');
})(typeof window !== 'undefined' ? window : globalThis);
