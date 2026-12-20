// Workbook → normalised tables. Format-agnostic: finds the header row, handles merged
// cells, placeholders, numbers stored as text, Excel dates, and duplicate headers.
import * as XLSX from 'xlsx';
import { PLACEHOLDER_RE, colLetter, pad2, isNum, norm } from './util.js';
import { detectRoles, detectTimeColumns, detectUnit } from './semantic.js';

const MAX_ROWS = 50000;
const MAX_COLS = 200;

function parseNumText(s) {
  let t = s.trim();
  let pct = false;
  if (/%$/.test(t)) { pct = true; t = t.slice(0, -1).trim(); }
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  t = t.replace(/^(rp\.?|idr|usd|\$)\s*/i, '').replace(/\s/g, '');
  if (!/^[-+]?[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastDot > -1 && lastComma > -1) {
    t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (lastComma > -1) {
    const p = t.split(',');
    t = p.length === 2 && p[1].length !== 3 ? t.replace(',', '.') : t.replace(/,/g, '');
  } else if (lastDot > -1) {
    const p = t.split('.');
    if (p.length > 2 || (p[1].length === 3 && p[0] !== '0' && p[0] !== '-0')) t = t.replace(/\./g, '');
  }
  const v = Number(t);
  if (!Number.isFinite(v)) return null;
  return { v: neg ? -v : v, pct };
}

function serialToISO(v) {
  const r = Math.abs(v - Math.round(v)) < 0.002 ? Math.round(v) : Math.floor(v);
  const d = XLSX.SSF.parse_date_code(r);
  if (!d || !d.y) return null;
  return `${d.y}-${pad2(d.m)}-${pad2(d.d)}`;
}

function parseDateText(s) {
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  m = s.match(/^(20\d{2}|19\d{2})[-/](\d{1,2})$/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${pad2(m[2])}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m && +m[2] <= 12) return `${m[3]}-${pad2(m[2])}-${pad2(m[1])}`; // dd/mm/yyyy (ID)
  return null;
}

/** Cell → { kind: 'num'|'text'|'date'|'ph'|'err', v, pct? } or null for empty. */
function readCell(cell) {
  if (!cell || cell.t === 'z' || cell.v == null) return null;
  if (cell.t === 'e') return { kind: 'err', v: cell.w || '#ERR' };
  if (cell.t === 'n') {
    const z = typeof cell.z === 'string' ? cell.z : '';
    if (z && XLSX.SSF.is_date(z)) return { kind: 'date', v: serialToISO(cell.v) };
    if (z.includes('%')) return { kind: 'num', v: cell.v * 100, pct: true };
    return { kind: 'num', v: cell.v };
  }
  if (cell.t === 'd') return { kind: 'date', v: new Date(cell.v).toISOString().slice(0, 10) };
  if (cell.t === 'b') return { kind: 'text', v: cell.v ? 'Ya' : 'Tidak' };
  const s = String(cell.v).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (/^[-–—]$/.test(s)) return null;
  if (PLACEHOLDER_RE.test(s)) return { kind: 'ph', v: s };
  const n = parseNumText(s);
  if (n) return { kind: 'num', v: n.v, pct: n.pct, fromText: true };
  const d = parseDateText(s);
  if (d) return { kind: 'date', v: d };
  return { kind: 'text', v: s };
}

function buildGrid(ws) {
  if (!ws || !ws['!ref']) return [];
  const range = XLSX.utils.decode_range(ws['!ref']);
  const r1 = Math.min(range.e.r, range.s.r + MAX_ROWS);
  const c1 = Math.min(range.e.c, range.s.c + MAX_COLS);
  const grid = [];
  for (let r = 0; r <= r1; r++) {
    const row = [];
    for (let c = 0; c <= c1; c++) {
      row.push(r < range.s.r || c < range.s.c ? null : readCell(ws[XLSX.utils.encode_cell({ r, c })]));
    }
    grid.push(row);
  }
  // Vertical merges (e.g. "Area" spanning several rows): copy the label down.
  for (const m of ws['!merges'] || []) {
    if (m.e.r > m.s.r && grid[m.s.r]) {
      const top = grid[m.s.r][m.s.c];
      for (let r = m.s.r + 1; r <= Math.min(m.e.r, r1); r++) if (grid[r] && !grid[r][m.s.c]) grid[r][m.s.c] = top;
    }
  }
  return grid;
}

const nonEmpty = (row) => row.filter((c) => c && c.kind !== 'ph');

function findHeaderRow(grid) {
  let best = -1;
  let bestScore = 0;
  const limit = Math.min(grid.length, 40);
  for (let r = 0; r < limit; r++) {
    const cells = grid[r].filter(Boolean);
    const texts = cells.filter((c) => (c.kind === 'text' && c.v.length <= 140) || c.kind === 'date');
    const strings = texts.filter((c) => c.kind === 'text').length;
    if (strings < 2 || texts.length / cells.length < 0.6) continue;
    let following = 0;
    for (let k = r + 1; k <= Math.min(r + 6, grid.length - 1); k++) if (nonEmpty(grid[k]).length >= 1) following++;
    if (!following) continue;
    const score = texts.length * (1 + following * 0.15);
    if (score > bestScore * 1.15) { best = r; bestScore = score; }
  }
  return best;
}

export function readWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellNF: true, cellFormula: false, cellHTML: false, dense: false });
  const hidden = new Set(
    (wb.Workbook?.Sheets || []).filter((s) => s.Hidden).map((s) => s.name),
  );
  const tables = [];
  for (const name of wb.SheetNames) {
    const t = parseSheet(name, wb.Sheets[name]);
    if (t) { t.hidden = hidden.has(name); tables.push(t); }
  }
  return tables;
}

function parseSheet(name, ws) {
  const grid = buildGrid(ws);
  if (!grid.some((r) => r.some(Boolean))) return null;
  const issues = [];
  let hr = findHeaderRow(grid);
  const width = Math.max(...grid.map((r) => r.length));

  // Title / description = text rows above the header.
  const above = [];
  for (let r = 0; r < (hr < 0 ? 0 : hr); r++) {
    const cells = grid[r].filter((c) => c && c.kind === 'text');
    if (cells.length && cells.length <= 2) above.push(cells.map((c) => c.v).join(' '));
  }

  const headerCells = hr >= 0 ? grid[hr] : [];
  const dataStart = hr >= 0 ? hr + 1 : grid.findIndex((r) => r.some(Boolean));

  // Columns
  const seen = new Map();
  const columns = [];
  for (let c = 0; c < width; c++) {
    const h = headerCells[c];
    let header = h ? String(h.v) : '';
    let hasData = false;
    for (let r = dataStart; r < grid.length; r++) if (grid[r][c]) { hasData = true; break; }
    if (!header && !hasData) continue;
    if (!header) header = `Kolom ${colLetter(c)}`;
    const k = norm(header);
    if (seen.has(k)) {
      seen.set(k, seen.get(k) + 1);
      issues.push({ severity: 'warning', message: `Judul kolom berulang: "${header}" (kolom ${colLetter(c)}).` });
      header = `${header} (${seen.get(k)})`;
    } else seen.set(k, 1);
    columns.push({ key: `c${c}`, idx: c, letter: colLetter(c), name: header, rawHeader: h ? String(h.v) : '' });
  }

  // Rows → records / totals / notes
  const records = [];
  const totals = [];
  const notes = [];
  for (let r = dataStart; r < grid.length; r++) {
    const row = grid[r];
    const filled = row.filter(Boolean);
    if (!filled.length) continue;
    const real = filled.filter((c) => c.kind !== 'ph');
    const first = real[0];
    const texts = real.filter((c) => c.kind === 'text');
    const isTotal = first && first.kind === 'text' && /^(total|jumlah|grand total|sub ?total|tot\.)\b/i.test(first.v) && first.v.length < 30 && texts.length <= 2;
    if (columns.length >= 4 && real.length <= 2 && texts.some((c) => c.v.length > 60) && !real.some((c) => c.kind === 'num')) {
      notes.push(real.map((c) => c.v).join(': '));
      continue;
    }
    const rec = { _row: r + 1 };
    for (const col of columns) {
      const cell = row[col.idx];
      if (cell) rec[col.key] = cell;
    }
    if (isTotal) totals.push(rec);
    else records.push(rec);
  }

  // Column profiling
  for (const col of columns) {
    let num = 0, text = 0, date = 0, ph = 0, err = 0, pct = 0, totalLen = 0;
    const distinct = new Set();
    for (const rec of records) {
      const c = rec[col.key];
      if (!c) continue;
      if (c.kind === 'num') { num++; if (c.pct) pct++; }
      else if (c.kind === 'text') { text++; totalLen += c.v.length; }
      else if (c.kind === 'date') date++;
      else if (c.kind === 'ph') ph++;
      else if (c.kind === 'err') err++;
      if (c.kind !== 'ph') distinct.add(String(c.v));
    }
    const filled = num + text + date;
    col.filled = filled;
    col.placeholders = ph;
    col.errors = err;
    col.distinct = distinct.size;
    col.avgLen = text ? totalLen / text : 0;
    col.type = !filled ? 'empty' : num / filled >= 0.6 ? 'number' : date / filled >= 0.6 ? 'date' : 'text';
    col.pctFormatted = pct > 0 && pct >= num / 2;
    if (err) issues.push({ severity: 'warning', message: `${err} sel error formula (#REF!/#DIV/0!/dll.) di kolom "${col.name}".` });
  }

  // Forward-fill grouping columns (blank cells under a label, e.g. Area).
  const firstNumIdx = columns.findIndex((c) => c.type === 'number');
  for (const col of columns) {
    if (col.type !== 'text' || (firstNumIdx >= 0 && columns.indexOf(col) > firstNumIdx)) continue;
    const blanks = records.filter((r) => !r[col.key]).length;
    if (!blanks || !records.length || !records[0][col.key] || col.filled / records.length > 0.9) continue;
    let last = null;
    for (const rec of records) {
      if (rec[col.key]) last = rec[col.key];
      else if (last) rec[col.key] = { ...last, filledDown: true };
    }
    col.filledDown = true;
  }

  // Convert cells to plain values: number | string ('YYYY-MM-DD' for dates) | null, keeping placeholder flags.
  const plain = records.map((rec) => {
    const o = { _row: rec._row, _ph: [] };
    for (const col of columns) {
      const c = rec[col.key];
      if (!c) o[col.key] = null;
      else if (c.kind === 'ph') { o[col.key] = null; o._ph.push(col.key); }
      else if (c.kind === 'err') o[col.key] = null;
      else if (col.type === 'number') o[col.key] = c.kind === 'num' ? c.v : null;
      else o[col.key] = c.kind === 'num' && col.type === 'text' ? String(c.v) : c.v;
    }
    return o;
  });
  const plainTotals = totals.map((rec) => {
    const o = { _row: rec._row };
    for (const col of columns) o[col.key] = rec[col.key]?.kind === 'num' ? rec[col.key].v : rec[col.key]?.v ?? null;
    return o;
  });

  const table = {
    name,
    title: above[0] || name,
    description: above.slice(1).join(' · '),
    headerRow: hr >= 0 ? hr + 1 : null,
    columns,
    records: plain,
    totals: plainTotals,
    notes,
    issues,
  };
  detectTimeColumns(table);
  for (const col of table.columns) col.unit = detectUnit(col);
  detectRoles(table);
  return table;
}

export { isNum };
