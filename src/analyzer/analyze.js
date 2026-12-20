// Analysis engine: classifies each table and turns it into executive-level information.
import { readWorkbook } from './parse.js';
import {
  fmtRp, fmtPct, fmtVal, fmtNum, fmtDateID, isNum, median, sum, norm, metricKey, DONE_RE, todayISO, nf,
} from './util.js';

const EXPLORER_ROW_CAP = 3000;

// ───────────────────────── helpers ─────────────────────────
const shortUnit = (u) => { const p = String(u || '').split(/\s*,\s*/).filter(Boolean); return p.length > 2 ? `${p[0]} +${p.length - 1} lokasi` : String(u || ''); };
const clean = (s) => String(s).replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
const colOf = (t, key) => t.columns.find((c) => c.key === key);
const val = (rec, key) => (key ? rec[key] : null);
const numOr = (v) => (isNum(v) ? v : null);
const LOWER_BETTER_RE = /\bbopo\b|biaya|beban|\bcost\b|expense|opex|dwell|waiting|turn ?round|downtime|keluhan|complain|piutang|overdue|\brugi\b|\bloss\b|rasio biaya|cost ratio|\bcir\b|\bnpl\b/;
const PCT_LABEL_RE = /%|persen|percent|\bbopo\b|margin|\broa\b|\broi\b|\broe\b|rasio|ratio|yield|utilisasi|occupancy/;
const IDR_LABEL_RE = /\brp\b|rupiah|\bidr\b|pendapatan|revenue|laba|profit|ebitda|biaya|beban|cost|income|penjualan|sales|omzet|kas|cash|aset|asset|capex|opex|nilai/;
const REVENUE_RE = /pendapatan|revenue|penjualan|sales|omzet/;
const PRIMARY_GROUP_RE = /regional|konsolidasi|consolidated|\btotal\b|korporat|corporate|\bgroup\b|holding|nasional|\ball\b|keseluruhan/;
const PLACEHOLDER_GROUP_RE = /^[\s.…\-–—_?]*$/;

function scaleFromLabel(label) {
  const h = norm(label);
  if (/rp ?miliar|rp ?milyar|\(rp ?m\)|\bmiliar\b|\bmilyar\b|\bbillion\b/.test(h)) return 1e9;
  if (/triliun|trillion/.test(h)) return 1e12;
  if (/\bjuta\b|\bjt\b|million/.test(h)) return 1e6;
  return 1;
}

/**
 * Resolve the effective multiplier for currency values. Many templates say "Rp M" (miliar) in
 * the header but store full Rupiah. If the magnitude says so, trust the numbers and flag it.
 */
function effectiveScale(declared, values, where, issues) {
  const med = median(values.filter((v) => v !== 0));
  if (declared > 1 && med != null && med >= 1e7) {
    issues.push({
      severity: 'warning',
      message: `${where}: satuan tertulis ${declared === 1e9 ? '"Rp miliar/Rp M"' : 'berskala'} tetapi nilai tersimpan dalam Rupiah penuh (median ${nf(med, 0)}). Sistem membaca sebagai Rupiah.`,
    });
    return 1;
  }
  return declared;
}

// ───────────────────────── classification ─────────────────────────
function filledRatio(t) {
  const cols = t.columns.filter((c) => c.role !== 'id' && c.key !== 'msrc' && c !== t.columns[0]);
  if (!cols.length || !t.records.length) return 0;
  let filled = 0;
  for (const r of t.records) for (const c of cols) if (r[c.key] != null) filled++;
  return filled / (cols.length * t.records.length);
}

function has(t, role) {
  const k = t.roles[role];
  return k && colOf(t, k)?.filled > 0;
}

function classify(t) {
  const R = t.roles;
  const labelKey = R.indicator || R.dims[0];
  const actualSeries = t.timeGroups.some((g) => g.role === 'actual' && g.cols.some((k) => colOf(t, k).filled));
  if (labelKey && has(t, 'target') && (has(t, 'actual') || has(t, 'forecast') || actualSeries)) return 'kpi';
  // Target-vs-actual template whose RKAP column is still empty: still a KPI table (realisasi only).
  if (labelKey && R.indicator && R.target && R.forecast && has(t, 'actual')) return 'kpi';
  if ((has(t, 'uplift') || has(t, 'weighted') || has(t, 'probability')) && (R.dims.length || R.indicator)) return 'pipeline';
  const dateCol = t.columns.find((c) => c.type === 'date' && c.distinct >= 3 && !['deadline'].includes(c.role));
  const numericCols = t.columns.filter((c) => c.type === 'number' && !['id', 'probability', 'progress'].includes(c.role) && c.filled);
  if (dateCol && numericCols.length) return 'timeseries';
  if (R.status || R.pic || R.deadline || (R.id && t.columns.length >= 5 && numericCols.length <= 1)) return 'tracker';
  const textCols = t.columns.filter((c) => c.type === 'text');
  if (!numericCols.length && textCols.some((c) => c.avgLen > 60)) return 'reference';
  if (numericCols.length) return 'generic';
  return 'reference';
}

// ───────────────────────── KPI tables ─────────────────────────
function rowUnit(label, col) {
  const l = norm(label);
  if (PCT_LABEL_RE.test(l)) return 'pct';
  if (IDR_LABEL_RE.test(l)) return 'idr';
  return col?.unit || 'num';
}

function statusFor({ unit, lowerBetter, target, base }) {
  if (!isNum(target) || !isNum(base)) return 'BELUM DIISI';
  if (unit === 'pct') {
    const diff = lowerBetter ? target - base : base - target;
    return diff >= 0 ? 'ON TRACK' : diff >= -1 ? 'WASPADA' : 'GAP';
  }
  if (target === 0) return base >= 0 ? 'ON TRACK' : 'GAP';
  const ach = lowerBetter ? (target / base) * 100 : (base / target) * 100;
  return ach >= 100 ? 'ON TRACK' : ach >= 95 ? 'WASPADA' : 'GAP';
}

const achievement = (unit, lowerBetter, target, v) => {
  if (!isNum(target) || !isNum(v) || target === 0 || v === 0) return null;
  return lowerBetter ? (target / v) * 100 : (v / Math.abs(target)) * 100 * Math.sign(target);
};

function analyzeKPI(t, ctx) {
  const R = t.roles;
  const labelKey = R.indicator || R.dims.find((k) => k !== R.dims[0]) || R.dims[0];
  const dimCandidates = R.dims.filter((k) => k !== labelKey);
  // group column = leftmost dimension with ≥2 values (e.g. Area); category = another low-cardinality dim
  // A real unit column repeats indicators across its values (Unit A: Pendapatan, Unit B: Pendapatan…).
  // If every indicator occurs under only one value, the column is a category (e.g. "Area Monitoring").
  const repeatsIndicators = (k) => {
    const seen = new Map();
    for (const r of t.records) {
      const ind = metricKey(String(val(r, labelKey) ?? ''));
      const g = String(val(r, k) ?? '');
      if (!ind) continue;
      if (seen.has(ind) && seen.get(ind) !== g) return true;
      seen.set(ind, g);
    }
    return false;
  };
  const CATEGORY_HDR_RE = /area monitoring|kategori|category|aspek|perspektif|perspective|dimensi|pilar|pillar|jenis|kelompok|bidang|klasifikasi/;
  const isUnitColumn = (k) => {
    if (repeatsIndicators(k)) return true;
    const h = norm(colOf(t, k).name);
    if (CATEGORY_HDR_RE.test(h)) return false;
    return true; // ambiguous header with unique indicators: keep treating it as units
  };
  const groupKey = dimCandidates.find((k) => colOf(t, k).distinct >= 2 && (colOf(t, k).filledDown || colOf(t, k).distinct < t.records.length) && isUnitColumn(k));
  const categoryKey = dimCandidates.find((k) => k !== groupKey && colOf(t, k).distinct >= 2 && colOf(t, k).distinct <= 12);
  const actualGroups = t.timeGroups.filter((g) => g.role === 'actual');
  const directionKey = R.direction;
  const noteKey = R.notes[0];

  // Currency scale (single decision per table, based on currency-looking rows)
  const idrVals = [];
  for (const r of t.records) {
    const label = String(val(r, labelKey) ?? '');
    if (rowUnit(label, colOf(t, R.target)) === 'idr') idrVals.push(numOr(val(r, R.target)), numOr(val(r, R.actual)), numOr(val(r, R.forecast)));
  }
  const declared = Math.max(
    scaleFromLabel(t.records.map((r) => String(val(r, labelKey) ?? '')).join(' ')),
    colOf(t, R.target)?.declaredScale || 1,
  );
  const scale = effectiveScale(declared, idrVals, `Sheet "${t.name}"`, t.issues);

  const rows = [];
  const autoStatusOnEmpty = [];
  for (const r of t.records) {
    const label = val(r, labelKey);
    if (!label) continue;
    const group = groupKey ? String(val(r, groupKey) ?? '') : '';
    const unit = rowUnit(String(label), colOf(t, R.target));
    const dirTxt = norm(val(r, directionKey) || '');
    const lowerBetter = dirTxt ? /rendah|lower|turun|min|kecil/.test(dirTxt) : LOWER_BETTER_RE.test(norm(label));
    const mult = unit === 'idr' ? scale : 1;
    const m = (v) => (isNum(v) ? v * mult : null);
    // Actual: explicit column; else the latest filled period column.
    let series = [];
    for (const g of actualGroups) for (const k of g.cols) {
      const v = numOr(r[k]);
      if (v != null) series.push({ date: colOf(t, k).ts.iso, label: colOf(t, k).ts.matched, v: v * mult });
    }
    series.sort((a, b) => (a.date < b.date ? -1 : 1));
    series = series.filter((p, i) => !i || p.date !== series[i - 1].date);
    let actual = m(numOr(val(r, R.actual)));
    const tsPlaceholders = actualGroups.some((g) => g.cols.some((k) => r._ph.includes(k)));
    if (actual == null && series.length) actual = series[series.length - 1].v;
    if (actual === 0 && !series.length && (tsPlaceholders || actualGroups.length)) actual = null; // SUM of empty cells
    let forecast = m(numOr(val(r, R.forecast)));
    const target = m(numOr(val(r, R.target)));
    if (forecast === 0 && (actual == null || actual === 0) && target) forecast = null; // unfilled projection
    const base = forecast ?? actual;
    const status = statusFor({ unit, lowerBetter, target, base });
    const sheetStatus = R.status ? val(r, R.status) : null;
    if (sheetStatus && status === 'BELUM DIISI' && /on track|gap|at risk/i.test(sheetStatus)) autoStatusOnEmpty.push(`${group ? group + ' – ' : ''}${label}`);
    const gapF = isNum(target) && isNum(base) ? (lowerBetter ? target - base : base - target) : null;
    rows.push({
      group, category: categoryKey ? val(r, categoryKey) : null, label: clean(label) || String(label), rawLabel: String(label), unit, lowerBetter,
      target, actual, forecast, gap: gapF,
      achActual: unit === 'pct' ? null : achievement(unit, lowerBetter, target, actual),
      achForecast: unit === 'pct' ? null : achievement(unit, lowerBetter, target, forecast),
      status, sheetStatus, note: noteKey ? val(r, noteKey) : null, series, row: r._row,
    });
  }

  // Groups
  const groupNames = [...new Set(rows.map((r) => r.group))];
  const groups = groupNames.map((name) => {
    const gr = rows.filter((r) => r.group === name);
    return {
      name: name || t.name,
      placeholder: !!groupKey && PLACEHOLDER_GROUP_RE.test(name),
      rows: gr,
      filled: gr.filter((r) => r.status !== 'BELUM DIISI').length,
      actualFilled: gr.filter((r) => isNum(r.actual) && r.actual !== 0).length,
    };
  });
  const real = groups.filter((g) => !g.placeholder);
  let primary = real.find((g) => PRIMARY_GROUP_RE.test(norm(g.name)));
  if (!primary) primary = real.length === 1 ? real[0] : null;
  if (!primary && real.length) {
    // Several peer units, no consolidated row: aggregate currency indicators across units.
    primary = aggregateGroups(real);
  }
  if (primary) primary.primary = true;

  // Copies of the template / consolidated values pasted into units
  const sig = (g) => g.rows.filter((r) => isNum(r.target)).map((r) => `${metricKey(r.label)}:${r.target}:${r.forecast ?? ''}`).sort().join('|');
  const sigCount = {};
  for (const g of real) if (g !== primary) { const s = sig(g); if (s) sigCount[s] = (sigCount[s] || 0) + 1; }
  for (const g of real) {
    if (g === primary || g.aggregated) continue;
    const s = sig(g);
    const sameAsPrimary = primary && !primary.aggregated && g.rows.some((r) => {
      const p = primary.rows.find((x) => metricKey(x.label) === metricKey(r.label));
      return p && isNum(p.target) && p.target === r.target && p.target !== 0;
    });
    g.suspect = (s && sigCount[s] >= 2) || sameAsPrimary;
    g.noActual = g.rows.some((r) => isNum(r.target)) && g.actualFilled === 0;
  }
  const suspects = real.filter((g) => g.suspect);
  const noActual = real.filter((g) => g.noActual && g !== primary);
  const placeholders = groups.filter((g) => g.placeholder);

  if (suspects.length >= 2) {
    t.issues.push({
      severity: 'critical',
      message: `${suspects.length} unit (${suspects.slice(0, 5).map((g) => g.name).join(', ')}${suspects.length > 5 ? ', …' : ''}) memiliki RKAP/proyeksi identik satu sama lain atau dengan angka konsolidasi — kemungkinan salinan template, bukan data unit.`,
    });
  }
  if (placeholders.length) t.issues.push({ severity: 'info', message: `${placeholders.length} blok unit masih bernama placeholder ("..."), diabaikan dari analisis.` });
  if (autoStatusOnEmpty.length) {
    t.issues.push({ severity: 'warning', message: `${autoStatusOnEmpty.length} baris memiliki status otomatis (ON TRACK/GAP) padahal realisasi/proyeksi belum diisi — status tersebut tidak valid.` });
  }

  // Status-mismatch between file and recomputation (only where data exists)
  const mism = rows.filter((r) => r.sheetStatus && r.status !== 'BELUM DIISI' && !/belum/i.test(r.sheetStatus) &&
    norm(r.sheetStatus).replace('waspada', 'at risk') !== norm(r.status) && !(r.status === 'WASPADA' && /at risk/i.test(r.sheetStatus)));
  if (mism.length && mism.length <= rows.length) {
    for (const r of mism.slice(0, 5)) {
      t.issues.push({ severity: 'warning', message: `Status di file "${r.sheetStatus}" untuk ${r.group ? r.group + ' – ' : ''}${r.label}, hasil hitung ulang: ${r.status}.` });
    }
  }

  // Matrix: units × indicators
  const indicatorOrder = [...new Set(rows.map((r) => metricKey(r.label)))];
  const indicatorLabel = Object.fromEntries(rows.map((r) => [metricKey(r.label), r.label]));
  const matrix = {
    indicators: indicatorOrder.map((k) => ({ key: k, label: indicatorLabel[k] })),
    groups: real.filter((g) => !g.aggregated).map((g) => ({
      name: g.name, primary: !!g.primary, suspect: !!g.suspect, noActual: !!g.noActual,
      cells: indicatorOrder.map((k) => {
        const r = g.rows.find((x) => metricKey(x.label) === k);
        return r ? { status: g.suspect && r.status !== 'BELUM DIISI' ? 'DIRAGUKAN' : r.status, ach: r.achForecast ?? r.achActual, unit: r.unit, base: r.forecast ?? r.actual, target: r.target } : null;
      }),
    })),
  };

  const headlineRows = (primary || real[0] || { rows: [] }).rows;
  const insights = kpiInsights(t, headlineRows, { real, primary, suspects, noActual });
  ctx.metrics.push(...headlineRows.map((r) => ({ sheet: t.name, source: t.source, ...r })));
  if (!primary || primary.aggregated) ctx.metrics.push(...rows.filter((r) => !r.group).map((r) => ({ sheet: t.name, source: t.source, ...r })));

  return {
    type: 'kpi',
    groupLabel: groupKey ? colOf(t, groupKey).name : null,
    primaryName: primary?.name || null,
    primaryAggregated: !!primary?.aggregated,
    headline: headlineRows,
    groups: real.filter((g) => !g.aggregated).map((g) => ({ name: g.name, primary: !!g.primary, suspect: !!g.suspect, noActual: !!g.noActual, rows: g.rows })),
    matrix,
    statusCounts: countBy(headlineRows, (r) => r.status),
    coverage: { units: real.filter((g) => g !== primary).length, withActual: real.filter((g) => g !== primary && !g.noActual && !g.suspect && g.filled > 0).length, placeholders: placeholders.length },
    insights,
  };
}

function aggregateGroups(groups) {
  const byKey = new Map();
  for (const g of groups) for (const r of g.rows) {
    if (r.unit !== 'idr') continue;
    const k = metricKey(r.label);
    const a = byKey.get(k) || { ...r, group: 'Total (agregasi)', target: 0, actual: 0, forecast: 0, series: [], _n: 0, _f: 0, _a: 0 };
    if (isNum(r.target)) a.target += r.target;
    if (isNum(r.actual)) { a.actual += r.actual; a._a++; }
    if (isNum(r.forecast)) { a.forecast += r.forecast; a._f++; }
    a._n++;
    byKey.set(k, a);
  }
  const rows = [...byKey.values()].map((a) => {
    const actual = a._a ? a.actual : null;
    const forecast = a._f ? a.forecast : null;
    const base = forecast ?? actual;
    return {
      ...a, actual, forecast, gap: isNum(base) ? (a.lowerBetter ? a.target - base : base - a.target) : null,
      achActual: achievement('idr', a.lowerBetter, a.target, actual), achForecast: achievement('idr', a.lowerBetter, a.target, forecast),
      status: statusFor({ unit: 'idr', lowerBetter: a.lowerBetter, target: a.target, base }), sheetStatus: null,
    };
  });
  return { name: 'Total (agregasi unit)', rows, aggregated: true, filled: rows.length };
}

function kpiInsights(t, rows, { real, primary, suspects, noActual }) {
  const out = [];
  const scope = primary ? primary.name : t.name;
  for (const r of rows) {
    const base = r.forecast ?? r.actual;
    const basis = r.forecast != null ? 'proyeksi' : 'realisasi';
    if (r.status === 'BELUM DIISI') continue;
    if (r.unit === 'pct') {
      const txt = `${r.label}: ${basis} ${fmtPct(base, 2)} vs RKAP ${fmtPct(r.target, 2)} (${r.lowerBetter ? 'lebih rendah lebih baik' : 'lebih tinggi lebih baik'}).`;
      if (r.status === 'GAP') out.push(ins('critical', 'Kinerja', `${r.label} di bawah target`, txt, t.name));
      else if (r.status === 'WASPADA') out.push(ins('warning', 'Kinerja', `${r.label} mendekati batas target`, txt, t.name));
      // trajectory: projection vs. current actual for ratios
      if (isNum(r.actual) && isNum(r.forecast)) {
        const delta = r.forecast - r.actual;
        const worse = r.lowerBetter ? delta > 0 : delta < 0;
        if (worse && Math.abs(delta) >= 0.5) {
          const buffer = r.lowerBetter ? r.target - r.forecast : r.forecast - r.target;
          out.push(ins('warning', 'Kinerja', `${r.label} diproyeksikan memburuk`,
            `${r.label} bergerak dari ${fmtPct(r.actual, 2)} (realisasi) ke ${fmtPct(r.forecast, 2)} (proyeksi akhir periode)` +
            (buffer >= 0 ? `; ruang terhadap RKAP tinggal ${nf(buffer, 2)} poin.` : `; melewati RKAP sebesar ${nf(-buffer, 2)} poin.`), t.name,
            { metric: r.label }));
        }
      }
    } else {
      const ach = r.achForecast ?? r.achActual;
      const txt = `${r.label} (${scope}): ${basis} ${fmtVal(base, r.unit)} vs RKAP ${fmtVal(r.target, r.unit)} — capaian ${fmtPct(ach)}; selisih ${fmtVal(r.gap, r.unit)}.`;
      if (r.status === 'GAP') out.push(ins('critical', 'Kinerja', r.lowerBetter ? `${r.label} melampaui batas RKAP` : `${r.label} di bawah RKAP`, txt, t.name, { metric: r.label }));
      else if (r.status === 'WASPADA') out.push(ins('warning', 'Kinerja', r.lowerBetter ? `${r.label} mendekati batas RKAP` : `${r.label} berisiko tidak mencapai RKAP`, txt, t.name, { metric: r.label }));
      else out.push(ins('positive', 'Kinerja', r.lowerBetter ? `${r.label} terkendali di bawah RKAP` : `${r.label} melampaui RKAP (${fmtPct(ach)})`, txt, t.name, { metric: r.label, ach }));
      // Projection lower than actual already booked → implies loss in remaining period
      if (isNum(r.actual) && isNum(r.forecast) && r.actual > 0 && r.forecast < r.actual * 0.9995) {
        out.push(ins('warning', 'Kinerja', `Proyeksi ${r.label} lebih rendah dari realisasi berjalan`,
          `Realisasi ${fmtVal(r.actual, r.unit)} sudah melebihi proyeksi akhir periode ${fmtVal(r.forecast, r.unit)}. ` +
          `Artinya sisa periode diasumsikan ${r.lowerBetter ? 'membaik' : 'negatif'} sebesar ${fmtVal(Math.abs(r.forecast - r.actual), r.unit)} — asumsi proyeksi perlu divalidasi.`, t.name, { metric: r.label, implied: r.forecast - r.actual }));
      }
      // Already beyond full-year target with actuals alone
      if (isNum(r.actual) && isNum(r.target) && r.target > 0 && !r.lowerBetter && r.actual >= r.target * 1.005 && r.achActual) {
        out.push(ins('positive', 'Kinerja', `${r.label}: target setahun sudah terlampaui`, `Realisasi berjalan ${fmtVal(r.actual, r.unit)} = ${fmtPct(r.achActual)} RKAP setahun.`, t.name, { metric: r.label }));
      }
    }
  }
  // Profit grows faster/slower than revenue → margin signal
  const rev = rows.find((r) => REVENUE_RE.test(norm(r.label)) && r.unit === 'idr');
  const profit = rows.find((r) => /laba bersih|net profit|net income/.test(norm(r.label))) || rows.find((r) => /laba|profit/.test(norm(r.label)));
  if (rev && profit && rev.achForecast && profit.achForecast) {
    const d = profit.achForecast - rev.achForecast;
    if (Math.abs(d) >= 5) {
      out.push(ins(d > 0 ? 'positive' : 'warning', 'Kinerja', d > 0 ? 'Leverage laba positif' : 'Pertumbuhan laba tertinggal dari pendapatan',
        `Capaian ${profit.label} ${fmtPct(profit.achForecast)} vs ${rev.label} ${fmtPct(rev.achForecast)} terhadap RKAP` +
        (d > 0 ? ' — efisiensi biaya mengalir ke laba.' : ' — tekanan biaya menggerus margin.'), t.name));
    }
  }
  const units = real.filter((g) => g !== primary);
  if (units.length >= 2) {
    const valid = units.filter((g) => !g.suspect && !g.noActual && g.filled > 0);
    const empty = units.filter((g) => !g.filled);
    if (valid.length < units.length) {
      out.push(ins(valid.length === 0 ? 'critical' : 'warning', 'Tata Kelola',
        `Data per unit belum dapat dipakai (${valid.length}/${units.length} unit valid)`,
        `${empty.length ? empty.length + ' unit belum mengisi data sama sekali (' + empty.map((g) => g.name).join(', ') + '); ' : ''}${noActual.length} unit belum mengisi realisasi; ${suspects.length} unit berisi angka salinan template. Kinerja per cabang belum dapat dibandingkan — keputusan per unit berisiko berbasis data yang salah.`, t.name));
    }
    // Ranking among valid units
    if (valid.length >= 2) {
      const scored = valid.map((g) => {
        const r = g.rows.find((x) => REVENUE_RE.test(norm(x.label))) || g.rows.find((x) => x.unit === 'idr');
        return { g, ach: r?.achForecast ?? r?.achActual };
      }).filter((x) => isNum(x.ach)).sort((a, b) => b.ach - a.ach);
      if (scored.length >= 2) {
        out.push(ins('info', 'Kinerja', 'Peringkat capaian unit',
          `Tertinggi: ${scored[0].g.name} (${fmtPct(scored[0].ach)}). Terendah: ${scored.at(-1).g.name} (${fmtPct(scored.at(-1).ach)}).`, t.name));
      }
    }
  }
  const empty = rows.filter((r) => r.status === 'BELUM DIISI').map((r) => r.label);
  if (empty.length) out.push(ins('info', 'Kualitas Data', `${empty.length} indikator belum diisi`, `${empty.join(', ')} belum memiliki angka RKAP/realisasi untuk ${scope}.`, t.name));
  return out;
}

// ───────────────────────── Pipeline / initiatives ─────────────────────────
function stageOf(prob, note, actual) {
  const n = norm(note || '');
  if (isNum(prob) && prob > 100.5) return prob > 300 ? 'anomali' : 'melampaui';
  if (isNum(prob) && prob >= 99.5) return 'tercapai';
  if (isNum(prob) && prob > 0) return 'berjalan';
  if (isNum(actual) && actual > 0) return 'berjalan';
  if (/2027|tahun depan|next year|ditunda|postpone|bergeser/.test(n)) return 'bergeser';
  if (/negosiasi|proses|investasi|menunggu|usulan|perbaikan|belum|pending|tender|kajian/.test(n)) return 'tertahan';
  if (/tidak|batal|gagal|cancel|tetap dilaksanakan di/.test(n)) return 'tidak terealisasi';
  if (isNum(prob) && prob === 0) return 'tertahan';
  return 'tanpa data';
}

const STAGE_LABEL = {
  melampaui: 'Melampaui target', tercapai: 'Tercapai', berjalan: 'Berjalan', tertahan: 'Tertahan',
  bergeser: 'Bergeser ke periode depan', 'tidak terealisasi': 'Tidak terealisasi', 'tanpa data': 'Belum ada data progres', anomali: 'Data anomali',
};

function analyzePipeline(t) {
  const R = t.roles;
  const valueKey = [R.uplift, R.target, R.weighted].find((k) => k && colOf(t, k).filled);
  const dims = R.dims.map((k) => colOf(t, k)).filter((c) => c.filled);
  const labelCol = [...dims].sort((a, b) => b.avgLen - a.avgLen)[0] || colOf(t, R.indicator);
  const unitCol = dims.find((c) => c !== labelCol);
  const noteKey = R.notes.find((k) => colOf(t, k).filled) || R.notes[0];
  const declared = colOf(t, valueKey)?.declaredScale || 1;
  const rawVals = t.records.map((r) => numOr(r[valueKey]));
  const scale = effectiveScale(declared, rawVals, `Sheet "${t.name}" kolom "${colOf(t, valueKey)?.name}"`, t.issues);
  const items = [];
  for (const r of t.records) {
    const value = numOr(r[valueKey]);
    if (!isNum(value) || value === 0) continue;
    const prob = R.probability ? numOr(r[R.probability]) : null;
    const actualRaw = R.actual ? numOr(r[R.actual]) : null;
    const weightedFile = R.weighted ? numOr(r[R.weighted]) : null;
    const note = noteKey ? r[noteKey] : null;
    const stage = stageOf(prob, note, actualRaw);
    const v = value * scale;
    items.push({
      label: String(r[labelCol?.key] ?? `Baris ${r._row}`), unit: unitCol ? shortUnit(r[unitCol.key]) : '', unitFull: unitCol ? String(r[unitCol.key] ?? '') : '',
      value: v, prob, weightedFile: isNum(weightedFile) ? weightedFile * scale : null,
      weighted: isNum(prob) ? (v * Math.min(Math.max(prob, 0), 100)) / 100 : null,
      actual: isNum(actualRaw) ? actualRaw * scale : null, status: R.status ? r[R.status] : null, note, stage,
      pic: R.pic ? r[R.pic] : null, row: r._row, source: r.msrc ?? null,
    });
  }
  const nm = (i) => `${i.label}${i.unit && !i.label.includes(i.unit) ? ` (${i.unit})` : ''}${i.source ? ` [${i.source}]` : ''}`;
  const total = sum(items.map((i) => i.value));
  const weighted = sum(items.map((i) => i.weighted));
  const weightedFile = sum(items.map((i) => i.weightedFile));
  const actual = sum(items.map((i) => i.actual));
  const byStage = {};
  for (const i of items) {
    const s = (byStage[i.stage] ||= { stage: i.stage, label: STAGE_LABEL[i.stage], count: 0, value: 0 });
    s.count++; s.value += i.value;
  }
  const byUnit = {};
  for (const i of items) {
    const k = i.unit || i.label;
    const u = (byUnit[k] ||= { name: k, value: 0, weighted: 0, count: 0 });
    u.value += i.value; u.weighted += i.weighted || 0; u.count++;
  }
  const units = Object.values(byUnit).sort((a, b) => b.value - a.value);
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const top3 = sum(sorted.slice(0, 3).map((i) => i.value));
  const out = [];
  const name = colOf(t, valueKey)?.name || 'nilai';
  out.push(ins('info', 'Pipeline', `Pipeline ${t.title.toLowerCase().includes('uplift') ? 'revenue uplift' : 'inisiatif'}: ${fmtRp(total)} dari ${items.length} inisiatif`,
    `Total ${name} ${fmtRp(total)}. Nilai tertimbang wajar (probabilitas dibatasi 100%) ${fmtRp(weighted)} = ${fmtPct(total ? (weighted / total) * 100 : null)} dari target.` +
    (actual ? ` Realisasi tercatat ${fmtRp(actual)}.` : ''), t.name, { total, weighted }));
  const anomalies = items.filter((i) => i.stage === 'anomali');
  if (anomalies.length) {
    for (const a of anomalies) {
      t.issues.push({ severity: 'critical', message: `Probabilitas/realisasi ${nf(a.prob, 2)}% pada "${a.unit ? a.unit + ' – ' : ''}${a.label}" tidak wajar (baris ${a.row}).` });
    }
    if (weightedFile && Math.abs(weightedFile - weighted) / Math.max(weighted, 1) > 0.2) {
      out.push(ins('critical', 'Kualitas Data', 'Nilai tertimbang di file menggelembung',
        `Nilai tertimbang di file ${fmtRp(weightedFile)} vs hitung ulang (probabilitas maks. 100%) ${fmtRp(weighted)}. Penyebab: ${anomalies.map((a) => `${nm(a)} ${nf(a.prob, 0)}%`).join(', ')}.`, t.name));
    }
  }
  const stalled = items.filter((i) => ['tertahan', 'bergeser', 'tidak terealisasi'].includes(i.stage));
  if (stalled.length) {
    out.push(ins('warning', 'Pipeline', `${stalled.length} inisiatif tertahan senilai ${fmtRp(sum(stalled.map((i) => i.value)))}`,
      stalled.slice(0, 6).map((i) => `${nm(i)}: ${i.note || STAGE_LABEL[i.stage]}`).join('; ') + (stalled.length > 6 ? '; …' : '.'), t.name));
  }
  const nodata = items.filter((i) => i.stage === 'tanpa data');
  if (nodata.length) {
    const v = sum(nodata.map((i) => i.value));
    out.push(ins(v / total > 0.3 ? 'critical' : 'warning', 'Pipeline', `${fmtRp(v)} (${fmtPct((v / total) * 100, 0)}) pipeline belum memiliki data progres`,
      `${nodata.map((i) => `${nm(i)} (${fmtRp(i.value)})`).join(', ')} — belum ada probabilitas, realisasi, maupun catatan.`, t.name, { value: v }));
  }
  if (sorted.length >= 4 && sorted[0].value / total > 0.3) {
    out.push(ins('warning', 'Pipeline', 'Konsentrasi pipeline tinggi',
      `${nm(sorted[0])} menyumbang ${fmtPct((sorted[0].value / total) * 100, 0)} (${fmtRp(sorted[0].value)}); 3 inisiatif teratas = ${fmtPct((top3 / total) * 100, 0)} pipeline.`, t.name));
  }
  const over = items.filter((i) => i.stage === 'melampaui');
  if (over.length) {
    out.push(ins('positive', 'Pipeline', `${over.length} inisiatif melampaui target`, over.map((i) => `${nm(i)} ${fmtPct(i.prob, 0)}`).join(', ') + '.', t.name));
  }
  if (R.actual && colOf(t, R.actual).filled && items.every((i) => !i.actual) && items.some((i) => isNum(i.prob) && i.prob > 0)) {
    t.issues.push({ severity: 'warning', message: `Kolom "${colOf(t, R.actual).name}" bernilai 0 di semua baris, padahal probabilitas/capaian sudah terisi.` });
  }
  return {
    type: 'pipeline', valueLabel: name, total, weighted, weightedFile, actual, items: sorted,
    byStage: Object.values(byStage).sort((a, b) => b.value - a.value), byUnit: units, insights: out,
  };
}

// ───────────────────────── Trackers (actions, initiatives, calendars) ─────────────────────────
function analyzeTracker(t) {
  const R = t.roles;
  const firstCol = t.columns[0];
  const labelCol = colOf(t, R.indicator) || colOf(t, R.dims[0]) || t.columns.find((c) => c.type === 'text' && c.role !== 'id') || firstCol;
  const contentCols = t.columns.filter((c) => c !== firstCol && c !== labelCol && c.role !== 'id' && c.key !== 'msrc');
  const filledRecs = t.records.filter((r) => contentCols.some((c) => r[c.key] != null));
  const template = t.records.length > 0 && filledRecs.length / t.records.length < 0.1;
  const statusKey = R.status;
  const dateKey = R.deadline || R.date;
  const today = todayISO();
  const items = t.records.map((r) => {
    const status = statusKey ? r[statusKey] : null;
    const due = dateKey && typeof r[dateKey] === 'string' && /^\d{4}-\d{2}/.test(r[dateKey]) ? r[dateKey] : null;
    const done = status && DONE_RE.test(String(status).trim());
    return {
      id: R.id ? r[R.id] : null, label: String(r[labelCol.key] ?? ''), status, due, done,
      overdue: !!(due && due < today && !done && status != null), pic: R.pic ? r[R.pic] : null,
      progress: R.progress ? r[R.progress] : null, filled: contentCols.some((c) => r[c.key] != null), row: r._row,
    };
  });
  const statusCounts = countBy(items.filter((i) => i.status), (i) => String(i.status));
  const overdue = items.filter((i) => i.overdue);
  const upcoming = items.filter((i) => i.due && i.due >= today && !i.done).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
  const out = [];
  if (template) {
    out.push(ins('warning', 'Tata Kelola', `${t.title}: ${t.records.length} baris, ${filledRecs.length} terisi`,
      `Template belum diisi — ${R.pic ? 'PIC, ' : ''}${R.status ? 'status, ' : ''}${R.deadline ? 'tenggat, ' : ''}dan detail tindak lanjut kosong. ` +
      (items.some((i) => i.label && i.label.length > 3) ? `Item terdaftar: ${items.filter((i) => i.label).slice(0, 6).map((i) => i.label.trim()).join(', ')}${items.length > 6 ? ', …' : ''}.` : ''), t.name));
  } else {
    if (overdue.length) {
      out.push(ins(overdue.length / items.length > 0.3 ? 'critical' : 'warning', 'Tata Kelola', `${overdue.length} dari ${items.length} item lewat tenggat`,
        `${overdue.slice(0, 6).map((i) => `${i.id || i.label} (${fmtDateID(i.due)}, status "${i.status}")`).join('; ')}${overdue.length > 6 ? '; …' : ''}.`, t.name));
    }
    if (R.pic) {
      const noPic = items.filter((i) => i.filled && !i.pic).length;
      if (noPic) out.push(ins('warning', 'Tata Kelola', `${noPic} item tanpa PIC`, `Item tanpa penanggung jawab tidak dapat dieskalasi.`, t.name));
    }
    if (upcoming) out.push(ins('info', 'Tata Kelola', `Jadwal berikutnya: ${upcoming.id || upcoming.label} – ${fmtDateID(upcoming.due)}`, `${Object.entries(statusCounts).map(([k, v]) => `${k}: ${v}`).join(', ')}.`, t.name));
  }
  return { type: 'tracker', template, total: items.length, filled: filledRecs.length, statusCounts, overdue: overdue.length, items, insights: out };
}

// ───────────────────────── Long time-series & generic tables ─────────────────────────
function analyzeTimeseries(t) {
  const dateCol = t.columns.find((c) => c.type === 'date' && c.distinct >= 3 && c.role !== 'deadline');
  const nums = t.columns.filter((c) => c.type === 'number' && !['id', 'probability', 'progress'].includes(c.role) && c.filled);
  // Scenario column (Actual / RKAP / Budget…) → pivot
  const scen = t.columns.find((c) => c.type === 'text' && c.distinct <= 6 && t.records.some((r) => /actual|realisasi|aktual/i.test(r[c.key] || '')) && t.records.some((r) => /rkap|target|budget|plan|rencana/i.test(r[c.key] || '')));
  const period = (d) => (t.records.length / dateCol.distinct > 0 && dateCol.distinct > 60 ? d.slice(0, 7) : d);
  const measures = nums.slice(0, 3);
  const mult = Object.fromEntries(measures.map((m) => [m.key, m.unit === 'idr' ? effectiveScale(m.declaredScale || 1, t.records.map((r) => r[m.key]), `Sheet "${t.name}" kolom "${m.name}"`, t.issues) : 1]));
  const map = new Map();
  for (const r of t.records) {
    const d = r[dateCol.key];
    if (!d) continue;
    const p = period(d);
    const e = map.get(p) || { period: p };
    for (const m of measures) {
      const k = scen ? `${m.key}|${/actual|realisasi|aktual/i.test(r[scen.key] || '') ? 'Realisasi' : /rkap|target|budget|plan|rencana/i.test(r[scen.key] || '') ? 'Target' : r[scen.key]}` : m.key;
      if (isNum(r[m.key])) e[k] = (e[k] || 0) + r[m.key] * mult[m.key];
    }
    map.set(p, e);
  }
  const points = [...map.values()].sort((a, b) => (a.period < b.period ? -1 : 1));
  const series = [];
  for (const m of measures) {
    const keys = scen ? [...new Set(points.flatMap((p) => Object.keys(p).filter((k) => k.startsWith(m.key + '|'))))] : [m.key];
    for (const k of keys) series.push({ key: k, label: scen ? `${m.name} – ${k.split('|')[1]}` : m.name, unit: m.unit });
  }
  const out = [];
  for (const s of series.filter((x) => !/– Target$/.test(x.label)).slice(0, 4)) {
    const vals = points.map((p) => p[s.key]).filter(isNum);
    if (vals.length < 2) continue;
    const last = vals.at(-1), prev = vals.at(-2), first = vals[0];
    const ch = prev ? ((last - prev) / Math.abs(prev)) * 100 : null;
    const tot = first ? ((last - first) / Math.abs(first)) * 100 : null;
    out.push(ins(ch != null && ch < -5 ? 'warning' : ch != null && ch > 5 ? 'positive' : 'info', 'Tren',
      `${s.label}: ${ch == null ? '' : (ch >= 0 ? '+' : '') + nf(ch, 1) + '% periode terakhir'}`,
      `Periode terakhir ${fmtVal(last, s.unit)} vs sebelumnya ${fmtVal(prev, s.unit)}; sejak awal ${tot == null ? '–' : (tot >= 0 ? '+' : '') + nf(tot, 1) + '%'}.`, t.name));
  }
  // Scenario pivot (Actual vs RKAP): cumulative achievement overall and per dimension (e.g. terminal)
  const ach = [];
  const dimCol = scen ? t.columns.find((c) => c.type === 'text' && c !== scen && c.distinct >= 2 && c.distinct <= 60) : null;
  if (scen) {
    const isA = (r) => /actual|realisasi|aktual/i.test(r[scen.key] || '');
    const isT = (r) => /rkap|target|budget|plan|rencana/i.test(r[scen.key] || '');
    const periodsWithActual = new Set(t.records.filter(isA).map((r) => r[dateCol.key]));
    for (const m of measures) {
      const lb = LOWER_BETTER_RE.test(norm(m.name));
      const calc = (recs) => {
        const a = sum(recs.filter(isA).map((r) => r[m.key])) * mult[m.key];
        const tg = sum(recs.filter((r) => isT(r) && periodsWithActual.has(r[dateCol.key])).map((r) => r[m.key])) * mult[m.key];
        return { actual: a, target: tg, ach: tg ? (lb ? tg / a : a / tg) * 100 : null };
      };
      const total = calc(t.records);
      const byDim = dimCol ? [...new Set(t.records.map((r) => r[dimCol.key]).filter(Boolean))].map((d) => ({ name: d, ...calc(t.records.filter((r) => r[dimCol.key] === d)) })).filter((x) => isNum(x.ach)).sort((a, b) => a.ach - b.ach) : [];
      ach.push({ measure: m.name, unit: m.unit, lowerBetter: lb, ...total, byDim });
      if (!isNum(total.ach)) continue;
      const sev = m.unit === 'pct' ? 'info' : total.ach >= 100 ? 'positive' : total.ach >= 95 ? 'warning' : 'critical';
      if (m.unit !== 'pct') out.push(ins(sev, 'Kinerja', `${m.name}: capaian kumulatif ${fmtPct(total.ach)} terhadap target`,
        `Realisasi ${fmtVal(total.actual, m.unit)} vs target ${fmtVal(total.target, m.unit)} untuk periode yang sudah berjalan.` +
        (byDim.length >= 2 ? ` Terendah: ${byDim[0].name} (${fmtPct(byDim[0].ach)}); tertinggi: ${byDim.at(-1).name} (${fmtPct(byDim.at(-1).ach)}).` : ''), t.name, { metric: m.name }));
      const weak = byDim.filter((x) => x.ach < 95);
      if (weak.length && m.unit !== 'pct') out.push(ins('warning', 'Kinerja', `${weak.length} ${dimCol.name} di bawah 95% target ${m.name}`, weak.map((x) => `${x.name} ${fmtPct(x.ach)}`).join(', ') + '.', t.name));
    }
  }
  return { type: 'timeseries', dateLabel: dateCol.name, dimLabel: dimCol?.name || null, points, series, achievement: ach, insights: out };
}

function analyzeGeneric(t) {
  const nums = t.columns.filter((c) => c.type === 'number' && c.role !== 'id' && c.filled);
  const dim = colOf(t, t.roles.dims[0]) || t.columns.find((c) => c.type === 'text' && c.distinct >= 2 && c.avgLen <= 60);
  const stats = nums.map((c) => {
    const v = t.records.map((r) => r[c.key]).filter(isNum);
    const mean = sum(v) / (v.length || 1);
    const sd = Math.sqrt(sum(v.map((x) => (x - mean) ** 2)) / (v.length || 1));
    const outliers = sd ? t.records.filter((r) => isNum(r[c.key]) && Math.abs(r[c.key] - mean) / sd > 3).map((r) => ({ label: dim ? r[dim.key] : `Baris ${r._row}`, v: r[c.key] })) : [];
    return { key: c.key, name: c.name, unit: c.unit, count: v.length, sum: sum(v), mean, min: Math.min(...v), max: Math.max(...v), outliers };
  });
  const main = [...stats].sort((a, b) => Math.abs(b.sum) - Math.abs(a.sum))[0];
  let top = [];
  if (main && dim) {
    const agg = {};
    for (const r of t.records) if (isNum(r[main.key])) { const k = String(r[dim.key] ?? '(kosong)'); agg[k] = (agg[k] || 0) + r[main.key]; }
    top = Object.entries(agg).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  }
  const out = [];
  if (main && top.length >= 2) {
    const total = sum(top.map((x) => x.value));
    out.push(ins('info', 'Komposisi', `${main.name}: total ${fmtVal(main.sum, main.unit)}`,
      `${top[0].name} terbesar (${fmtVal(top[0].value, main.unit)}, ${fmtPct(total ? (top[0].value / total) * 100 : null, 0)}). ` +
      `${top.length} kategori ${dim.name}; 3 teratas = ${fmtPct(total ? (sum(top.slice(0, 3).map((x) => x.value)) / total) * 100 : null, 0)}.`, t.name));
  }
  for (const s of stats) if (s.outliers.length) {
    out.push(ins('warning', 'Kualitas Data', `Nilai ekstrem pada ${s.name}`, s.outliers.slice(0, 4).map((o) => `${o.label}: ${fmtVal(o.v, s.unit)}`).join('; '), t.name));
  }
  // Wide time-series inside a generic table → trend of totals
  const trend = t.timeGroups.map((g) => ({
    label: g.label, points: g.cols.map((k) => ({ period: colOf(t, k).ts.iso, label: colOf(t, k).ts.matched, v: sum(t.records.map((r) => r[k])) })).filter((p) => p.v),
  })).filter((g) => g.points.length >= 2);
  return { type: 'generic', dimension: dim?.name || null, main: main || null, top: top.slice(0, 15), stats, trend, insights: out };
}

// ───────────────────────── orchestration ─────────────────────────
function ins(severity, category, title, detail, sheet, extra = {}) {
  return { severity, category, title, detail, sheet, ...extra };
}
function countBy(arr, f) {
  const o = {};
  for (const x of arr) { const k = f(x); o[k] = (o[k] || 0) + 1; }
  return o;
}

function crossSheetChecks(ctx, issues) {
  const byKey = new Map();
  for (const m of ctx.metrics) {
    if (m.unit === 'pct' && !isNum(m.actual)) continue;
    const k = metricKey(m.label);
    (byKey.get(k) || byKey.set(k, []).get(k)).push(m);
  }
  for (const [, ms] of byKey) {
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      const a = ms[i], b = ms[j];
      if (a.sheet === b.sheet || a.source !== b.source || !isNum(a.target) || !isNum(b.target)) continue;
      if (Math.abs(a.target - b.target) > Math.abs(a.target) * 0.005) continue; // different entity
      for (const f of ['actual', 'forecast']) {
        if (isNum(a[f]) && isNum(b[f]) && Math.abs(a[f] - b[f]) > Math.max(Math.abs(a[f]), 1) * 0.01) {
          issues.push({
            severity: 'critical', sheet: `${a.sheet} ↔ ${b.sheet}`,
            message: `${a.label} (${f === 'actual' ? 'realisasi' : 'proyeksi'}) berbeda antar sheet: ${fmtVal(a[f], a.unit)} di "${a.sheet}" vs ${fmtVal(b[f], b.unit)} di "${b.sheet}". Perlu rekonsiliasi sebelum dilaporkan.`,
            metric: a.label,
          });
        }
      }
    }
  }
}

function detectAsOf(tables, filename) {
  let best = null;
  for (const t of tables) for (const g of t.timeGroups) {
    if (!['actual', 'value'].includes(g.role)) continue;
    for (const k of g.cols) {
      const c = colOf(t, k);
      if (c.filled && c.ts.iso.length === 10 && (!best || c.ts.iso > best)) best = c.ts.iso;
    }
  }
  if (best) return best;
  // Fallback: a date in the file name ("SD 3 Desember … 2026", "…-15 Desember.xlsx")
  const name = String(filename || '').replace(/\.[a-z0-9]+$/i, '');
  const m = name.match(/(\d{1,2})[\s_-]+(jan\w*|feb\w*|mar\w*|apr\w*|mei|may|jun\w*|jul\w*|agu\w*|aug\w*|sep\w*|okt\w*|oct\w*|nov\w*|nop\w*|des\w*|dec\w*)(?:[\s_-]+(20\d{2}))?/i);
  if (!m) return null;
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, nop: 11, des: 12, dec: 12 };
  const mon = MON[m[2].toLowerCase().slice(0, 3)];
  const day = Number(m[1]);
  const year = Number(m[3] || (name.match(/20\d{2}/) || [])[0] || new Date().getFullYear());
  if (!mon || day < 1 || day > 31) return null;
  return `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function buildRecommendations(insights, issues, sheets) {
  const recs = [];
  const add = (priority, action, rationale, area) => recs.push({ priority, action, rationale, area });
  for (const i of insights) {
    if (i.title.startsWith('Proyeksi ') && i.implied != null) {
      add('Tinggi', `Validasi ulang proyeksi ${i.metric} bersama fungsi Keuangan`, i.detail, 'Kinerja');
    } else if (i.title.includes('diproyeksikan memburuk')) {
      add('Tinggi', `Kendalikan biaya sisa periode untuk menjaga ${i.metric}`, i.detail, 'Kinerja');
    } else if (i.severity === 'critical' && i.category === 'Kinerja') {
      add('Tinggi', `Susun rencana pemulihan (recovery plan) untuk ${i.metric || i.title}`, i.detail, 'Kinerja');
    } else if (i.title.startsWith('Data per unit')) {
      add('Tinggi', 'Wajibkan seluruh unit mengisi realisasi & proyeksi riil sebelum siklus berikutnya', i.detail, 'Tata Kelola');
    } else if (i.category === 'Pipeline' && i.title.includes('tertahan')) {
      add('Sedang', 'Putuskan percepatan/eskalasi inisiatif yang tertahan (negosiasi, investasi, perizinan)', i.detail, 'Pipeline');
    } else if (i.category === 'Pipeline' && i.title.includes('belum memiliki data progres')) {
      add('Tinggi', 'Minta komitmen angka dan progres dari pemilik inisiatif tanpa data', i.detail, 'Pipeline');
    } else if (i.title.includes('Konsentrasi pipeline')) {
      add('Sedang', 'Diversifikasi sumber uplift / siapkan rencana cadangan untuk inisiatif terbesar', i.detail, 'Pipeline');
    } else if (i.category === 'Tata Kelola' && i.title.includes('lewat tenggat')) {
      add('Sedang', 'Tegakkan disiplin siklus pemutakhiran: konsolidasi tertunda harus dituntaskan', i.detail, 'Tata Kelola');
    } else if (i.category === 'Tata Kelola' && i.title.includes('terisi')) {
      add('Sedang', `Isi ${i.sheet}: tetapkan PIC, tenggat, status, dan keputusan yang diminta`, i.detail, 'Tata Kelola');
    }
  }
  const crit = issues.filter((x) => x.severity === 'critical');
  if (crit.length) add('Tinggi', 'Rekonsiliasi & koreksi data sebelum dipresentasikan ke Direksi', crit.slice(0, 3).map((x) => x.message).join(' '), 'Kualitas Data');
  const rank = { Tinggi: 0, Sedang: 1, Rendah: 2 };
  const seen = new Set();
  return recs.filter((r) => !seen.has(r.action) && seen.add(r.action)).sort((a, b) => rank[a.priority] - rank[b.priority]);
}

function qualityScore(sheets, issues) {
  let cells = 0, filled = 0;
  for (const s of sheets) {
    if (['reference'].includes(s.type)) continue;
    cells += s.stats.expected; filled += s.stats.filledCells;
  }
  const completeness = cells ? (filled / cells) * 100 : 100;
  const penalty = issues.reduce((p, i) => p + (i.severity === 'critical' ? 8 : i.severity === 'warning' ? 3 : 1), 0);
  const score = Math.max(0, Math.round(completeness * 0.6 + Math.max(0, 100 - penalty) * 0.4));
  return { score, completeness, label: score >= 80 ? 'Baik' : score >= 60 ? 'Cukup' : score >= 40 ? 'Lemah' : 'Kritis' };
}

function explorer(t) {
  return {
    columns: t.columns.map((c) => ({ key: c.key, name: c.name, type: c.type, unit: c.unit, role: c.role || (c.ts ? 'periode' : null), letter: c.letter })),
    rows: t.records.slice(0, EXPLORER_ROW_CAP).map((r) => {
      const o = { _row: r._row };
      for (const c of t.columns) o[c.key] = r[c.key];
      return o;
    }),
    truncated: t.records.length > EXPLORER_ROW_CAP,
    totals: t.totals,
  };
}

/** Analyse one parsed table → sheet entry (type, analysis, issues, explorer). */
export function analyzeTable(t, ctx) {
  {
    let type = t.records.length ? classify(t) : 'empty';
    let analysis = null;
    try {
      if (type === 'kpi') analysis = analyzeKPI(t, ctx);
      else if (type === 'pipeline') analysis = analyzePipeline(t);
      else if (type === 'timeseries') analysis = analyzeTimeseries(t);
      else if (type === 'tracker') analysis = analyzeTracker(t);
      else if (type === 'generic') analysis = analyzeGeneric(t);
      else analysis = { type, insights: [], notes: t.records.map((r) => t.columns.map((c) => r[c.key]).filter((v) => v != null).join(' — ')).filter(Boolean) };
    } catch (e) {
      t.issues.push({ severity: 'warning', message: `Analisis lanjutan gagal (${e.message}); data tetap ditampilkan di Data Explorer.` });
      type = 'generic';
      analysis = { type, insights: [], stats: [], top: [], trend: [] };
    }
    const contentCols = t.columns.filter((c) => c.role !== 'id' && c.key !== 'msrc' && !(c.ts && c.type === 'empty'));
    const filledCells = t.records.reduce((n, r) => n + contentCols.filter((c) => r[c.key] != null).length, 0);
    const emptyCols = t.columns.filter((c) => c.type === 'empty').map((c) => c.name);
    if (emptyCols.length && type !== 'tracker' && t.records.length) {
      t.issues.push({ severity: 'info', message: `${emptyCols.length} kolom masih kosong: ${emptyCols.slice(0, 6).join(', ')}${emptyCols.length > 6 ? ', …' : ''}.` });
    }
    const ph = t.records.reduce((n, r) => n + r._ph.length, 0);
    if (ph) t.issues.push({ severity: 'info', message: `${ph} sel berisi placeholder ("...", "(diisi)", dll.) dan diperlakukan sebagai kosong.` });
    return {
      name: t.name, source: t.source || null, sources: t.sources || null, title: t.title, description: t.description, hidden: t.hidden, headerRow: t.headerRow, type,
      template: type === 'tracker' ? analysis.template : filledRatio(t) < 0.08 && t.records.length > 0,
      roles: Object.fromEntries(Object.entries(t.roles).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, colOf(t, v)?.name])),
      timeGroups: t.timeGroups.map((g) => ({ label: g.label, role: g.role, periods: g.cols.map((k) => colOf(t, k).ts.matched) })),
      stats: { rows: t.records.length, cols: t.columns.length, filledCells, expected: contentCols.length * t.records.length, emptyCols: emptyCols.length },
      notes: t.notes,
      analysis,
      issues: t.issues.map((i) => ({ ...i, sheet: i.sheet || t.name })),
      explorer: explorer(t),
    };
  }
}

export function analyzeBuffer(buffer, filename) {
  const tables = readWorkbook(buffer);
  const ctx = { metrics: [] };
  const sheets = tables.map((t) => analyzeTable(t, ctx));
  return { ...finalizeDataset({ sheets, ctx }), filename, asOf: detectAsOf(tables, filename) };
}

/** Cross-checks, ranking, recommendations, quality and summary for a set of analysed sheets. */
export function finalizeDataset({ sheets, ctx, extraIssues = [], extraInsights = [], fallbackTitle = '' }) {
  const issues = [...extraIssues, ...sheets.flatMap((s) => s.issues)];
  crossSheetChecks(ctx, issues);
  const seenTitles = new Set();
  const insights = [...extraInsights, ...sheets.flatMap((s) => s.analysis?.insights || [])].filter((i) => !seenTitles.has(i.title) && seenTitles.add(i.title));
  const sevRank = { critical: 0, warning: 1, positive: 2, info: 3 };
  insights.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
  issues.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
  const recommendations = buildRecommendations(insights, issues, sheets);
  const quality = qualityScore(sheets, issues);
  const kpiSheet = sheets.find((s) => s.type === 'kpi');
  const title = (kpiSheet || sheets[0])?.title || fallbackTitle;
  const summary = buildSummary({ sheets, insights, issues, quality, kpiSheet });
  return {
    title,
    sheetCount: sheets.length,
    sheets, insights, issues, recommendations, quality, summary,
  };
}

function buildSummary({ sheets, insights, issues, quality, kpiSheet }) {
  const lines = [];
  if (kpiSheet) {
    const a = kpiSheet.analysis;
    const rev = a.headline.find((r) => REVENUE_RE.test(norm(r.label)) && r.unit === 'idr') || a.headline.find((r) => r.unit === 'idr');
    if (rev && rev.status !== 'BELUM DIISI') {
      const lf = rev.likeForLike; // merged: some files have no RKAP → compare only the files that do
      const fc = lf ? lf.forecast : rev.forecast;
      const base = lf ? lf.forecast ?? lf.actual : rev.forecast ?? rev.actual;
      const name = rev.label.replace(/\(.*?\)/g, '').trim();
      const who = a.primaryName ? (a.merge ? `(${a.primaryName}${lf ? `, ${rev.rkapCoverage.split('/')[0]} file ber-RKAP` : ''}) ` : a.primaryName + ' ') : '';
      lines.push(`${name} ${who}${fc != null ? 'diproyeksikan' : 'terealisasi'} ${fmtRp(base)} atau ${fmtPct(rev.achForecast ?? rev.achActual)} dari RKAP ${fmtRp(rev.target)} (${rev.gap >= 0 ? 'surplus' : 'kekurangan'} ${fmtRp(Math.abs(rev.gap))}).`);
      if (lf && rev.actual != null) lines.push(`Realisasi ${name} seluruh ${rev.coverage.split('/')[0]} file (termasuk yang tanpa RKAP): ${fmtRp(rev.actual)}.`);
    }
    const sc = a.statusCounts;
    const n = a.headline.filter((r) => r.status !== 'BELUM DIISI').length;
    if (n) lines.push(`${sc['ON TRACK'] || 0} dari ${n} indikator utama on track${sc.GAP ? `, ${sc.GAP} gap` : ''}${sc.WASPADA ? `, ${sc.WASPADA} perlu perhatian` : ''}.`);
  }
  const crit = insights.filter((i) => i.severity === 'critical').length + issues.filter((i) => i.severity === 'critical').length;
  const warn = insights.filter((i) => i.severity === 'warning').length;
  lines.push(`${crit} temuan kritis dan ${warn} peringatan memerlukan perhatian manajemen.`);
  lines.push(`Kualitas data: ${quality.label} (skor ${quality.score}/100, kelengkapan ${fmtPct(quality.completeness, 0)}).`);
  return lines;
}

export { classify, statusFor, achievement, kpiInsights, ins, detectAsOf, countBy, colOf, REVENUE_RE };
