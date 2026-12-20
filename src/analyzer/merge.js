// Multi-file analysis: combine several uploaded workbooks into one dataset.
//  - mode "sum"     : different entities (regions, branches, subsidiaries) → KPIs are totalled.
//  - mode "compare" : same entity, different cut-off dates → latest snapshot + changes over time.
// Sheets with the same structure across files are stacked row-wise with a "Sumber File" column.
import { readWorkbook } from './parse.js';
import { detectTimeColumns, detectUnit, detectRoles } from './semantic.js';
import {
  analyzeTable, finalizeDataset, classify, statusFor, achievement, kpiInsights, ins, detectAsOf, countBy, REVENUE_RE,
} from './analyze.js';
import { norm, metricKey, isNum, median, fmtVal, fmtPct, fmtDateID, nf, sum } from './util.js';

export const MODE_LABEL = { sum: 'Konsolidasi (dijumlahkan)', compare: 'Bandingkan periode' };
const isoDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}(-\d{2})?$/.test(s);

function makeLabels(filenames) {
  const used = new Map();
  return filenames.map((f) => {
    let base = f.replace(/\.(xlsx|xlsm|xls|xlsb|ods|csv)$/i, '').replace(/[_]+/g, ' ').trim();
    if (base.length > 34) base = `${base.slice(0, 32).trim()}…`;
    const n = (used.get(base) || 0) + 1;
    used.set(base, n);
    return n > 1 ? `${base} (${n})` : base;
  });
}

const headerSet = (t) => new Set(t.columns.map((c) => norm(c.name)));
function jaccard(a, b) {
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i || 1);
}

function profile(t) {
  for (const col of t.columns) {
    let filled = 0, totalLen = 0, text = 0, ph = 0;
    const distinct = new Set();
    for (const r of t.records) {
      const v = r[col.key];
      if (r._ph.includes(col.key)) ph++;
      if (v == null) continue;
      filled++;
      distinct.add(String(v));
      if (typeof v === 'string') { text++; totalLen += v.length; }
    }
    Object.assign(col, { filled, placeholders: ph, distinct: distinct.size, avgLen: text ? totalLen / text : 0, errors: 0 });
    if (!filled && col.type !== 'empty' && col.key !== 'msrc') col.type = 'empty';
  }
}

/** Stack tables with the same structure from different files into one table. */
function stackTables(group, { mode, rank, issues }) {
  const cols = [];
  const byName = new Map();
  for (const t of group) for (const c of t.columns) {
    const k = norm(c.name);
    if (!byName.has(k)) {
      const nc = { key: `m${cols.length}`, idx: cols.length, letter: c.letter, name: c.name, rawHeader: c.rawHeader || c.name, declaredScale: c.declaredScale, pctFormatted: c.pctFormatted, filledDown: c.filledDown, _types: {} };
      byName.set(k, nc);
      cols.push(nc);
    }
    const nc = byName.get(k);
    nc._types[c.type] = (nc._types[c.type] || 0) + (c.filled || 0) + 0.001;
    nc.pctFormatted ||= c.pctFormatted;
  }
  for (const nc of cols) {
    const ty = nc._types;
    const best = ['number', 'date', 'text'].sort((a, b) => (ty[b] || 0) - (ty[a] || 0))[0];
    nc.type = (ty[best] || 0) >= 1 ? best : 'empty';
    delete nc._types;
  }
  const src = { key: 'msrc', idx: cols.length, letter: '·', name: 'Sumber File', rawHeader: 'Sumber File', type: 'text', declaredScale: 1 };
  cols.push(src);

  const records = [];
  const totals = [];
  for (const t of group) {
    const map = Object.fromEntries(t.columns.map((c) => [c.key, byName.get(norm(c.name))]));
    const conv = (rec, out) => {
      for (const c of t.columns) {
        const nc = map[c.key];
        let v = rec[c.key];
        if (v != null && nc.type === 'number' && typeof v !== 'number') v = null;
        if (v != null && nc.type !== 'number' && typeof v === 'number') v = String(v);
        out[nc.key] = v;
      }
      out.msrc = t.source;
      return out;
    };
    for (const rec of t.records) {
      records.push(conv(rec, { _row: rec._row, _ph: (rec._ph || []).map((k) => map[k]?.key).filter(Boolean), _src: t.source, _rank: rank[t.source] }));
    }
    for (const rec of t.totals || []) totals.push(conv(rec, { _row: rec._row }));
  }
  const first = group[0];
  const table = {
    name: `${first.name} (gabungan ${group.length} file)`,
    title: first.title, description: first.description, headerRow: first.headerRow, hidden: false,
    columns: cols, records, totals,
    notes: [...new Set(group.flatMap((t) => t.notes))],
    issues: group.flatMap((t) => t.issues.map((i) => ({ ...i, message: `[${t.source}] ${i.message}` }))),
    source: null, sources: group.map((t) => t.source),
  };
  profile(table);
  detectTimeColumns(table);
  for (const c of table.columns) c.unit = c.key === 'msrc' ? 'num' : detectUnit(c);
  detectRoles(table);

  // Same column, very different magnitude per file → units differ (Rupiah vs miliar)
  for (const c of table.columns.filter((x) => x.type === 'number' && x.unit === 'idr')) {
    const meds = group.map((t) => ({ s: t.source, m: median(records.filter((r) => r._src === t.source).map((r) => r[c.key]).filter((v) => v !== 0)) })).filter((x) => x.m);
    if (meds.length >= 2) {
      const lo = meds.reduce((a, b) => (a.m < b.m ? a : b)), hi = meds.reduce((a, b) => (a.m > b.m ? a : b));
      if (hi.m / lo.m > 300) {
        issues.push({ severity: 'critical', sheet: table.name, message: `Kolom "${c.name}": skala nilai sangat berbeda antar file (median ${nf(lo.m, 0)} di "${lo.s}" vs ${nf(hi.m, 0)} di "${hi.s}") — kemungkinan satuan berbeda (Rupiah vs miliar). Total gabungan tidak valid sampai satuan diseragamkan.` });
      }
    }
  }

  // Compare mode: one snapshot per row key — the newest file wins.
  if (mode === 'compare') {
    const keyCols = table.columns.filter((c) => c.key !== 'msrc' && c.type !== 'number' &&
      (['dimension', 'indicator', 'date'].includes(c.role) || (c.role === 'id' && c.type === 'text') || table.roles.dims.includes(c.key)));
    const before = table.records.length;
    if (keyCols.length) {
      const best = new Map();
      const loose = [];
      for (const r of table.records) {
        const k = keyCols.map((c) => r[c.key] ?? '').join('|');
        if (!k.replace(/\|/g, '')) { loose.push(r); continue; }
        const prev = best.get(k);
        if (!prev || r._rank > prev._rank) best.set(k, r);
      }
      const keep = new Set([...loose, ...best.values()]);
      table.records = table.records.filter((r) => keep.has(r));
    } else {
      const maxRank = Math.max(...table.records.map((r) => r._rank));
      table.records = table.records.filter((r) => r._rank === maxRank);
    }
    const dropped = before - table.records.length;
    if (dropped) table.issues.push({ severity: 'info', message: `Mode bandingkan periode: ${dropped} baris dari snapshot lama digantikan data file terbaru.` });
    profile(table);
  }
  return table;
}

// ───────── KPI consolidation ─────────
// The KPI sheet's own entity (e.g. "Regional 4"); null when the name is only the sheet title or an aggregate.
export function entityOfSheet(sheet) {
  const a = sheet?.analysis;
  const n = a?.primaryName;
  if (!n || a.primaryAggregated || /agregasi/i.test(n)) return null;
  const base = String(sheet.name || '').split(' › ').pop();
  return [base, sheet.name].some((x) => norm(x) === norm(n)) || norm(n).endsWith(norm(` › ${base}`)) ? null : n;
}

function groupFromSheet({ label, sheet }) {
  const a = sheet.analysis;
  const rows = a.headline.map((r) => ({ ...r, group: label }));
  const g = {
    name: label, entity: entityOfSheet(sheet), rows,
    filled: rows.filter((r) => r.status !== 'BELUM DIISI').length,
    actualFilled: rows.filter((r) => isNum(r.actual) && r.actual !== 0).length,
  };
  g.noActual = rows.some((r) => isNum(r.target)) && g.actualFilled === 0;
  return g;
}

function buildMatrix(groups) {
  const order = [];
  const labels = {};
  for (const g of groups) for (const r of g.rows) {
    const k = metricKey(r.label);
    if (!labels[k]) { order.push(k); labels[k] = r.label; }
  }
  return {
    indicators: order.map((k) => ({ key: k, label: labels[k] })),
    groups: groups.map((g) => ({
      name: g.name, primary: !!g.primary, suspect: !!g.suspect, noActual: !!g.noActual,
      cells: order.map((k) => {
        const r = g.rows.find((x) => metricKey(x.label) === k);
        return r ? { status: g.suspect && r.status !== 'BELUM DIISI' ? 'DIRAGUKAN' : r.status, ach: r.achForecast ?? r.achActual, unit: r.unit, base: r.forecast ?? r.actual, target: r.target } : null;
      }),
    })),
  };
}

function finishRow(row) {
  const base = row.forecast ?? row.actual;
  const status = statusFor({ unit: row.unit, lowerBetter: row.lowerBetter, target: row.target, base });
  return {
    ...row, status,
    gap: isNum(row.target) && isNum(base) ? (row.lowerBetter ? row.target - base : base - row.target) : null,
    achActual: row.unit === 'pct' ? null : achievement(row.unit, row.lowerBetter, row.target, row.actual),
    achForecast: row.unit === 'pct' ? null : achievement(row.unit, row.lowerBetter, row.target, row.forecast),
  };
}

function consolidateSum(entries, mergeIssues) {
  const groups = entries.map(groupFromSheet);
  const N = groups.length;
  // Identical files → double counting
  const sig = (g) => g.rows.map((r) => `${metricKey(r.label)}:${r.target}:${r.actual}:${r.forecast}`).join('|');
  const seen = new Map();
  for (const g of groups) {
    const s = sig(g);
    if (seen.has(s) && g.filled) {
      g.suspect = true;
      mergeIssues.push({ severity: 'critical', message: `"${g.name}" berisi angka KPI identik dengan "${seen.get(s)}" — kemungkinan file yang sama diunggah dua kali. Dikecualikan dari total agar tidak terhitung ganda.` });
    } else seen.set(s, g.name);
  }
  const entityCount = countBy(groups.filter((g) => g.entity && !g.suspect), (g) => norm(g.entity));
  for (const [e, n] of Object.entries(entityCount)) {
    if (n >= 2) {
      mergeIssues.push({ severity: 'warning', message: `Entitas "${groups.find((g) => norm(g.entity) === e).entity}" muncul di ${n} file. Jika file-file ini adalah periode berbeda dari entitas yang sama, gunakan mode "Bandingkan periode" — penjumlahan akan menghitung ganda.` });
    }
  }
  const dates = [...new Set(entries.map((e) => e.asOf).filter(Boolean))];
  if (dates.length >= 2) {
    mergeIssues.push({ severity: 'warning', message: `Tanggal data antar file berbeda (${dates.map((d) => (isoDay(d) ? fmtDateID(d) : d)).join(', ')}). Total gabungan mencampur periode — samakan cut-off sebelum dilaporkan.` });
  }
  const valid = groups.filter((g) => !g.suspect);
  // revenue weight for ratio averages
  const weight = (g) => {
    const r = g.rows.find((x) => REVENUE_RE.test(norm(x.label)) && x.unit === 'idr');
    return r ? r.forecast ?? r.actual ?? r.target ?? 0 : 0;
  };
  const keys = [];
  const first = {};
  for (const g of valid) for (const r of g.rows) {
    const k = metricKey(r.label);
    if (!first[k]) { keys.push(k); first[k] = r; }
  }
  const totalRows = keys.map((k) => {
    const f = first[k];
    const parts = valid.map((g) => ({ g, r: g.rows.find((x) => metricKey(x.label) === k) })).filter((p) => p.r);
    const hasBase = (p) => isNum(p.r.forecast) || isNum(p.r.actual);
    const withBase = parts.filter(hasBase); // files that report this indicator
    const comparable = withBase.filter((p) => isNum(p.r.target)); // … and also have RKAP
    const notes = [];
    let target = null, actual = null, forecast = null;
    let cmp = null; // like-for-like values used for achievement/status when some files lack RKAP
    if (f.unit !== 'pct') {
      const tot = (ps) => {
        const withA = ps.filter((p) => isNum(p.r.actual));
        const withF = ps.filter((p) => isNum(p.r.forecast));
        return {
          target: ps.some((p) => isNum(p.r.target)) ? sum(ps.filter((p) => isNum(p.r.target)).map((p) => p.r.target)) : null,
          actual: ps.length && withA.length === ps.length ? sum(withA.map((p) => p.r.actual)) : null,
          forecast: withF.length ? sum(ps.map((p) => p.r.forecast ?? p.r.actual)) : null,
          partialF: withF.length > 0 && withF.length < ps.length,
        };
      };
      if (withBase.length) {
        const all = tot(withBase);
        actual = all.actual; forecast = all.forecast;
        target = comparable.length ? sum(comparable.map((p) => p.r.target)) : null;
        if (all.partialF) notes.push('Proyeksi sebagian file memakai realisasi sebagai pengganti.');
        if (comparable.length && comparable.length < withBase.length) cmp = tot(comparable);
      } else {
        target = parts.some((p) => isNum(p.r.target)) ? sum(parts.filter((p) => isNum(p.r.target)).map((p) => p.r.target)) : null;
      }
    } else {
      const wavg = (ps, field) => {
        const xs = ps.filter((p) => isNum(p.r[field]));
        if (!xs.length) return null;
        const ws = xs.map((p) => weight(p.g));
        const W = sum(ws);
        return W > 0 ? sum(xs.map((p, i) => p.r[field] * ws[i])) / W : sum(xs.map((p) => p.r[field])) / xs.length;
      };
      actual = wavg(withBase, 'actual'); forecast = wavg(withBase, 'forecast'); target = wavg(comparable, 'target');
      if (withBase.length >= 2) notes.push('Rasio = rata-rata tertimbang pendapatan antar file (estimasi).');
      if (comparable.length && comparable.length < withBase.length) cmp = { target, actual: wavg(comparable, 'actual'), forecast: wavg(comparable, 'forecast') };
    }
    const missing = valid.length - withBase.length;
    if (cmp) {
      const noT = withBase.filter((p) => !isNum(p.r.target)).map((p) => p.g.name);
      notes.push(`Realisasi mencakup ${withBase.length} file; RKAP hanya ada di ${comparable.length} file (tanpa RKAP: ${noT.join(', ')}). Capaian & status dihitung sebanding dari ${comparable.length} file tersebut.`);
    }
    if (missing > 0 && withBase.length) notes.push(`Tidak dilaporkan oleh ${missing} dari ${valid.length} file.`);
    let row = finishRow({
      group: 'Total gabungan', category: f.category, label: f.label, rawLabel: f.rawLabel, unit: f.unit, lowerBetter: f.lowerBetter,
      target, actual, forecast, sheetStatus: null, note: notes.join(' ') || null, series: [],
      coverage: `${withBase.length}/${valid.length}`, rkapCoverage: `${comparable.length}/${withBase.length}`,
      contributions: withBase.map((p) => ({ source: p.g.name, v: p.r.forecast ?? p.r.actual })),
    });
    if (cmp) {
      const like = finishRow({ unit: f.unit, lowerBetter: f.lowerBetter, target: cmp.target, actual: cmp.actual, forecast: cmp.forecast });
      row = { ...row, status: like.status, gap: like.gap, achActual: like.achActual, achForecast: like.achForecast, likeForLike: { target: cmp.target, actual: cmp.actual, forecast: cmp.forecast } };
    }
    return row;
  });
  const primary = { name: 'Total gabungan', primary: true, rows: totalRows, filled: totalRows.filter((r) => r.status !== 'BELUM DIISI').length };
  const t = { name: 'Konsolidasi Lintas File', issues: [] };
  // Insights compare like with like: where some files lack RKAP, use only the files that have it.
  const insightRows = totalRows.map((r) => (r.likeForLike ? { ...r, ...r.likeForLike, label: r.label } : r));
  const insights = kpiInsights(t, insightRows, { real: [primary, ...groups], primary, suspects: groups.filter((g) => g.suspect), noActual: groups.filter((g) => g.noActual) });
  // Contribution of each file to revenue
  const rev = totalRows.find((r) => REVENUE_RE.test(norm(r.label)) && r.unit === 'idr');
  if (rev && rev.contributions.length >= 2) {
    const tot = sum(rev.contributions.map((c) => c.v));
    const sorted = [...rev.contributions].sort((a, b) => b.v - a.v);
    insights.unshift(ins('info', 'Konsolidasi', `Kontribusi ${rev.label} per sumber`,
      sorted.map((c) => `${c.source}: ${fmtVal(c.v, 'idr')} (${fmtPct(tot ? (c.v / tot) * 100 : null, 0)})`).join('; ') + '.', t.name));
  }
  const noRkap = valid.filter((g) => !g.rows.some((r) => isNum(r.target)) && g.rows.some((r) => isNum(r.actual)));
  if (noRkap.length) {
    const revAll = rev ? fmtVal(rev.actual ?? rev.forecast, 'idr') : null;
    insights.unshift(ins('warning', 'Konsolidasi', `${noRkap.length} file tanpa RKAP/proyeksi: ${noRkap.map((g) => g.name).join(', ')}`,
      `Realisasinya tetap dijumlahkan ke total gabungan${revAll ? ` (${rev.label} seluruh file: ${revAll})` : ''}, tetapi capaian RKAP dan status dihitung hanya dari file yang memiliki RKAP agar sebanding. Lengkapi RKAP & proyeksi file tersebut untuk capaian grup yang utuh.`, t.name));
  }
  insights.unshift(ins('info', 'Konsolidasi', `Konsolidasi ${valid.length} file`, `Angka "Total gabungan" adalah penjumlahan indikator nominal dari ${valid.map((g) => g.name).join(', ')}.`, t.name));
  const all = [primary, ...groups];
  return {
    type: 'kpi', merge: { mode: 'sum' }, groupLabel: 'Sumber file', primaryName: 'Total gabungan', primaryAggregated: false,
    headline: totalRows,
    groups: all.map((g) => ({ name: g.name, primary: !!g.primary, suspect: !!g.suspect, noActual: !!g.noActual, rows: g.rows })),
    matrix: buildMatrix(all), statusCounts: countBy(totalRows, (r) => r.status),
    coverage: { units: N, withActual: groups.filter((g) => !g.suspect && !g.noActual && g.filled > 0).length, placeholders: 0 },
    insights,
  };
}

function consolidateCompare(entries, mergeIssues) {
  const ordered = [...entries].sort((a, b) => a.rank - b.rank); // oldest → newest
  const groups = ordered.map(groupFromSheet);
  const latest = groups.at(-1);
  latest.primary = true;
  const entities = [...new Set(groups.map((g) => g.entity).filter(Boolean))];
  if (entities.length >= 2) mergeIssues.push({ severity: 'warning', message: `File berisi entitas berbeda (${entities.join(', ')}). Untuk menjumlahkan entitas berbeda gunakan mode "Konsolidasi".` });
  const dates = ordered.map((e) => e.asOf);
  if (dates.every((d) => d && d === dates[0])) mergeIssues.push({ severity: 'warning', message: `Semua file bertanggal data sama (${isoDay(dates[0]) ? fmtDateID(dates[0]) : dates[0]}); perbandingan periode mungkin tidak bermakna.` });
  const when = (e) => (isoDay(e.asOf) ? fmtDateID(e.asOf) : e.asOf || e.label);
  const insights = [];
  const t = { name: 'Perbandingan Antar Periode' };
  const headline = latest.rows.map((r) => {
    const k = metricKey(r.label);
    const hist = ordered.map((e, i) => ({ e, r: groups[i].rows.find((x) => metricKey(x.label) === k) })).filter((h) => h.r);
    const series = hist.filter((h) => isNum(h.r.actual) && h.r.actual !== 0).map((h) => ({ date: isoDay(h.e.asOf) ? h.e.asOf : h.e.label, label: when(h.e), v: h.r.actual }));
    const prev = hist.length >= 2 ? hist[hist.length - 2] : null;
    if (prev && r.status !== 'BELUM DIISI') {
      const p = prev.r;
      const since = `sejak ${when(prev.e)}`;
      if (isNum(p.actual) && isNum(r.actual) && p.actual !== r.actual) {
        const d = r.actual - p.actual;
        const txt = r.unit === 'pct' ? `${d >= 0 ? '+' : ''}${nf(d, 2)} poin` : `${d >= 0 ? '+' : '-'}${fmtVal(Math.abs(d), r.unit)}${p.actual ? ` (${d >= 0 ? '+' : ''}${nf((d / Math.abs(p.actual)) * 100, 1)}%)` : ''}`;
        insights.push(ins('info', 'Tren', `Realisasi ${r.label} ${txt} ${since}`, `${when(prev.e)}: ${fmtVal(p.actual, r.unit)} → ${when(ordered.at(-1))}: ${fmtVal(r.actual, r.unit)}.`, t.name, { metric: r.label }));
      }
      if (isNum(p.forecast) && isNum(r.forecast)) {
        const d = r.forecast - p.forecast;
        const tol = r.unit === 'pct' ? 0.1 : Math.abs(p.forecast) * 0.005;
        if (Math.abs(d) > tol) {
          const good = r.lowerBetter ? d < 0 : d > 0;
          insights.push(ins(good ? 'positive' : 'warning', 'Kinerja', `Proyeksi ${r.label} direvisi ${d > 0 ? 'naik' : 'turun'} ${since}`,
            `Proyeksi akhir periode ${fmtVal(p.forecast, r.unit)} → ${fmtVal(r.forecast, r.unit)} (${r.unit === 'pct' ? `${d >= 0 ? '+' : ''}${nf(d, 2)} poin` : `${d >= 0 ? '+' : '-'}${fmtVal(Math.abs(d), r.unit)}`}).`, t.name, { metric: r.label }));
        }
      }
      if (p.status !== r.status && p.status !== 'BELUM DIISI') {
        insights.push(ins(r.status === 'GAP' ? 'critical' : r.status === 'ON TRACK' ? 'positive' : 'warning', 'Kinerja', `Status ${r.label} berubah: ${p.status} → ${r.status}`, `Perubahan ${since}.`, t.name, { metric: r.label }));
      }
      if (isNum(p.target) && isNum(r.target) && Math.abs(p.target - r.target) > Math.abs(p.target) * 0.001) {
        mergeIssues.push({ severity: 'warning', message: `RKAP ${r.label} berubah antar file (${fmtVal(p.target, r.unit)} → ${fmtVal(r.target, r.unit)}). Pastikan target yang dipakai sudah final.` });
      }
    }
    return { ...r, series };
  });
  insights.unshift(ins('info', 'Konsolidasi', `Perbandingan ${ordered.length} periode`, `Snapshot terbaru: ${latest.name} (${when(ordered.at(-1))}). Urutan: ${ordered.map(when).join(' → ')}.`, t.name));
  const display = [...groups].reverse().map((g, i) => ({ ...g, name: `${when(ordered[ordered.length - 1 - i])} · ${g.name}` }));
  return {
    type: 'kpi', merge: { mode: 'compare' }, groupLabel: 'Snapshot', primaryName: `${latest.entity || latest.name} — terbaru`, primaryAggregated: false,
    headline,
    groups: display.map((g) => ({ name: g.name, primary: !!g.primary, suspect: false, noActual: !!g.noActual, rows: g.rows })),
    matrix: buildMatrix(display), statusCounts: countBy(headline, (r) => r.status),
    coverage: { units: groups.length, withActual: groups.filter((g) => !g.noActual && g.filled > 0).length, placeholders: 0 },
    insights,
  };
}

function consolidatedSheet(analysis, mergeIssues, mode) {
  const rows = analysis.groups.flatMap((g) => g.rows.map((r) => ({ g: g.name, ...r })));
  const columns = [
    ['k0', analysis.groupLabel, 'text'], ['k1', 'Indikator', 'text'], ['k2', 'RKAP', 'number'], ['k3', 'Realisasi', 'number'],
    ['k4', 'Proyeksi', 'number'], ['k5', 'Capaian (%)', 'number'], ['k6', 'Status', 'text'], ['k7', 'Catatan', 'text'],
  ].map(([key, name, type]) => ({ key, name, type, unit: name === 'Capaian (%)' ? 'pct' : 'num', role: null, letter: '' }));
  return {
    name: mode === 'sum' ? 'Konsolidasi Lintas File' : 'Perbandingan Antar Periode',
    source: null, sources: null,
    title: mode === 'sum' ? 'KONSOLIDASI LINTAS FILE' : 'PERBANDINGAN ANTAR PERIODE',
    description: MODE_LABEL[mode], hidden: false, headerRow: null, type: 'kpi', template: false,
    roles: {}, timeGroups: [], stats: { rows: rows.length, cols: columns.length, filledCells: 0, expected: 0, emptyCols: 0 },
    notes: [], analysis,
    issues: mergeIssues.map((i) => ({ ...i, sheet: i.sheet || (mode === 'sum' ? 'Konsolidasi Lintas File' : 'Perbandingan Antar Periode') })),
    explorer: {
      columns,
      rows: rows.map((r, i) => ({ _row: i + 1, k0: r.g, k1: r.label, k2: r.target, k3: r.actual, k4: r.forecast, k5: r.achForecast ?? r.achActual, k6: r.status, k7: r.note || null })),
      truncated: false, totals: [],
    },
  };
}

/**
 * @param {{id:string, buffer:Buffer, filename:string, uploadedAt:string}[]} sources
 * @param {{mode:'sum'|'compare', name?:string}} opts
 */
export function mergeSources(sources, { mode = 'sum', name } = {}) {
  if (sources.length < 2) throw new Error('Pilih minimal 2 file untuk digabungkan.');
  const labels = makeLabels(sources.map((s) => s.filename));
  const parsed = sources.map((s, i) => {
    const tables = readWorkbook(s.buffer);
    for (const t of tables) { t.source = labels[i]; t._type = t.records.length ? classify(t) : 'empty'; }
    return { ...s, label: labels[i], tables, asOf: detectAsOf(tables, s.filename) };
  });
  // Ordering: by data date when all are ISO dates, else by upload time
  const allIso = parsed.every((p) => isoDay(p.asOf));
  const order = [...parsed].sort((a, b) => (allIso ? (a.asOf < b.asOf ? -1 : a.asOf > b.asOf ? 1 : 0) : 0) || (a.uploadedAt < b.uploadedAt ? -1 : 1));
  const rank = Object.fromEntries(order.map((p, i) => [p.label, i]));

  const mergeIssues = [];
  // Group same-structure tables (not KPI tables, which are consolidated at metric level)
  const groups = [];
  for (const p of parsed) for (const t of p.tables) {
    if (t._type === 'kpi') { groups.push([t]); continue; }
    const hs = headerSet(t);
    const g = groups.find((gr) => gr[0]._type !== 'kpi' && !gr.some((x) => x.source === t.source) &&
      ((norm(gr[0].name) === norm(t.name) && jaccard(headerSet(gr[0]), hs) >= 0.6) || jaccard(headerSet(gr[0]), hs) >= 0.9));
    if (g) g.push(t); else groups.push([t]);
  }
  const tables = [];
  for (const g of groups) {
    if (g.length === 1) {
      const t = g[0];
      t.name = `${t.source} › ${t.name}`;
      tables.push(t);
    } else if (['reference', 'empty'].includes(g[0]._type)) {
      const t = g[0];
      t.name = `${t.name} (sama di ${g.length} file)`;
      t.sources = g.map((x) => x.source);
      tables.push(t);
    } else {
      tables.push(stackTables(g, { mode, rank, issues: mergeIssues }));
    }
  }

  const ctx = { metrics: [] };
  const sheets = tables.map((t) => analyzeTable(t, ctx));
  // Per-file findings carry their file label so they are not merged into each other
  for (const s of sheets) if (s.source && s.analysis?.insights) for (const i of s.analysis.insights) i.title = `[${s.source}] ${i.title}`;

  // Pick each file's main KPI sheet → consolidation / comparison
  const entries = parsed.map((p) => {
    const sheet = sheets.find((s) => s.type === 'kpi' && s.source === p.label && s.analysis?.headline?.length);
    return sheet ? { label: p.label, asOf: p.asOf, rank: rank[p.label], sheet } : null;
  }).filter(Boolean);
  if (entries.length >= 2) {
    const analysis = mode === 'compare' ? consolidateCompare(entries, mergeIssues) : consolidateSum(entries, mergeIssues);
    sheets.unshift(consolidatedSheet(analysis, mergeIssues, mode));
  } else if (mergeIssues.length) {
    sheets[0].issues.push(...mergeIssues.map((i) => ({ ...i, sheet: i.sheet || 'Gabungan' })));
  }
  if (entries.length < parsed.length && entries.length) {
    const miss = parsed.filter((p) => !entries.some((e) => e.label === p.label)).map((p) => p.label);
    (sheets[0].issues).push({ severity: 'info', sheet: sheets[0].name, message: `File tanpa tabel target vs realisasi (tidak ikut konsolidasi KPI): ${miss.join(', ')}.` });
  }

  const entities = [...new Set(entries.map((e) => entityOfSheet(e.sheet)).filter(Boolean))];
  const autoTitle = () => {
    if (mode === 'compare' && entities.length === 1) return `${entities[0]} — perbandingan ${parsed.length} periode`;
    if (mode === 'sum' && entities.length >= 2) return `Konsolidasi ${entities.length > 4 ? `${entities.slice(0, 4).join(' + ')} + ${entities.length - 4} lainnya` : entities.join(' + ')}`;
    return `Gabungan ${parsed.length} file: ${sheets.find((x) => x.type === 'kpi' && x.source)?.title || fin.title}`;
  };
  const fin = finalizeDataset({ sheets, ctx, fallbackTitle: name || 'Gabungan' });
  const latestAsOf = allIso ? order.at(-1).asOf : parsed.map((p) => p.asOf).find(Boolean) || null;
  fin.summary.unshift(`Analisis gabungan ${parsed.length} file — mode ${MODE_LABEL[mode]}: ${order.map((p) => p.label).join('; ')}.`);
  return {
    ...fin,
    filename: name || autoTitle(),
    title: name || autoTitle(),
    asOf: latestAsOf,
    merged: {
      mode, modeLabel: MODE_LABEL[mode], customName: name || null,
      sources: order.map((p) => ({ id: p.id, filename: p.filename, label: p.label, asOf: p.asOf, uploadedAt: p.uploadedAt })),
    },
  };
}
