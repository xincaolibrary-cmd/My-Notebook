// Spreadsheet-style formulas in note tables, e.g. =SUM(B2:B5), =A2*B2, =ROUND(C3/4, 2).
// Columns are letters (A, B, C…) and rows are numbers (1 = the first row), like Excel.

export function colName(i) {
  let s = '';
  i += 1;
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
  return s;
}
function colIndex(s) {
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

class FErr { constructor(code) { this.code = code; } }
const E = code => new FErr(code);

export function parseNumber(text) {
  if (text == null) return null;
  let t = String(text).trim().replace(/[,\s ]/g, '');
  if (!t) return null;
  t = t.replace(/^([-+]?)[$€£¥]/, '$1');
  const pct = t.endsWith('%');
  if (pct) t = t.slice(0, -1);
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const v = parseFloat(t);
  return pct ? v / 100 : v;
}

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const rest = src.slice(i);
    let m;
    if ((m = rest.match(/^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/))) { out.push({ k: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue; }
    if ((m = rest.match(/^\$?([A-Za-z]{1,3})\$?(\d{1,5})(?::\$?([A-Za-z]{1,3})\$?(\d{1,5}))?(?![A-Za-z0-9_(])/))) {
      if (m[3]) out.push({ k: 'range', a: [colIndex(m[1].toUpperCase()), +m[2] - 1], b: [colIndex(m[3].toUpperCase()), +m[4] - 1] });
      else out.push({ k: 'ref', c: colIndex(m[1].toUpperCase()), r: +m[2] - 1 });
      i += m[0].length;
      continue;
    }
    if ((m = rest.match(/^[A-Za-z_][A-Za-z0-9_.]*/))) { out.push({ k: 'id', v: m[0].toUpperCase() }); i += m[0].length; continue; }
    if (c === '"') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== '"') s += src[j++];
      out.push({ k: 'str', v: s });
      i = j + 1;
      continue;
    }
    if ((m = rest.match(/^(<=|>=|<>|[-+*/^%&=<>(),;])/))) { out.push({ k: 'op', v: m[0] === ';' ? ',' : m[0] }); i += m[0].length; continue; }
    throw E('#ERROR!');
  }
  return out;
}

const flat = args => args.flat(Infinity);
function num(v) {
  if (v instanceof FErr) throw v;
  if (v === null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (Array.isArray(v)) throw E('#VALUE!');
  const n = parseNumber(v);
  if (n === null) throw E('#VALUE!');
  return n;
}
function nums(args) {
  const out = [];
  for (const v of flat(args)) {
    if (v instanceof FErr) throw v;
    if (typeof v === 'number') out.push(v);
  }
  return out;
}
const str = v => (v instanceof FErr ? v.code : v === null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
const truthy = v => { if (v instanceof FErr) throw v; return typeof v === 'string' ? v.length > 0 && v.toUpperCase() !== 'FALSE' : !!num(v); };

const FN = {
  SUM: a => nums(a).reduce((s, x) => s + x, 0),
  AVERAGE: a => { const n = nums(a); if (!n.length) throw E('#DIV/0!'); return n.reduce((s, x) => s + x, 0) / n.length; },
  MIN: a => { const n = nums(a); return n.length ? Math.min(...n) : 0; },
  MAX: a => { const n = nums(a); return n.length ? Math.max(...n) : 0; },
  COUNT: a => nums(a).length,
  COUNTA: a => flat(a).filter(v => v !== null && v !== '').length,
  PRODUCT: a => nums(a).reduce((s, x) => s * x, 1),
  MEDIAN: a => {
    const n = nums(a).sort((x, y) => x - y);
    if (!n.length) throw E('#NUM!');
    const m = Math.floor(n.length / 2);
    return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
  },
  ROUND: ([x, d = 0]) => { const f = 10 ** num(d); return Math.round(num(x) * f) / f; },
  ROUNDUP: ([x, d = 0]) => { const f = 10 ** num(d), v = num(x) * f; return (v < 0 ? Math.floor(v) : Math.ceil(v)) / f; },
  ROUNDDOWN: ([x, d = 0]) => { const f = 10 ** num(d); return Math.trunc(num(x) * f) / f; },
  ABS: ([x]) => Math.abs(num(x)),
  SQRT: ([x]) => { const v = num(x); if (v < 0) throw E('#NUM!'); return Math.sqrt(v); },
  POWER: ([x, y]) => num(x) ** num(y),
  MOD: ([x, y]) => { const d = num(y); if (!d) throw E('#DIV/0!'); const v = num(x); return v - d * Math.floor(v / d); },
  INT: ([x]) => Math.floor(num(x)),
  IF: ([c, a = true, b = false]) => (truthy(c) ? a : b),
  AND: a => flat(a).every(truthy),
  OR: a => flat(a).some(truthy),
  NOT: ([x]) => !truthy(x),
  CONCAT: a => flat(a).map(str).join(''),
  TODAY: () => new Date().toLocaleDateString()
};
FN.AVG = FN.AVERAGE;
FN.CONCATENATE = FN.CONCAT;

function arith(op, a, b) {
  if (a instanceof FErr) return a;
  if (b instanceof FErr) return b;
  try {
    const x = num(a), y = num(b);
    switch (op) {
      case '+': return x + y;
      case '-': return x - y;
      case '*': return x * y;
      case '/': if (y === 0) return E('#DIV/0!'); return x / y;
      case '^': return x ** y;
    }
  } catch (e) { return e instanceof FErr ? e : E('#VALUE!'); }
  return E('#ERROR!');
}

function compare(op, a, b) {
  if (a instanceof FErr) return a;
  if (b instanceof FErr) return b;
  let x = a, y = b;
  const nx = typeof a === 'number' ? a : parseNumber(a), ny = typeof b === 'number' ? b : parseNumber(b);
  if (nx !== null && ny !== null) { x = nx; y = ny; } else { x = str(a).toLowerCase(); y = str(b).toLowerCase(); }
  switch (op) {
    case '=': return x === y;
    case '<>': return x !== y;
    case '<': return x < y;
    case '>': return x > y;
    case '<=': return x <= y;
    case '>=': return x >= y;
  }
  return E('#ERROR!');
}

function evaluate(tokens, ctx) {
  let p = 0;
  const peek = () => tokens[p];
  const isOp = v => peek() && peek().k === 'op' && peek().v === v;
  const expect = v => { if (!isOp(v)) throw E('#ERROR!'); p++; };
  const comparison = () => {
    let a = concat();
    while (peek()?.k === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(peek().v)) { const op = tokens[p++].v; a = compare(op, a, concat()); }
    return a;
  };
  const concat = () => {
    let a = additive();
    while (isOp('&')) { p++; const b = additive(); a = a instanceof FErr ? a : b instanceof FErr ? b : str(a) + str(b); }
    return a;
  };
  const additive = () => {
    let a = term();
    while (isOp('+') || isOp('-')) { const op = tokens[p++].v; a = arith(op, a, term()); }
    return a;
  };
  const term = () => {
    let a = power();
    while (isOp('*') || isOp('/')) { const op = tokens[p++].v; a = arith(op, a, power()); }
    return a;
  };
  const power = () => {
    let a = unary();
    while (isOp('^')) { p++; a = arith('^', a, unary()); }
    return a;
  };
  const unary = () => {
    if (isOp('-')) { p++; return arith('-', 0, unary()); }
    if (isOp('+')) { p++; return unary(); }
    let a = primary();
    while (isOp('%')) { p++; a = arith('/', a, 100); }
    return a;
  };
  const primary = () => {
    const t = tokens[p++];
    if (!t) throw E('#ERROR!');
    if (t.k === 'num' || t.k === 'str') return t.v;
    if (t.k === 'ref') return ctx.cell(t.c, t.r);
    if (t.k === 'range') return ctx.range(t.a, t.b);
    if (t.k === 'op' && t.v === '(') { const v = comparison(); expect(')'); return v; }
    if (t.k === 'id') {
      if (t.v === 'TRUE') return true;
      if (t.v === 'FALSE') return false;
      if (!isOp('(')) return E('#NAME?');
      p++;
      const args = [];
      if (!isOp(')')) {
        args.push(comparison());
        while (isOp(',')) { p++; args.push(comparison()); }
      }
      expect(')');
      const fn = FN[t.v];
      if (!fn) return E('#NAME?');
      try { return fn(args); } catch (e) { return e instanceof FErr ? e : E('#VALUE!'); }
    }
    throw E('#ERROR!');
  };
  const v = comparison();
  if (p < tokens.length) throw E('#ERROR!');
  return v;
}

export function formatValue(v) {
  if (v instanceof FErr) return v.code;
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!isFinite(v)) return '#DIV/0!';
    if (v !== 0 && (Math.abs(v) >= 1e15 || Math.abs(v) < 1e-9)) return v.toExponential(4);
    return String(parseFloat(v.toPrecision(12)));
  }
  return String(v);
}

// Work out every formula cell in a table and show the results.
// `skip` is a cell being edited (it keeps showing its formula).
export function recalcTable(table, { skip = null } = {}) {
  const grid = [...table.rows].map(r => [...r.cells]);
  const cache = new Map();
  const visiting = new Set();
  let ctx;
  const valueOf = cell => {
    if (cache.has(cell)) return cache.get(cell);
    const f = cell.getAttribute('data-formula');
    if (!f) {
      const t = cell.textContent.trim();
      const v = t === '' ? null : (parseNumber(t) ?? t);
      cache.set(cell, v);
      return v;
    }
    if (visiting.has(cell)) return E('#CYCLE!');
    visiting.add(cell);
    let v;
    try {
      v = evaluate(tokenize(f.replace(/^\s*=/, '')), ctx);
      if (Array.isArray(v)) v = E('#VALUE!');
    } catch (e) { v = e instanceof FErr ? e : E('#ERROR!'); }
    visiting.delete(cell);
    cache.set(cell, v);
    return v;
  };
  ctx = {
    cell: (c, r) => { const cell = grid[r]?.[c]; return cell ? valueOf(cell) : E('#REF!'); },
    range: (a, b) => {
      const out = [];
      for (let r = Math.min(a[1], b[1]); r <= Math.max(a[1], b[1]); r++) {
        for (let c = Math.min(a[0], b[0]); c <= Math.max(a[0], b[0]); c++) {
          const cell = grid[r]?.[c];
          if (cell) out.push(valueOf(cell));
        }
      }
      return out;
    }
  };
  let count = 0;
  for (const row of grid) {
    for (const cell of row) {
      if (!cell.hasAttribute('data-formula')) { cell.classList.remove('nb-ferr'); continue; }
      count++;
      if (cell === skip) continue;
      const v = valueOf(cell);
      const text = formatValue(v);
      if (cell.textContent !== text) cell.textContent = text;
      cell.classList.toggle('nb-ferr', v instanceof FErr);
      if (!cell.classList.length) cell.removeAttribute('class');
    }
  }
  return count;
}

export function cellAddress(cell) {
  const tr = cell.parentElement;
  const rows = [...cell.closest('table').rows];
  return colName(cell.cellIndex) + (rows.indexOf(tr) + 1);
}

const isNumericCell = cell => !!cell && (cell.hasAttribute('data-formula') || parseNumber(cell.textContent) !== null);

// A SUM of the numbers above the cell (or, if there are none, to its left).
export function sumFormulaFor(cell) {
  const table = cell.closest('table');
  const grid = [...table.rows].map(r => [...r.cells]);
  const r = grid.findIndex(row => row.includes(cell));
  const c = cell.cellIndex;
  let r0 = r - 1;
  while (r0 >= 0 && isNumericCell(grid[r0][c])) r0--;
  r0++;
  if (r0 < r) return `=SUM(${colName(c)}${r0 + 1}:${colName(c)}${r})`;
  let c0 = c - 1;
  while (c0 >= 0 && isNumericCell(grid[r][c0])) c0--;
  c0++;
  if (c0 < c) return `=SUM(${colName(c0)}${r + 1}:${colName(c - 1)}${r + 1})`;
  return null;
}

export const FORMULA_HELP = [
  ['=A1+B1', 'Add two cells (also − * / ^ for minus, times, divide, power)'],
  ['=SUM(B2:B6)', 'Total of a range'],
  ['=AVERAGE(B2:B6)', 'Average (also AVG)'],
  ['=MIN(B2:B6) / =MAX(B2:B6)', 'Smallest / largest'],
  ['=COUNT(B2:B6)', 'How many numbers (COUNTA counts filled cells)'],
  ['=ROUND(C2, 2)', 'Round to 2 decimals (also ROUNDUP, ROUNDDOWN, INT)'],
  ['=B2*10%', 'Percentages work like Excel'],
  ['=IF(B2>100, "High", "OK")', 'Choose a result (with AND, OR, NOT)'],
  ['=PRODUCT, MEDIAN, ABS, SQRT, POWER, MOD, CONCAT, TODAY', 'Other functions']
];
