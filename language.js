/*  Verve Analytics - language.js
    Understands everyday questions and phrasings ("who has the highest maths?",
    "how many students are in S1", "sort marks from highest to lowest") and either
    answers them or rewrites them into a command the engine already knows.
    Load AFTER prompts.js, operations.js, parsers.js and export.js.
    Works by column names and cell values only; it is not an AI model. */
(function (g) {
'use strict';
const P = g.VervePrompts;
if (!P) { if (g.console) g.console.warn('language.js must be loaded after prompts.js'); return; }

const blank = v => v === null || v === undefined || v === '';
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const round = v => Math.round(v * 100) / 100;
const fmt = v => isNum(v) ? round(v).toLocaleString('en-US') : String(v);
const norm = s => String(s).toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}\p{N}'%.<>=!-]+/gu, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const has = (text, phrase) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(phrase)}(?=$|[^\\p{L}\\p{N}])`, 'u').test(text);
const lev = (a, b) => { const d = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };

const NOUNS = 'students?|pupils?|learners?|girls|boys|people|persons?|rows?|records?|entries|items?|products?|employees?|staff|teachers?|members?|customers?';
const ALIASES = [['math', 'maths', 'mathematics', 'mtc'], ['english', 'eng'], ['biology', 'bio'], ['chemistry', 'chem'], ['physics', 'phy'], ['geography', 'geog', 'geo'], ['history', 'hist'], ['gender', 'sex'], ['class', 'stream', 'form']];

/* ---------- reading the table ---------- */
function info(T) {
  const vals = j => T.rows.map(r => r[j]).filter(v => !blank(v));
  const numeric = T.cols.map((_, j) => j).filter(j => { const v = vals(j); return v.length && v.filter(isNum).length >= v.length * 0.6; });
  let label = T.cols.findIndex((c, j) => !numeric.includes(j) && /name|student|pupil|learner|item|product/i.test(c));
  if (label < 0) label = T.cols.findIndex((_, j) => !numeric.includes(j));
  if (label < 0) label = 0;
  /* number columns that are not scores: never added together without being asked */
  const scores = numeric.filter(j => !/\b(id|no|number|index|age|year|term|fee|fees|paid|balance|amount|price|cost|phone|contact|rank|position|total|average|mean)\b/i.test(T.cols[j]));
  return { numeric, label, scores };
}

/* Column names mentioned in a sentence, in the order they appear. */
function mentioned(q, T) {
  const found = [];
  let rest = ` ${q} `;
  const cols = T.cols.map((c, j) => ({ j, n: norm(c) })).filter(c => c.n).sort((a, b) => b.n.length - a.n.length);
  const take = (j, word) => {
    const at = rest.search(new RegExp(`(?<![\\p{L}\\p{N}])${esc(word)}(?![\\p{L}\\p{N}])`, 'u'));
    if (at < 0) return false;
    found.push({ j, at });
    rest = rest.slice(0, at) + '_'.repeat(word.length) + rest.slice(at + word.length);
    return true;
  };
  const forms = n => {
    const out = [n, n + 's', n.replace(/s$/, '')];
    ALIASES.filter(a => a.includes(n)).forEach(a => out.push(...a));
    return [...new Set(out)].filter(w => w.length > 1);
  };
  cols.forEach(c => take(c.j, c.n));
  cols.filter(c => !found.some(f => f.j === c.j)).forEach(c => forms(c.n).some(w => take(c.j, w)));
  /* "fees" for "Fees Paid": a word that belongs to exactly one column, or a small typo */
  rest.split(/[\s_]+/).filter(w => w.length >= 4 && !new RegExp(`^(?:${NOUNS}|marks?|scores?|total|average|with|than|from|show|list|what|which|each|number|class|highest|lowest)$`).test(w)).forEach(w => {
    let m = cols.filter(c => c.n.split(' ').includes(w));
    if (!m.length && w.length >= 5) m = cols.filter(c => lev(c.n, w) <= 1);
    if (m.length === 1 && !found.some(f => f.j === m[0].j)) take(m[0].j, w);
  });
  return found.sort((a, b) => a.at - b.at).map(f => f.j);
}

/* Cell values mentioned in a sentence: "in S1", "girls", "Aisha's". -> Map(column -> Set of values) */
function valuesIn(q, T, I) {
  const hits = new Map();
  const add = (j, v) => (hits.get(j) || hits.set(j, new Set()).get(j)).add(v);
  const text = q.replace(/'s\b/g, '');
  T.cols.forEach((c, j) => {
    if (I.numeric.includes(j)) return;
    const distinct = [...new Set(T.rows.map(r => r[j]).filter(v => !blank(v)).map(String))];
    const isSex = /^(gender|sex)$/i.test(c);
    distinct.forEach(v => {
      const n = norm(v);
      if (n.length > 1 && has(text, n)) add(j, v);
      else if (j === I.label && n.split(' ').some(w => w.length >= 3 && has(text, w))) add(j, v);
      else if (isSex && ((/^f(emale)?$/.test(n) && /\b(females?|girls?)\b/.test(text)) || (/^m(ale)?$/.test(n) && /\b(males?|boys?)\b/.test(text)))) add(j, v);
    });
  });
  return hits;
}
const applyValues = (rows, hits) => rows.filter(r => [...hits].every(([j, set]) => set.has(String(r[j]))));

/* "above 60", "less than 50", "between 40 and 60" -> {text: op, test} */
const NUMBER = '(-?\\d[\\d,]*(?:\\.\\d+)?)';
const CONDITIONS = [
  [`between ${NUMBER} and ${NUMBER}`, 'between'],
  [`(?:at least|not less than|>=|minimum of) ?${NUMBER}`, '>='], [`${NUMBER} (?:and above|or more|or higher)`, '>='],
  [`(?:at most|not more than|<=) ?${NUMBER}`, '<='], [`${NUMBER} (?:and below|or less|or lower)`, '<='],
  [`(?:above|over|more than|greater than|higher than|exceeding|>) ?${NUMBER}`, '>'],
  [`(?:below|under|less than|lower than|fewer than|<) ?${NUMBER}`, '<'],
  [`(?:equal to|equals|exactly|scored|got|of exactly|=) ?${NUMBER}`, '=']
];
function condition(q, T, I) {
  for (const [re, op] of CONDITIONS) {
    const m = q.match(new RegExp(re)); if (!m) continue;
    const a = +m[1].replace(/,/g, ''), b = m[2] && +m[2].replace(/,/g, '');
    const test = v => isNum(v) && (op === 'between' ? v >= Math.min(a, b) && v <= Math.max(a, b) : op === '>=' ? v >= a : op === '<=' ? v <= a : op === '>' ? v > a : op === '<' ? v < a : v === a);
    return { test, words: op === 'between' ? `between ${a} and ${b}` : `${{ '>': 'above', '<': 'below', '>=': 'at least', '<=': 'at most', '=': 'equal to' }[op]} ${a}` };
  }
  const f = q.match(/\b(fail(?:ed|ing|s)?|pass(?:ed|ing|es)?)\b/);
  if (f) {
    const fail = f[1].startsWith('fail');
    return { test: v => isNum(v) && (fail ? v < 50 : v >= 50), words: fail ? 'below 50 (failed)' : '50 or more (passed)', note: ' I used 50 as the pass mark; say "below 40 in ..." to use another.' };
  }
  return null;
}

/* ---------- answers ---------- */
const answer = (message, table, extra = {}) => ({ handled: true, ok: true, message, table, ...extra });
const ask = (message, suggest) => ({ handled: true, ok: false, message, suggest });
const sub = (T, title, rows, cols) => ({ title, cols: cols ? cols.map(j => T.cols[j]) : T.cols, rows: cols ? rows.map(r => cols.map(j => r[j])) : rows });
const STAT = [
  [/\b(average|avg|mean)\b/, 'Average', v => v.reduce((a, b) => a + b, 0) / v.length],
  [/\b(total|sum)\b/, 'Total', v => v.reduce((a, b) => a + b, 0)],
  [/\b(highest|maximum|max|largest|biggest|best|most)\b/, 'Highest', v => Math.max(...v)],
  [/\b(lowest|minimum|min|smallest|least|worst)\b/, 'Lowest', v => Math.min(...v)],
  [/\bmedian\b/, 'Median', v => { const s = v.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }]
];
const GROUP = /\b(?:per|by|for each|in each|for every|each|grouped by)\b/;
const safeName = n => n.replace(/[=:]/g, ' ').trim();

function columnChoices(T, I, make) { return (I.scores.length ? I.scores : I.numeric).slice(0, 5).map(j => make(T.cols[j])); }

/* Returns {command} to rewrite, a finished result, or null to leave the text alone. */
function understand(text, T) {
  const q = norm(text);
  if (!q) return null;
  const I = info(T), C = T.cols;
  const cols = mentioned(q, T), numCols = cols.filter(j => I.numeric.includes(j));
  const rowsWord = new RegExp(`\\b(?:${NOUNS})\\b`).test(q);
  const groupAt = q.search(GROUP);
  const groupCol = groupAt >= 0 ? mentioned(q.slice(groupAt), T).find(j => !I.numeric.includes(j)) : undefined;
  const onlyNumCol = () => numCols[0] ?? (I.numeric.length === 1 ? I.numeric[0] : undefined);

  if (/^(?:how many|what|which|list|show)(?: are)?(?: the| my)? (?:columns|headings|headers|fields)\b/.test(q)) return answer(`There are ${C.length} columns: ${C.join(', ')}.`);
  if (/^(?:(?:give me |show me |show |can i (?:get|see) )?(?:a |an |the )?)?(?:summary|summari[sz]e|overview|statistics|stats|describe|analy[sz]e|analysis)(?: (?:of )?(?:the |this |my )?(?:data|table|file|sheet|everything|results|it))?$/.test(q) || /^what(?:'s| is) in (?:the |this |my )?(?:file|data|table|sheet)$/.test(q)) return { command: 'summary' };

  /* charts */
  if (/\b(chart|graph|plot|visuali[sz]e)\b/.test(q)) {
    const v = onlyNumCol();
    if (v === undefined) return ask('Which number column should I chart?', columnChoices(T, I, c => `chart ${c}`));
    const byCol = (groupCol ?? cols.find(j => !I.numeric.includes(j))) ?? I.label;
    return answer(`${C[v]} by ${C[byCol]}`, undefined, { chart: { value: v, label: byCol } });
  }

  /* commands that already say exactly what to do are left to the engine */
  if (/^(add|create|insert) (a |an |new )*column .*(=| as )/.test(q) || /^(undo|reset|download|export|save|use|rename|restructure|fill|round|multiply|divide|subtract|increase|decrease|reduce|raise|number)\b/.test(q) || /^add \d/.test(q)) return null;

  /* delete a column */
  let m = q.match(/^(?:remove|delete|drop|hide|get rid of) (?:the )?(?:column )?(.+?)(?: column)?$/);
  if (m && !/\b(rows?|duplicates?|where|with|students?|pupils?)\b/.test(m[1]) && cols.length === 1) return { command: `delete column ${C[cols[0]]}` };

  /* filtering that changes the table */
  m = String(text).trim().match(/^(?:filter|keep|where)\s+(?!rows\b|where\b|only\b)(.+(?:[<>=]|\bis\b|\babove\b|\bbelow\b|\bover\b|\bunder\b|\bthan\b|\bat least\b|\bat most\b|\bcontains\b).*)$/i);
  if (m) return { command: `keep rows where ${m[1]}` };

  /* sorting */
  if (/^(sort|arrange|order|rank)\b/.test(q) || /\b(alphabetical(?:ly)?|from (?:highest|lowest|largest|smallest) to)\b/.test(q)) {
    if (/\bthen\b/.test(q) || /^add\b/.test(q)) return null;
    const alpha = /alphabet|a to z|a-z/.test(q);
    let j = cols.find(c => c !== I.label) ?? cols[0];
    if (j === undefined && (alpha || /\bnames?\b/.test(q))) j = I.label;
    if (j === undefined && /\b(marks?|scores?|performance|results?)\b/.test(q)) j = I.numeric.find(c => /total|average|mark|score/i.test(C[c])) ?? (I.numeric.length === 1 ? I.numeric[0] : undefined);
    if (j === undefined) return ask('Sort by which column?', C.slice(0, 5).map(c => `sort by ${c}`));
    const down = /\b(desc|descending|decreasing|z to a|high(?:est)? to low(?:est)?|largest to|biggest to|(?:highest|largest|best) first)\b/.test(q);
    const up = /\b(asc|ascending|increasing|low(?:est)? to high(?:est)?|smallest to|(?:lowest|smallest|worst) first)\b/.test(q) || alpha;
    const rank = /^rank\b/.test(q);
    return { command: `sort by ${C[j]} ${down || (rank && !up) ? 'descending' : 'ascending'}` };
  }

  /* add totals, averages, positions and grades */
  const makes = /^(add|create|insert|calculate|compute|work out|find|get|give me|make)\b/.test(q);
  const perRow = /\b(?:for|per|of) each (?:student|pupil|learner|row|person)\b|\beach (?:student|pupil|learner)'s\b|\bcolumn\b/.test(q) || /^add (?:a |the )?(?:total|average)\b/.test(q);
  if (makes && perRow && /\b(total|sum|average|mean)\b/.test(q) && !/[=]/.test(q)) {
    const use = numCols.length > 1 ? numCols : I.scores;
    const avg = /\b(average|mean)\b/.test(q);
    if (use.length < 2) return ask('Which columns should I combine? For example: "add total of Maths and English for each student".');
    return { command: `add column ${avg ? 'Average' : 'Total'} = ${avg ? 'AVERAGE' : 'SUM'}(${use.map(j => C[j]).join(', ')})` };
  }
  if (/\b(grade|grades|grading)\b/.test(q) && (/^grade\b/.test(q) || makes)) {
    const j = numCols[0] ?? C.findIndex(c => /^(average|mean)$/i.test(c));
    if (j === undefined || j < 0) return ask('Grade by which column? (80+ A, 70+ B, 60+ C, 50+ D, below 50 F)', columnChoices(T, I, c => `grade students by ${c}`));
    const n = C[j];
    return { command: `add column Grade = if ${n} >= 80 then A else if ${n} >= 70 then B else if ${n} >= 60 then C else if ${n} >= 50 then D else F`, note: 'Scale used: 80+ A, 70+ B, 60+ C, 50+ D, below 50 F.' };
  }
  if (/\b(positions?|rank(?:ing)?s?)\b/.test(q) && makes) {
    const j = onlyNumCol() ?? C.findIndex(c => /^(total|average)$/i.test(c));
    if (j === undefined || j < 0) return ask('Rank by which column?', columnChoices(T, I, c => `add rank column by ${c}`));
    return { command: `add rank column by ${C[j]}` };
  }

  const cond = condition(q, T, I), hits = valuesIn(q, T, I);

  /* counting */
  if (/^(?:how many|number of|count|what is the number of|total number of)\b/.test(q)) {
    let rows = applyValues(T.rows, hits), words = [...hits.values()].map(s => [...s].join(' or '));
    if (cond) {
      const j = onlyNumCol();
      if (j === undefined) return ask(`Which column should be ${cond.words}?`, columnChoices(T, I, c => `${text.replace(/[?.]+$/, '')} in ${c}`));
      rows = rows.filter(r => cond.test(r[j])); words.push(`${C[j]} ${cond.words}`);
    }
    if (groupCol !== undefined) {
      const groups = new Map(); rows.forEach(r => groups.set(r[groupCol], (groups.get(r[groupCol]) || 0) + 1));
      return answer(`Count for each ${C[groupCol]}:`, { title: `Count by ${C[groupCol]}`, cols: [C[groupCol], 'Count'], rows: [...groups] });
    }
    if (cond || hits.size) return answer(`${rows.length} of ${T.rows.length} rows match (${words.join(', ')}).${cond?.note || ''}`, rows.length ? sub(T, 'Matches', rows) : undefined);
    if (rowsWord) return answer(`There are ${T.rows.length} rows in ${T.name}.`);
    return null;
  }

  /* one person's details */
  const named = hits.get(I.label);
  if (named && !cond) {
    const rows = applyValues(T.rows, new Map([[I.label, named]]));
    const wanted = cols.filter(j => j !== I.label);
    if (wanted.length === 1 && rows.length === 1) return answer(`${rows[0][I.label]}: ${C[wanted[0]]} is ${blank(rows[0][wanted[0]]) ? 'blank' : fmt(rows[0][wanted[0]])}.`);
    return answer(`${rows.length} matching row${rows.length === 1 ? '' : 's'}.`, sub(T, 'Matches', rows, wanted.length ? [I.label, ...wanted] : null));
  }

  /* who / which has the highest ...; top 3 ... */
  const best = /\b(highest|best|top|most|maximum|largest|biggest|first position)\b/.test(q), worst = /\b(lowest|worst|bottom|least|minimum|smallest|poorest|last position)\b/.test(q);
  const nAsked = q.match(/\b(?:top|best|bottom|worst|lowest|highest|first|last) (\d+)\b/) || q.match(/\b(\d+) (?:best|worst|top|bottom|highest|lowest)\b/);
  const aboutRows = /\b(who|whose)\b/.test(q) || (rowsWord && (best || worst)) || /^which\b/.test(q) || !!nAsked;
  if ((best || worst) && aboutRows && !cond && !/^(keep|filter)\b/.test(q)) {
    if (/^(top|bottom) \d+ by\b/.test(q)) return null;           /* engine command: keeps those rows */
    let j = onlyNumCol() ?? (numCols.length ? numCols[0] : undefined);
    if (j === undefined) { const t = I.numeric.find(c => /^(total|average|mean)\b/i.test(C[c])); j = t; }
    if (j === undefined) {
      const verb = worst ? 'lowest' : 'highest';
      return ask(`Highest or lowest in which column? Pick one, or say "add total for each student" first.`, columnChoices(T, I, c => nAsked ? `${worst ? 'bottom' : 'top'} ${nAsked[1]} students in ${c}` : `who has the ${verb} ${c}`));
    }
    let pool = applyValues(T.rows, hits).filter(r => isNum(r[j])).sort((a, b) => worst ? a[j] - b[j] : b[j] - a[j]);
    if (!pool.length) return ask(`I found no numbers in ${C[j]} for that.`);
    if (nAsked) { const n = +nAsked[1]; return answer(`${worst ? 'Bottom' : 'Top'} ${Math.min(n, pool.length)} by ${C[j]} (your table is unchanged):`, sub(T, `${worst ? 'Bottom' : 'Top'} ${n}`, pool.slice(0, n))); }
    const tied = pool.filter(r => r[j] === pool[0][j]);
    return answer(`${tied.map(r => r[I.label]).join(', ')} ${tied.length > 1 ? 'share' : 'has'} the ${worst ? 'lowest' : 'highest'} ${C[j]}: ${fmt(pool[0][j])}.`, sub(T, 'Result', tied));
  }

  /* list the rows that match a condition or value */
  const listing = /^(?:show|list|find|get|display|give me|which|who|whose|select|what are|name)\b/.test(q) || /^(?:all )?(?:the )?(?:students|pupils|learners|girls|boys)\b/.test(q);
  if (listing && (cond || hits.size) && !/\b(rows|records) (?:where|with)\b/.test(q)) {
    let rows = applyValues(T.rows, hits), words = [...hits].map(([j, s]) => `${C[j]} ${[...s].join(' or ')}`), j;
    if (cond) {
      j = onlyNumCol();
      if (j === undefined) return ask(`Which column should be ${cond.words}?`, columnChoices(T, I, c => `${text.replace(/[?.]+$/, '')} in ${c}`));
      rows = rows.filter(r => cond.test(r[j])); words.push(`${C[j]} ${cond.words}`);
    }
    return answer(`${rows.length} of ${T.rows.length} rows: ${words.join(', ')}. Your table is unchanged.${cond?.note || ''}`, rows.length ? sub(T, 'Matches', rows) : undefined);
  }

  /* one number: average, total, highest ... (optionally per group or for some rows) */
  const stat = STAT.find(s => s[0].test(q));
  if (stat && numCols.length && !/[=]/.test(q) && !/^(add|create|insert|sort|keep|filter|remove|delete|group)\b/.test(q)) {
    if (groupCol !== undefined) return { command: `${stat[1] === 'Highest' ? 'max' : stat[1] === 'Lowest' ? 'min' : stat[1].toLowerCase()} ${C[numCols[0]]} by ${C[groupCol]}` };
    if (GROUP.test(q) && /\b(?:by|per)\b/.test(q)) return null;
    if (/\b(running|cumulative|moving|percent|percentage|standard|percentile)\b/.test(q)) return null;
    const rows = applyValues(T.rows, hits), who = hits.size ? ` for ${[...hits.values()].map(s => [...s].join(' or ')).join(', ')}` : '';
    const parts = numCols.map(j => { const v = rows.map(r => r[j]).filter(isNum); return v.length ? `${stat[1]} ${C[j]}${who}: ${fmt(stat[2](v))} (${v.length} values)` : `${C[j]} has no numbers${who}`; });
    return answer(parts.join('\n'));
  }

  /* just some columns */
  if (/^(?:show|list|display|view|give me|get)\b/.test(q) && cols.length && !cond && !hits.size) {
    return answer('Here are those columns (your table is unchanged).', sub(T, safeName(cols.map(j => C[j]).join(' and ')), T.rows, cols));
  }
  return null;
}

const HELP = [
  '• Or just ask: "who has the highest maths", "top 3 students in english", "how many students are in S1", "average maths of girls"',
  '• "show students with maths above 60", "who failed english", "what is Aisha\'s maths score", "add total for each student", "grade students by average", "chart maths"'
].join('\n');

/* ---------- plug into the session ---------- */
function extend(session) {
  const run = session.run;
  const examples = T => {
    if (!T) return ['help'];
    const I = info(T), n = C => T.cols[C];
    const s = I.scores[0] ?? I.numeric[0];
    return [s !== undefined && `who has the highest ${n(s)}`, s !== undefined && `sort by ${n(s)} descending`, 'how many rows', 'summary', 'help'].filter(Boolean);
  };
  session.run = input => {
    const raw = String(input).trim();
    const q = norm(raw);
    if (g.VerveParsers?.looksLikeData(raw)) return run(raw);
    if (/^(hi|hello|hey|good (morning|afternoon|evening))( there| verve)?$/.test(q)) return answer(session.active ? `Hello. Ask me about ${session.active.name}.` : 'Hello. Attach a file or paste a table, then ask me about it.', undefined, { suggest: examples(session.active) });
    if (/^(thanks|thank you|ok|okay|great|nice|cool)( (so|very) much)?$/.test(q)) return answer('You are welcome.');

    const polite = raw.replace(/^(?:(?:please|pls|kindly|hey|hi|can you|could you|would you|will you|i want to|i want you to|i need to|i need you to|i would like to|i'd like to|help me)[\s,]+)+/i, '').replace(/[\s,]+please[.?!]*$/i, '').replace(/[?!.]+$/, '');
    const parts = g.VerveOps ? g.VerveOps.steps(polite, session.active) : [polite];
    let command = polite, note = '';
    if (session.active) {
      try {
        if (parts.length < 2) {
          const r = understand(polite, session.active);
          if (r && r.command) { command = r.command; note = r.note || ''; }
          else if (r) return r;
        } else {
          command = parts.map(p => { const r = understand(p, session.active); return (r && r.command) || p; }).join('\n');
        }
      } catch (e) { return ask(e.message); }
    }
    const r = run(command);
    if (r.handled && r.ok && /^(help|commands|what can you do|how do i use)/i.test(command)) r.message += '\n' + HELP;
    if (r.handled) { if (note && r.ok) r.message += ' ' + note; if (!r.ok) r.suggest = examples(session.active); return r; }
    return ask(session.active
      ? `I didn't understand that. Your columns are: ${session.active.cols.join(', ')}. Try one of these:`
      : 'Attach an Excel, CSV, Word, PDF or image file (or paste a table) first. I can also do sums such as "15% of 200,000".', examples(session.active));
  };
  return session;
}

g.VerveLanguage = { understand, mentioned };
const create = P.createSession;
P.createSession = () => extend(create());
})(typeof window !== 'undefined' ? window : globalThis);
