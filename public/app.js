/* Executive Insight — front-end (vanilla JS, no build step). All data is escaped before rendering. */
(() => {
  'use strict';
  const S = { config: null, list: [], ds: null, route: 'ringkasan', f: {}, chat: [], ai: { state: 'idle', error: null }, charts: [], explorer: { sheet: 0, q: '', sort: null, dir: 1, page: 0 }, merge: { sel: new Set(), mode: null, name: '', replaceId: null, busy: false } };
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  // ───────── formatting (Indonesian) ─────────
  const nf = (v, d = 0) => Number(v).toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtRp = (v) => {
    if (!isNum(v)) return '–';
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e12) return `${s}Rp ${nf(a / 1e12, 2)} T`;
    if (a >= 1e9) return `${s}Rp ${nf(a / 1e9, a >= 1e11 ? 1 : 2)} M`;
    if (a >= 1e6) return `${s}Rp ${nf(a / 1e6, 1)} Jt`;
    return `${s}Rp ${nf(a, 0)}`;
  };
  const fmtNum = (v) => {
    if (!isNum(v)) return '–';
    const a = Math.abs(v);
    if (a >= 1e12) return `${nf(v / 1e12, 2)} T`;
    if (a >= 1e9) return `${nf(v / 1e9, 2)} M`;
    if (a >= 1e6) return `${nf(v / 1e6, 2)} Jt`;
    return nf(v, a % 1 ? 2 : 0);
  };
  const fmtTick = (v) => { const a = Math.abs(v); return a >= 1e12 ? `${nf(v / 1e12, 1)} T` : a >= 1e9 ? `${nf(v / 1e9, 0)} M` : a >= 1e6 ? `${nf(v / 1e6, 0)} Jt` : nf(v, 0); };
  const fmtPct = (v, d = 1) => (isNum(v) ? `${nf(v, d)}%` : '–');
  const fmtVal = (v, unit) => (unit === 'idr' ? fmtRp(v) : unit === 'pct' ? fmtPct(v, 2) : fmtNum(v));
  const MON = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const fmtDate = (iso) => {
    if (!iso || !/^\d{4}-\d{2}/.test(iso)) return iso || '–';
    const [y, m, d] = iso.split('-').map(Number);
    return d ? `${d} ${MON[m]} ${y}` : `${MON[m]} ${y}`;
  };
  const fmtDateTime = (iso) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

  // ───────── icons ─────────
  const I = {
    grid: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    spark: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    building: '<svg viewBox="0 0 24 24"><path d="M4 21V5l8-3v19M12 8h8v13M8 7v.01M8 11v.01M8 15v.01M16 12v.01M16 16v.01M2 21h20"/></svg>',
    target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></svg>',
    trend: '<svg viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8M15 7h6v6"/></svg>',
    clip: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 12l2 2 4-4"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>',
    db: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>',
    history: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/></svg>',
    upload: '<svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>',
    alert: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17v.01"/></svg>',
    x: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
    check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/></svg>',
    layers: '<svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17.5l9 5 9-5" opacity=".55"/></svg>',
  };
  const SEV_ICON = { critical: I.x, warning: I.alert, positive: I.check, info: I.info };

  const ROUTES = [
    ['ringkasan', 'Ringkasan Eksekutif', I.grid],
    ['ai', 'Analis AI', I.spark],
    ['kinerja', 'Kinerja vs RKAP', I.chart],
    ['unit', 'Unit / Area', I.building],
    ['pipeline', 'Pipeline & Uplift', I.target],
    ['tren', 'Tren', I.trend],
    ['tata-kelola', 'Tata Kelola', I.clip],
    ['kualitas', 'Kualitas Data', I.shield],
    ['data', 'Data Explorer', I.db],
    ['gabung', 'Gabung Data', I.layers],
    ['riwayat', 'Riwayat Unggahan', I.history],
  ];

  // ───────── status helpers ─────────
  const statusClass = (s) => ({ 'ON TRACK': 'good', WASPADA: 'warning', GAP: 'critical', 'BELUM DIISI': 'neutral', DIRAGUKAN: 'warning' }[s] || 'neutral');
  const pill = (text, cls) => `<span class="pill ${cls}">${esc(text)}</span>`;
  const statusPill = (s) => pill(s === 'WASPADA' ? 'PERLU PERHATIAN' : s, statusClass(s));
  const sevPill = (s) => pill({ critical: 'Kritis', warning: 'Peringatan', info: 'Info', positive: 'Positif' }[s] || s, { critical: 'critical', warning: 'warning', info: 'blue', positive: 'good' }[s]);
  const levelPill = (s) => pill(s, { Tinggi: 'critical', Sedang: 'warning', Rendah: 'good', Segera: 'critical', 'Minggu ini': 'warning', 'Bulan ini': 'blue', 'Kuartal depan': 'neutral' }[s] || 'neutral');
  const STAGE_CLS = { melampaui: 'good', tercapai: 'good', berjalan: 'blue', tertahan: 'warning', bergeser: 'warning', 'tidak terealisasi': 'critical', anomali: 'critical', 'tanpa data': 'neutral' };
  const STAGE_LABEL = { melampaui: 'Melampaui', tercapai: 'Tercapai', berjalan: 'Berjalan', tertahan: 'Tertahan', bergeser: 'Bergeser', 'tidak terealisasi': 'Tidak terealisasi', anomali: 'Anomali data', 'tanpa data': 'Tanpa data' };

  // ───────── API ─────────
  async function api(url, opts = {}) {
    const res = await fetch(url, opts);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
  }
  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast show${err ? ' err' : ''}`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = 'toast'), 4200);
  }

  // ───────── selectors over dataset ─────────
  const sheetsOf = (type) => (S.ds ? S.ds.sheets.filter((s) => s.type === type && s.analysis) : []);
  const mainKpi = () => sheetsOf('kpi')[0];
  const issueCount = (sev) => (S.ds ? S.ds.issues.filter((i) => i.severity === sev).length : 0);

  // ───────── charts ─────────
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function destroyCharts() { S.charts.forEach((c) => c.destroy()); S.charts = []; }
  const refLine = (value) => ({
    id: 'refLine',
    afterDatasetsDraw(chart) {
      const x = chart.scales.x;
      if (!x || value < x.min || value > x.max) return;
      const px = x.getPixelForValue(value);
      const { ctx, chartArea } = chart;
      ctx.save();
      ctx.strokeStyle = cssVar('--ref'); ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(px, chartArea.top); ctx.lineTo(px, chartArea.bottom); ctx.stroke();
      ctx.restore();
    },
  });
  function baseOpts(fmt, horizontal = true) {
    const grid = cssVar('--border'), ink = cssVar('--text-2');
    const valueAxis = { grid: { color: grid }, border: { display: false }, ticks: { color: ink, maxTicksLimit: 7, callback: (v) => (fmt === fmtRp || fmt === fmtNum ? fmtTick(v) : fmt(v)) } };
    const catAxis = { grid: { display: false }, border: { color: grid }, ticks: { color: ink, autoSkip: false } };
    return {
      responsive: true, maintainAspectRatio: false, indexAxis: horizontal ? 'y' : 'x', animation: { duration: 250 },
      interaction: { mode: 'nearest', axis: horizontal ? 'y' : 'x', intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmt(c.parsed[horizontal ? 'x' : 'y'])}` } } },
      scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
    };
  }
  function barChart(canvas, labels, datasets, fmt, extra = {}) {
    if (!window.Chart || !canvas) return;
    const ds = datasets.map((d) => ({ borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22, borderWidth: 2, borderColor: cssVar('--surface'), ...d }));
    S.charts.push(new Chart(canvas, { type: 'bar', data: { labels, datasets: ds }, options: baseOpts(fmt, extra.horizontal !== false), plugins: extra.plugins || [] }));
  }
  function lineChart(canvas, labels, datasets, fmt) {
    if (!window.Chart || !canvas) return;
    const ds = datasets.map((d) => ({ borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, pointBorderColor: cssVar('--surface'), pointBorderWidth: 2, tension: 0.2, spanGaps: true, ...d }));
    const opts = baseOpts(fmt, false);
    opts.interaction = { mode: 'index', intersect: false };
    S.charts.push(new Chart(canvas, { type: 'line', data: { labels, datasets: ds }, options: opts }));
  }
  const series = (i) => cssVar(`--series-${i}`);
  const legend = (items) => `<div class="legend">${items.map(([label, color, line]) => `<span><i class="${line ? 'line' : ''}" style="${line ? '' : `background:${esc(color)}`}"></i>${esc(label)}</span>`).join('')}</div>`;

  // ───────── layout ─────────
  function renderNav() {
    const crit = issueCount('critical');
    $('#nav').innerHTML = ROUTES.map(([id, label, icon]) =>
      `<a href="#/${id}" class="${S.route === id ? 'active' : ''}" title="${esc(label)}">${icon}<span>${esc(label)}</span>${id === 'kualitas' && crit ? `<span class="badge">${crit}</span>` : ''}${id === 'ai' && S.ai.state === 'loading' ? '<span class="spinner" style="margin-left:auto;width:14px;height:14px"></span>' : ''}</a>`).join('');
  }
  function renderPicker() {
    const sel = $('#datasetSelect');
    if (!S.list.length) { sel.innerHTML = '<option>Belum ada dataset — unggah file Excel</option>'; sel.disabled = true; return; }
    sel.disabled = false;
    sel.innerHTML = S.list.map((d) => `<option value="${esc(d.id)}" ${S.ds && S.ds.id === d.id ? 'selected' : ''}>${d.merged ? `⧉ ${esc(d.filename)} (gabungan ${d.merged.count} file)` : esc(d.filename)} · ${esc(fmtDateTime(d.uploadedAt))}</option>`).join('');
  }
  function pageHead(title, extra = '') {
    const d = S.ds;
    return `<div class="page-head"><div><h1>${esc(title)}</h1>
      <div class="meta"><b>${esc(d.title)}</b> · Data per <b>${esc(d.asOf ? fmtDate(d.asOf) : 'tidak terdeteksi')}</b> · ${d.sheetCount} sheet · ${d.merged ? 'digabung' : 'diunggah'} ${esc(fmtDateTime(d.uploadedAt))}</div>
      ${d.merged ? `<div class="merge-src">${I.layers}<b>${esc(d.merged.modeLabel)}</b> dari ${d.merged.sources.length} file:${d.merged.sources.map((x) => `<span class="tag" title="${esc(x.filename)}">${esc(x.label)}${x.asOf ? ` · ${esc(fmtDate(x.asOf))}` : ''}</span>`).join('')}<a href="#/gabung" class="no-print" data-action="m-edit" data-id="${esc(d.id)}">Ubah sumber</a></div>` : ''}</div>${extra}</div>`;
  }
  const emptyCard = (title, text) => `<div class="card empty"><h3>${esc(title)}</h3><p class="muted">${esc(text)}</p></div>`;

  function render() {
    destroyCharts();
    renderNav();
    renderPicker();
    const c = $('#content');
    if (S.route === 'riwayat') { c.innerHTML = pageHistory(); return; }
    if (S.route === 'gabung') { c.innerHTML = pageMerge(); return; }
    if (!S.ds) { c.innerHTML = pageWelcome(); return; }
    const pages = { ringkasan: pageSummary, ai: pageAI, kinerja: pageKpi, unit: pageUnits, pipeline: pagePipeline, tren: pageTrend, 'tata-kelola': pageGovernance, kualitas: pageQuality, data: pageData };
    const fn = pages[S.route] || pageSummary;
    const after = [];
    c.innerHTML = fn(after);
    after.forEach((f) => f());
    $('#footInfo').textContent = `${S.ds.filename} · diproses ${S.ds.processingMs} ms`;
  }

  // ───────── pages ─────────
  function pageWelcome() {
    return `<div class="drop" data-action="pick" id="dropZone">${I.upload}
      <h2>Unggah file Excel untuk dianalisis</h2>
      <p class="muted">Seret & lepas file di sini, atau klik untuk memilih (boleh beberapa file sekaligus untuk digabung). Mendukung .xlsx, .xlsm, .xls, .ods, .csv (maks. ${S.config?.maxUploadMb || 25} MB).</p>
      <button class="btn btn-primary" data-action="pick">${I.upload}<span>Pilih file</span></button></div>
      <div class="feature-list">
        ${[['Format bebas', 'Sistem mendeteksi baris judul, sel gabungan, placeholder, satuan (Rp M/%), dan kolom periode secara otomatis.'],
           ['Kinerja vs RKAP', 'Capaian realisasi & proyeksi, status ON TRACK/GAP dihitung ulang — bukan sekadar menyalin rumus file.'],
           ['Pipeline & tata kelola', 'Revenue uplift, inisiatif tertahan, action tracker, tenggat yang terlewat.'],
           ['Analis AI', S.config?.ai?.enabled ? `Analisis decision support oleh ${S.config.ai.model}: keputusan, risiko, rencana aksi, dan tanya-jawab.` : 'Aktifkan dengan ANTHROPIC_API_KEY untuk analisis decision support dan tanya-jawab.'],
           ['Gabung beberapa file', 'Konsolidasikan beberapa regional/cabang menjadi satu total, atau bandingkan beberapa periode — pilih sumbernya lewat checklist di menu Gabung Data.'],
           ['Kualitas data', 'Inkonsistensi antar sheet, nilai tidak wajar, data salinan template, sel error — sebelum dibawa ke rapat Direksi.']]
          .map(([t, d]) => `<div class="card"><h3>${esc(t)}</h3><div class="muted">${esc(d)}</div></div>`).join('')}
      </div>`;
  }

  function kpiCard(r) {
    const base = r.forecast ?? r.actual;
    const basis = r.forecast != null ? 'Proyeksi akhir periode' : r.actual != null ? 'Realisasi' : 'Belum diisi';
    const ach = r.achForecast ?? r.achActual;
    let sub;
    if (r.unit === 'pct') {
      sub = `<span>RKAP ${esc(fmtPct(r.target, 2))}</span><span>${isNum(r.gap) ? `${r.gap >= 0 ? '+' : ''}${esc(nf(r.gap, 2))} poin` : ''}</span>`;
    } else {
      sub = `<span>RKAP ${esc(fmtVal(r.target, r.unit))}</span><span><b>${esc(fmtPct(ach))}</b> capaian</span>`;
    }
    return `<div class="card kpi"><div class="status">${statusPill(r.status)}</div>
      <div class="label">${esc(r.label)}</div>
      <div class="value num">${esc(fmtVal(base, r.unit))}</div>
      <div class="unit">${esc(basis)}${r.lowerBetter ? ' · lebih rendah lebih baik' : ''}${r.forecast != null && r.actual != null ? ` · realisasi ${esc(fmtVal(r.actual, r.unit))}` : ''}</div>
      <div class="sub">${sub}</div>
      ${r.unit !== 'pct' && isNum(ach) ? `<div class="bar" title="Capaian ${esc(fmtPct(ach))}"><span style="width:${Math.max(0, Math.min(100, ach))}%"></span></div>` : ''}
    </div>`;
  }

  function insightList(items, empty) {
    if (!items.length) return `<p class="muted">${esc(empty)}</p>`;
    return `<div class="insights">${items.map((i) => `<div class="insight ${esc(i.severity)}"><div class="ico">${SEV_ICON[i.severity] || I.info}</div>
      <div><div class="t">${esc(i.title)}</div><div class="d">${esc(i.detail)}</div><div class="s">${esc(i.category)} · ${esc(i.sheet)}</div></div></div>`).join('')}</div>`;
  }

  function pageSummary(after) {
    const d = S.ds;
    const kpi = mainKpi();
    const attention = d.insights.filter((i) => i.severity === 'critical' || i.severity === 'warning');
    const good = d.insights.filter((i) => i.severity === 'positive' || i.severity === 'info');
    const q = d.quality;
    const ringColor = q.score >= 80 ? 'var(--good)' : q.score >= 60 ? 'var(--warning)' : 'var(--critical)';
    return pageHead('Ringkasan Eksekutif', '<button class="btn no-print" data-action="print">Cetak ringkasan</button>') +
      `<div class="hero">
        <div class="card"><h3>Pokok-pokok</h3><ul class="summary-list">${d.summary.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>
        <div class="card"><h3>Keandalan data</h3><div class="score">
          <div class="ring" style="background:conic-gradient(${ringColor} ${q.score * 3.6}deg, var(--surface-2) 0);"><span style="background:var(--surface);width:66px;height:66px;border-radius:50%;display:grid;place-items:center">${q.score}</span></div>
          <div><div><b>${esc(q.label)}</b> · kelengkapan ${esc(fmtPct(q.completeness, 0))}</div>
          <div class="muted" style="margin-top:6px">${issueCount('critical')} kritis · ${issueCount('warning')} peringatan · ${issueCount('info')} info</div>
          <a href="#/kualitas" class="no-print">Lihat detail kualitas data →</a></div></div></div>
      </div>` +
      (kpi ? `<h2 class="section">Indikator utama — ${esc(kpi.analysis.primaryName || kpi.title)}<span class="hint">${esc(kpi.name)}</span></h2>
        <div class="kpis">${kpi.analysis.headline.map(kpiCard).join('')}</div>` : '') +
      `<h2 class="section">${I.spark} Analisis AI untuk Direksi</h2>${aiCompact()}` +
      `<div class="cols-2" style="margin-top:22px">
        <div><h2 class="section" style="margin-top:0">Perlu perhatian (${attention.length})</h2>${insightList(attention.slice(0, 10), 'Tidak ada temuan kritis.')}</div>
        <div><h2 class="section" style="margin-top:0">Sinyal positif & informasi</h2>${insightList(good.slice(0, 10), 'Tidak ada.')}</div>
      </div>` +
      `<h2 class="section">Rekomendasi tindak lanjut (berbasis aturan)</h2>
      <div class="table-wrap"><table><thead><tr><th>Prioritas</th><th>Tindakan</th><th>Area</th><th>Dasar</th></tr></thead><tbody>
      ${d.recommendations.map((r) => `<tr><td>${levelPill(r.priority)}</td><td><b>${esc(r.action)}</b></td><td>${esc(r.area)}</td><td class="muted">${esc(r.rationale)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Tidak ada rekomendasi.</td></tr>'}
      </tbody></table></div>`;
  }

  // ───────── AI ─────────
  function aiDisabledCard() {
    return `<div class="card"><h3>Analis AI belum aktif</h3><p class="muted">Setel <code>ANTHROPIC_API_KEY</code> pada file <code>.env</code> lalu jalankan ulang container. Analis AI (Claude) akan membaca data hasil ekstraksi dan menyusun ringkasan Direksi, keputusan yang diperlukan, risiko, rencana aksi, serta menjawab pertanyaan tentang data.</p>
      <p class="notice">Saat aktif, ringkasan temuan dan isi tabel dari file yang diunggah dikirim ke Anthropic API untuk dianalisis.</p></div>`;
  }
  function aiCompact() {
    if (!S.config?.ai?.enabled) return aiDisabledCard();
    const ai = S.ds.ai;
    if (S.ai.state === 'loading') return `<div class="card ai-card"><div class="loading"><span class="spinner"></span>Analis AI sedang membaca seluruh sheet dan menyusun analisis untuk Direksi… (±1–3 menit)</div></div>`;
    if (!ai) {
      return `<div class="card ai-card"><div class="ai-head"><h3>Belum ada analisis AI untuk file ini</h3><div class="actions"><button class="btn btn-primary" data-action="ai-run">${I.spark}<span>Buat analisis AI</span></button></div></div>
        ${S.ai.error ? `<p style="color:var(--critical-ink)">${esc(S.ai.error)}</p>` : ''}<p class="notice">Ringkasan temuan dan isi tabel akan dikirim ke Anthropic API (${esc(S.config.ai.model)}).</p></div>`;
    }
    const b = ai.brief;
    return `<div class="card ai-card"><div class="ai-head">${pill(b.overall_status, { Baik: 'good', Waspada: 'warning', Kritis: 'critical' }[b.overall_status])}<span class="muted">${esc(ai.model)} · ${esc(fmtDateTime(ai.generatedAt))}</span>
        <div class="actions no-print"><a class="btn btn-sm" href="#/ai">Buka analisis lengkap & tanya-jawab →</a></div></div>
      <div class="ai-headline">${esc(b.headline)}</div><p>${esc(b.executive_summary)}</p>
      ${b.decisions_required.length ? `<div class="ai-section"><h4>Keputusan yang diperlukan</h4>${b.decisions_required.slice(0, 3).map(decisionCard).join('')}</div>` : ''}</div>`;
  }
  const decisionCard = (x) => `<div class="decision"><div class="q">${esc(x.decision)} ${levelPill(x.urgency)}</div>
    ${x.options.length ? `<ul>${x.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
    <div class="rec"><b>Rekomendasi:</b> ${esc(x.recommendation)}</div><div class="muted" style="font-size:13px">${esc(x.rationale)}</div></div>`;

  function pageAI() {
    const head = pageHead('Analis AI — Decision Support');
    if (!S.config?.ai?.enabled) return head + aiDisabledCard();
    const ai = S.ds.ai;
    let brief = '';
    if (S.ai.state === 'loading') brief = aiCompact();
    else if (!ai) brief = aiCompact();
    else {
      const b = ai.brief;
      brief = `<div class="card ai-card"><div class="ai-head">${pill(b.overall_status, { Baik: 'good', Waspada: 'warning', Kritis: 'critical' }[b.overall_status])}<h3>${esc(b.headline)}</h3>
          <div class="actions no-print"><button class="btn btn-sm" data-action="ai-refresh">Analisis ulang</button><button class="btn btn-sm" data-action="print">Cetak</button></div></div>
        <p>${esc(b.executive_summary)}</p>
        <div class="muted" style="font-size:12px">${esc(ai.model)} · ${esc(fmtDateTime(ai.generatedAt))}${ai.truncated ? ' · sebagian baris dipotong karena ukuran file' : ''}</div>
        <div class="ai-section"><h4>Temuan utama</h4><div class="insights">${b.key_findings.map((k) => `<div class="insight ${k.impact === 'Tinggi' ? (k.type === 'Peluang' ? 'positive' : 'critical') : k.impact === 'Sedang' ? 'warning' : 'info'}">
          <div class="ico">${k.type === 'Peluang' ? I.check : k.impact === 'Tinggi' ? I.alert : I.info}</div><div><div class="t">${esc(k.title)} <span class="tag">${esc(k.type)}</span> <span class="tag ${k.impact === 'Tinggi' ? 'crit' : k.impact === 'Sedang' ? 'warn' : ''}">Dampak ${esc(k.impact)}</span></div>
          <div class="d">${esc(k.detail)}</div><div class="s">Bukti: ${esc(k.evidence)}</div></div></div>`).join('')}</div></div>
        <div class="ai-section"><h4>Keputusan yang diperlukan Direksi</h4>${b.decisions_required.map(decisionCard).join('') || '<p class="muted">Tidak ada.</p>'}</div>
        <div class="ai-section"><h4>Rencana aksi</h4><div class="table-wrap"><table><thead><tr><th>Aksi</th><th>Penanggung jawab</th><th>Tenggat</th><th>Indikator keberhasilan</th></tr></thead><tbody>
          ${b.action_plan.map((a) => `<tr><td><b>${esc(a.action)}</b></td><td>${esc(a.owner)}</td><td>${esc(a.deadline)}</td><td class="muted">${esc(a.success_metric)}</td></tr>`).join('')}</tbody></table></div></div>
        <div class="ai-section"><h4>Peta risiko</h4><div class="table-wrap"><table><thead><tr><th>Risiko</th><th>Kemungkinan</th><th>Dampak</th><th>Mitigasi</th></tr></thead><tbody>
          ${b.risks.map((r) => `<tr><td><b>${esc(r.risk)}</b></td><td>${levelPill(r.likelihood)}</td><td>${levelPill(r.impact)}</td><td class="muted">${esc(r.mitigation)}</td></tr>`).join('')}</tbody></table></div></div>
        <div class="cols-2 ai-section"><div><h4>Pertanyaan untuk rapat Direksi</h4><ol>${b.questions_for_management.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
          <div><h4>Keterbatasan data</h4><ul>${b.data_caveats.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>
      </div>`;
    }
    const suggestions = ['Apa 3 keputusan paling mendesak minggu ini?', 'Unit mana yang paling berisiko tidak mencapai target?', 'Apakah proyeksi laba akhir tahun realistis?', 'Inisiatif uplift mana yang perlu dieskalasi?', 'Seberapa andal data ini untuk dipresentasikan?'];
    return head + brief + `<h2 class="section">Tanya data</h2>
      <div class="card"><div class="chat" id="chat">${S.chat.map((m) => `<div class="msg q">${esc(m.q)}</div><div class="msg a">${m.a == null ? '<div class="loading"><span class="spinner"></span>Menganalisis…</div>' : m.err ? `<span style="color:var(--critical-ink)">${esc(m.err)}</span>` : md(m.a)}</div>`).join('') || '<p class="muted">Ajukan pertanyaan dalam bahasa sehari-hari. Jawaban disusun berdasarkan isi file ini.</p>'}</div>
        <div class="chips">${suggestions.map((s) => `<button class="chip" data-action="ask-chip" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>
        <form class="ask" id="askForm"><textarea id="askInput" placeholder="Contoh: Bandingkan capaian laba terhadap pendapatan dan jelaskan implikasinya" maxlength="4000"></textarea><button class="btn btn-primary" type="submit">Tanya</button></form>
        <p class="notice">Pertanyaan, ringkasan temuan, dan isi tabel dikirim ke Anthropic API. Jawaban AI dapat keliru — verifikasi angka penting pada sheet sumber.</p></div>`;
  }
  // Minimal, safe Markdown (escape first, then a few constructs)
  function md(text) {
    const lines = esc(text).split(/\r?\n/);
    let html = '', list = false;
    for (const raw of lines) {
      const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^#{1,4}\s+(.*)$/, '<b>$1</b>');
      if (/^\s*([-*•]|\d+\.)\s+/.test(l)) { if (!list) { html += '<ul>'; list = true; } html += `<li>${l.replace(/^\s*([-*•]|\d+\.)\s+/, '')}</li>`; continue; }
      if (list) { html += '</ul>'; list = false; }
      if (l.trim()) html += `<p>${l}</p>`;
    }
    return html + (list ? '</ul>' : '');
  }
  async function runAI(refresh = false) {
    if (S.ai.state === 'loading') return;
    const id = S.ds.id;
    S.ai = { state: 'loading', error: null, id };
    render();
    try {
      const ai = await api(`/api/datasets/${id}/ai${refresh ? '?refresh=1' : ''}`, { method: 'POST' });
      if (S.ds && S.ds.id === id) S.ds.ai = ai;
      S.ai = { state: 'idle', error: null };
      toast('Analisis AI selesai');
    } catch (e) {
      S.ai = { state: 'idle', error: e.message };
      toast(`Analisis AI gagal: ${e.message}`, true);
    }
    if (S.ds && S.ds.id === id) render();
  }
  async function ask(q) {
    q = q.trim();
    if (!q) return;
    const history = S.chat.filter((m) => m.a && !m.err).map(({ q: qq, a }) => ({ q: qq, a }));
    const entry = { q, a: null };
    S.chat.push(entry);
    render();
    try {
      const r = await api(`/api/datasets/${S.ds.id}/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, history }) });
      entry.a = r.answer;
    } catch (e) { entry.a = ''; entry.err = e.message; }
    if (S.route === 'ai') render();
  }

  // ───────── KPI ─────────
  function pageKpi(after) {
    const sheets = sheetsOf('kpi');
    if (!sheets.length) return pageHead('Kinerja vs RKAP') + emptyCard('Tidak ada tabel target vs realisasi', 'Tidak ditemukan sheet dengan kolom target/RKAP dan realisasi/proyeksi.');
    const si = Math.min(S.f.kpiSheet || 0, sheets.length - 1);
    const sh = sheets[si];
    const a = sh.analysis;
    const groups = a.groups;
    const g = S.f.group && groups.find((x) => x.name === S.f.group) ? groups.find((x) => x.name === S.f.group) : groups.find((x) => x.primary) || groups[0];
    let rows = g ? g.rows : a.headline;
    if (S.f.status) rows = rows.filter((r) => r.status === S.f.status);
    const chartRows = rows.filter((r) => r.unit !== 'pct' && (isNum(r.achActual) || isNum(r.achForecast)));
    const filters = `<div class="filters no-print">
      ${sheets.length > 1 ? `<label>Sheet<select data-filter="kpiSheet">${sheets.map((s, i) => `<option value="${i}" ${i === si ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
      ${groups.length > 1 ? `<label>${esc(a.groupLabel || 'Unit')}<select data-filter="group">${groups.map((x) => `<option ${x === g ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      <label>Status<select data-filter="status"><option value="">Semua</option>${['ON TRACK', 'WASPADA', 'GAP', 'BELUM DIISI'].map((s) => `<option value="${s}" ${S.f.status === s ? 'selected' : ''}>${s === 'WASPADA' ? 'PERLU PERHATIAN' : s}</option>`).join('')}</select></label>
      <button class="btn btn-sm reset" data-action="reset-filters">Reset</button></div>`;
    after.push(() => {
      barChart($('#kpiChart'), chartRows.map((r) => r.label), [
        { label: 'Realisasi (% RKAP)', data: chartRows.map((r) => r.achActual), backgroundColor: series(1) },
        { label: 'Proyeksi (% RKAP)', data: chartRows.map((r) => r.achForecast), backgroundColor: series(2) },
      ], (v) => fmtPct(v, 0), { plugins: [refLine(100)] });
    });
    const flag = g && (g.suspect || g.noActual) ? `<div class="card" style="border-color:var(--warning);margin-bottom:14px">${I.alert} <b>Perhatian:</b> ${g.suspect ? 'angka unit ini identik dengan template/konsolidasi. ' : ''}${g.noActual ? 'realisasi unit ini belum diisi. ' : ''}Status di bawah tidak dapat dijadikan dasar keputusan.</div>` : '';
    return pageHead('Kinerja vs RKAP') + filters + flag +
      (chartRows.length ? `<div class="card"><h3>Capaian terhadap RKAP — ${esc(g ? g.name : sh.name)}</h3>
        ${legend([['Realisasi s.d. periode', series(1)], ['Proyeksi akhir periode', series(2)], ['Target 100%', '', true]])}
        <div class="chart-box" style="height:${Math.max(180, chartRows.length * 56 + 60)}px"><canvas id="kpiChart" role="img" aria-label="Capaian indikator terhadap RKAP"></canvas></div>
        <p class="notice">Indikator rasio (%) ditampilkan di tabel sebagai selisih poin terhadap RKAP.</p></div>` : '') +
      `<h2 class="section">Rincian indikator<span class="hint">Status dihitung ulang: ≥100% ON TRACK · 95–100% PERLU PERHATIAN · &lt;95% GAP (rasio: selisih poin)</span></h2>
      <div class="table-wrap"><table><thead><tr><th>Indikator</th><th>Kategori</th><th class="r">RKAP</th><th class="r">Realisasi</th><th class="r">Proyeksi</th><th class="r">Capaian</th><th class="r">Selisih vs RKAP</th><th>Status</th><th>Status di file</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r.status === 'GAP' ? 'row-flag' : ''}"><td><b>${esc(r.label)}</b>${r.lowerBetter ? '<span class="tag">↓ lebih baik</span>' : ''}${r.note ? `<div class="muted" style="font-size:12px;margin-top:2px">${esc(r.note)}</div>` : ''}</td><td class="muted">${esc(r.category || '')}</td>
        <td class="r">${esc(fmtVal(r.target, r.unit))}</td><td class="r">${esc(fmtVal(r.actual, r.unit))}</td><td class="r">${esc(fmtVal(r.forecast, r.unit))}</td>
        <td class="r">${r.unit === 'pct' ? '–' : esc(fmtPct(r.achForecast ?? r.achActual))}</td>
        <td class="r">${isNum(r.gap) ? esc(r.unit === 'pct' ? `${r.gap >= 0 ? '+' : ''}${nf(r.gap, 2)} poin` : fmtVal(r.gap, r.unit)) : '–'}</td>
        <td>${statusPill(r.status)}</td><td class="muted">${esc(r.sheetStatus || '')}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Tidak ada baris sesuai filter.</td></tr>'}
      </tbody></table></div>`;
  }

  function pageUnits() {
    const sheets = sheetsOf('kpi').filter((s) => s.analysis.matrix.groups.length > 1);
    if (!sheets.length) return pageHead('Unit / Area') + emptyCard('Tidak ada rincian per unit', 'File tidak memuat indikator yang dikelompokkan per unit/area/cabang.');
    return pageHead('Unit / Area') + sheets.map((sh, idx) => {
      const a = sh.analysis, m = a.matrix, cv = a.coverage;
      return `<div class="grid g3" style="margin-bottom:14px${idx ? ';margin-top:28px' : ''}">
          <div class="card kpi"><div class="label">${esc(a.groupLabel || 'Unit')} terdaftar</div><div class="value">${cv.units}</div><div class="unit">${a.merge ? (a.merge.mode === 'compare' ? 'snapshot periode yang dibandingkan' : 'file sumber yang dijumlahkan') : `di luar ${esc(a.primaryName || 'konsolidasi')}`}${cv.placeholders ? ` · ${cv.placeholders} blok placeholder diabaikan` : ''}</div></div>
          <div class="card kpi"><div class="label">${esc(a.groupLabel || 'Unit')} dengan data valid</div><div class="value">${cv.withActual}</div><div class="unit">realisasi terisi & bukan salinan template</div></div>
          <div class="card kpi"><div class="label">Cakupan</div><div class="value">${esc(fmtPct(cv.units ? (cv.withActual / cv.units) * 100 : null, 0))}</div><div class="unit">unit yang dapat dibandingkan</div></div></div>
        <h2 class="section">Matriks status — ${esc(sh.name)}<span class="hint">Baris = ${esc(a.groupLabel || 'unit')}, kolom = indikator; persen = capaian proyeksi/realisasi</span></h2>
        <div class="table-wrap matrix"><table><thead><tr><th>${esc(a.groupLabel || 'Unit')}</th>${m.indicators.map((i) => `<th>${esc(i.label)}</th>`).join('')}</tr></thead><tbody>
        ${m.groups.map((g) => `<tr><td><b>${esc(g.name)}</b>${g.primary ? `<span class="tag">${a.merge?.mode === 'compare' ? 'Terbaru' : 'Konsolidasi'}</span>` : ''}${g.suspect ? '<span class="tag crit">Salinan template?</span>' : ''}${g.noActual ? '<span class="tag warn">Realisasi kosong</span>' : ''}</td>
          ${g.cells.map((c) => `<td class="cell">${c ? `${statusPill(c.status)}${c.status === 'BELUM DIISI' ? '' : `<div class="muted num" style="font-size:11.5px;margin-top:3px">${c.unit === 'pct' ? esc(fmtPct(c.base, 2)) : esc(fmtPct(c.ach, 0))}</div>`}` : '<span class="muted">–</span>'}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div>`;
    }).join('');
  }

  // ───────── Pipeline ─────────
  function pagePipeline(after) {
    const sheets = sheetsOf('pipeline');
    if (!sheets.length) return pageHead('Pipeline & Uplift') + emptyCard('Tidak ada pipeline/inisiatif bernilai', 'Tidak ditemukan sheet berisi nilai uplift, probabilitas, atau nilai tertimbang.');
    return pageHead('Pipeline & Uplift') + sheets.map((sh, idx) => {
      const a = sh.analysis;
      const units = a.byUnit.slice(0, 15);
      const hasSrc = a.items.some((i) => i.source);
      after.push(() => barChart($(`#pipe${idx}`), units.map((u) => u.name), [
        { label: 'Nilai target', data: units.map((u) => u.value), backgroundColor: series(1) },
        { label: 'Nilai tertimbang (wajar)', data: units.map((u) => u.weighted), backgroundColor: series(2) },
      ], fmtRp));
      return `<h2 class="section">${esc(sh.title)}<span class="hint">${esc(sh.name)}</span></h2>
        <div class="kpis">
          <div class="card kpi"><div class="label">Total ${esc(a.valueLabel)}</div><div class="value num">${esc(fmtRp(a.total))}</div><div class="unit">${a.items.length} inisiatif</div></div>
          <div class="card kpi"><div class="label">Nilai tertimbang wajar</div><div class="value num">${esc(fmtRp(a.weighted))}</div><div class="unit">${esc(fmtPct(a.total ? (a.weighted / a.total) * 100 : null))} dari total · probabilitas dibatasi 100%</div></div>
          ${a.weightedFile ? `<div class="card kpi"><div class="label">Nilai tertimbang menurut file</div><div class="value num">${esc(fmtRp(a.weightedFile))}</div><div class="unit">${Math.abs(a.weightedFile - a.weighted) > a.weighted * 0.2 ? '<b style="color:var(--critical-ink)">menyimpang — cek probabilitas tidak wajar</b>' : 'konsisten'}</div></div>` : ''}
          ${a.actual ? `<div class="card kpi"><div class="label">Realisasi tercatat</div><div class="value num">${esc(fmtRp(a.actual))}</div></div>` : ''}
        </div>
        <div class="cols-2" style="margin-top:14px">
          <div class="card"><h3>Per unit / pemilik (15 terbesar)</h3>${legend([['Nilai target', series(1)], ['Nilai tertimbang', series(2)]])}
            <div class="chart-box" style="height:${Math.max(200, units.length * 44 + 60)}px"><canvas id="pipe${idx}" role="img" aria-label="Nilai pipeline per unit"></canvas></div></div>
          <div class="card"><h3>Status inisiatif</h3><div class="table-wrap"><table><thead><tr><th>Tahap</th><th class="r">Jumlah</th><th class="r">Nilai</th><th class="r">Porsi</th></tr></thead><tbody>
            ${a.byStage.map((s) => `<tr><td>${pill(STAGE_LABEL[s.stage] || s.stage, STAGE_CLS[s.stage])}</td><td class="r">${s.count}</td><td class="r">${esc(fmtRp(s.value))}</td><td class="r">${esc(fmtPct((s.value / a.total) * 100, 0))}</td></tr>`).join('')}
            </tbody></table></div></div>
        </div>
        <h2 class="section">Daftar inisiatif</h2>
        <div class="table-wrap"><table><thead><tr>${hasSrc ? '<th>Sumber</th>' : ''}<th>Unit</th><th>Inisiatif</th><th class="r">Nilai</th><th class="r">Probabilitas / capaian</th><th class="r">Tertimbang</th><th>Tahap</th><th>Catatan</th></tr></thead><tbody>
        ${a.items.map((i) => `<tr class="${i.stage === 'anomali' ? 'row-flag' : ''}">${hasSrc ? `<td><span class="tag" style="margin-left:0">${esc(i.source || '–')}</span></td>` : ''}<td title="${esc(i.unitFull)}"><b>${esc(i.unit)}</b></td><td>${esc(i.label)}</td><td class="r">${esc(fmtRp(i.value))}</td>
          <td class="r">${esc(isNum(i.prob) ? fmtPct(i.prob, 1) : '–')}</td><td class="r">${esc(fmtRp(i.weighted))}</td><td>${pill(STAGE_LABEL[i.stage], STAGE_CLS[i.stage])}</td><td class="muted">${esc(i.note || '')}</td></tr>`).join('')}
        </tbody></table></div>`;
    }).join('');
  }

  // ───────── Trend ─────────
  function pageTrend(after) {
    const blocks = [];
    sheetsOf('timeseries').forEach((sh, i) => {
      const a = sh.analysis;
      const ss = a.series.slice(0, 3);
      blocks.push(`<div class="card"><h3>${esc(sh.title)} — per ${esc(a.dateLabel)}</h3>${legend(ss.map((s, k) => [s.label, series(k + 1)]))}<div class="chart-box"><canvas id="ts${i}"></canvas></div></div>`);
      (a.achievement || []).filter((m) => m.unit !== 'pct' && m.byDim.length >= 2).slice(0, 2).forEach((m, k) => {
        blocks.push(`<div class="card"><h3>Capaian kumulatif per ${esc(a.dimLabel)} — ${esc(m.measure)}</h3>${legend([['Capaian vs target', series(1)], ['Target 100%', '', true]])}<div class="chart-box" style="height:${Math.max(200, m.byDim.length * 40 + 60)}px"><canvas id="tsa${i}_${k}"></canvas></div></div>`);
        after.push(() => barChart($(`#tsa${i}_${k}`), m.byDim.map((x) => x.name), [{ label: 'Capaian', data: m.byDim.map((x) => x.ach), backgroundColor: series(1) }], (v) => fmtPct(v, 0), { plugins: [refLine(100)] }));
      });
      after.push(() => lineChart($(`#ts${i}`), a.points.map((p) => fmtDate(p.period)), ss.map((s, k) => ({ label: s.label, data: a.points.map((p) => p[s.key] ?? null), borderColor: series(k + 1), backgroundColor: series(k + 1) })), (v) => fmtVal(v, ss[0]?.unit)));
    });
    sheetsOf('kpi').forEach((sh, i) => {
      const rows = (sh.analysis.headline || []).filter((r) => r.series && r.series.length >= 2);
      rows.slice(0, 6).forEach((r, k) => {
        blocks.push(`<div class="card"><h3>${esc(r.label)} — realisasi per periode</h3><div class="chart-box"><canvas id="kts${i}_${k}"></canvas></div></div>`);
        after.push(() => lineChart($(`#kts${i}_${k}`), r.series.map((p) => fmtDate(p.date)), [{ label: r.label, data: r.series.map((p) => p.v), borderColor: series(1), backgroundColor: series(1) }], (v) => fmtVal(v, r.unit)));
      });
    });
    sheetsOf('generic').forEach((sh, i) => (sh.analysis.trend || []).forEach((g, k) => {
      blocks.push(`<div class="card"><h3>${esc(sh.name)}: ${esc(g.label)}</h3><div class="chart-box"><canvas id="gt${i}_${k}"></canvas></div></div>`);
      after.push(() => lineChart($(`#gt${i}_${k}`), g.points.map((p) => p.label), [{ label: g.label, data: g.points.map((p) => p.v), borderColor: series(1), backgroundColor: series(1) }], fmtNum));
    }));
    const periodInfo = S.ds.sheets.filter((s) => s.timeGroups.length).map((s) => `<li><b>${esc(s.name)}</b>: ${s.timeGroups.map((g) => `${esc(g.label)} (${g.periods.length} kolom periode: ${esc(g.periods.slice(0, 4).join(', '))}${g.periods.length > 4 ? ', …' : ''})`).join('; ')}</li>`).join('');
    return pageHead('Tren') + (blocks.length ? `<div class="grid g2">${blocks.join('')}</div>` :
      `<div class="card"><h3>Belum ada deret waktu yang cukup</h3><p class="muted">Tren membutuhkan minimal 2 periode berisi data. Kolom periode yang terdeteksi:</p><ul>${periodInfo || '<li class="muted">Tidak ada</li>'}</ul>
      <p class="muted">Isi kolom realisasi per tanggal pada setiap siklus pemutakhiran agar tren otomatis tampil.</p></div>`);
  }

  // ───────── Governance ─────────
  function pageGovernance() {
    const sheets = sheetsOf('tracker');
    if (!sheets.length) return pageHead('Tata Kelola') + emptyCard('Tidak ada tracker', 'Tidak ditemukan sheet berisi status/PIC/tenggat.');
    return pageHead('Tata Kelola') + sheets.map((sh) => {
      const a = sh.analysis;
      const statuses = Object.entries(a.statusCounts);
      return `<h2 class="section">${esc(sh.title)}<span class="hint">${esc(sh.name)}</span></h2>
        <div class="kpis" style="margin-bottom:12px">
          <div class="card kpi"><div class="label">Total item</div><div class="value">${a.total}</div></div>
          <div class="card kpi"><div class="label">Terisi</div><div class="value">${a.filled}</div><div class="unit">${a.template ? pill('TEMPLATE BELUM DIISI', 'warning') : ''}</div></div>
          <div class="card kpi"><div class="label">Lewat tenggat</div><div class="value" style="color:${a.overdue ? 'var(--critical-ink)' : 'inherit'}">${a.overdue}</div><div class="unit">tanggal sudah lewat, status belum selesai</div></div>
          <div class="card kpi"><div class="label">Distribusi status</div><div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px">${statuses.map(([k, v]) => pill(`${k}: ${v}`, 'neutral')).join('') || '<span class="muted">Belum ada status</span>'}</div></div>
        </div>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Item</th><th>PIC</th><th>Tanggal/Tenggat</th><th>Status</th><th>Progres</th></tr></thead><tbody>
          ${a.items.slice(0, 60).map((i) => `<tr class="${i.overdue ? 'row-flag' : ''}"><td>${esc(i.id ?? '')}</td><td>${esc(i.label)}</td><td>${esc(i.pic || '–')}</td><td>${esc(fmtDate(i.due))}${i.overdue ? ' <span class="tag crit">lewat</span>' : ''}</td><td>${i.status ? pill(i.status, i.done ? 'good' : i.overdue ? 'critical' : 'neutral') : '<span class="muted">–</span>'}</td><td class="r">${isNum(i.progress) ? esc(fmtPct(i.progress, 0)) : '–'}</td></tr>`).join('')}
        </tbody></table></div>`;
    }).join('');
  }

  // ───────── Quality ─────────
  function pageQuality() {
    const d = S.ds, q = d.quality;
    const sev = S.f.sev || '';
    const issues = d.issues.filter((i) => !sev || i.severity === sev);
    const TYPE = { kpi: 'Target vs realisasi', pipeline: 'Pipeline / inisiatif', tracker: 'Tracker / jadwal', timeseries: 'Deret waktu', generic: 'Tabel umum', reference: 'Referensi / petunjuk', empty: 'Kosong' };
    return pageHead('Kualitas Data') +
      `<div class="kpis"><div class="card kpi"><div class="label">Skor keandalan</div><div class="value">${q.score}<span class="unit"> /100</span></div><div class="unit">${esc(q.label)}</div></div>
        <div class="card kpi"><div class="label">Kelengkapan sel</div><div class="value">${esc(fmtPct(q.completeness, 0))}</div><div class="unit">kolom periode yang belum tiba tidak dihitung</div></div>
        <div class="card kpi"><div class="label">Temuan kritis</div><div class="value" style="color:var(--critical-ink)">${issueCount('critical')}</div><div class="unit">wajib dikoreksi sebelum rapat</div></div>
        <div class="card kpi"><div class="label">Peringatan</div><div class="value">${issueCount('warning')}</div></div></div>
      <h2 class="section">Temuan</h2>
      <div class="filters no-print"><label>Tingkat<select data-filter="sev"><option value="">Semua</option><option value="critical" ${sev === 'critical' ? 'selected' : ''}>Kritis</option><option value="warning" ${sev === 'warning' ? 'selected' : ''}>Peringatan</option><option value="info" ${sev === 'info' ? 'selected' : ''}>Info</option></select></label></div>
      <div class="table-wrap"><table><thead><tr><th>Tingkat</th><th>Sheet</th><th>Temuan</th></tr></thead><tbody>
        ${issues.map((i) => `<tr><td>${sevPill(i.severity)}</td><td>${esc(i.sheet)}</td><td>${esc(i.message)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Tidak ada temuan.</td></tr>'}</tbody></table></div>
      <h2 class="section">Profil sheet — bagaimana sistem membaca file</h2>
      <div class="table-wrap"><table><thead><tr><th>Sheet</th><th>Dikenali sebagai</th><th class="r">Baris data</th><th class="r">Kolom</th><th class="r">Header di baris</th><th class="r">Kelengkapan</th><th>Kolom kunci terdeteksi</th></tr></thead><tbody>
        ${d.sheets.map((s) => `<tr><td><b>${esc(s.name)}</b>${s.hidden ? '<span class="tag">tersembunyi</span>' : ''}</td><td>${esc(TYPE[s.type] || s.type)}${s.template ? '<span class="tag warn">template</span>' : ''}</td><td class="r">${s.stats.rows}</td><td class="r">${s.stats.cols}</td><td class="r">${s.headerRow ?? '–'}</td>
          <td class="r">${esc(fmtPct(s.stats.expected ? (s.stats.filledCells / s.stats.expected) * 100 : null, 0))}</td><td class="muted">${esc(Object.entries(s.roles).map(([k, v]) => `${k}: ${v}`).join(' · '))}</td></tr>`).join('')}</tbody></table></div>`;
  }

  // ───────── Data explorer ─────────
  function explorerRows() {
    const sh = S.ds.sheets[S.explorer.sheet] || S.ds.sheets[0];
    const ex = sh.explorer;
    let rows = ex.rows;
    const q = S.explorer.q.trim().toLowerCase();
    if (q) rows = rows.filter((r) => ex.columns.some((c) => String(r[c.key] ?? '').toLowerCase().includes(q)));
    if (S.explorer.sort) {
      const k = S.explorer.sort, dir = S.explorer.dir;
      rows = [...rows].sort((a, b) => {
        const x = a[k], y = b[k];
        if (x == null) return 1; if (y == null) return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'id')) * dir;
      });
    }
    return { sh, ex, rows };
  }
  const cellFmt = (v, c) => (v == null ? '' : typeof v === 'number' ? (c.unit === 'pct' ? fmtPct(v, 2) : nf(v, Math.abs(v) < 100 && v % 1 ? 2 : 0)) : c.type === 'date' ? fmtDate(v) : v);
  function pageData() {
    const { sh, ex, rows } = explorerRows();
    const per = 50, pages = Math.max(1, Math.ceil(rows.length / per));
    const page = Math.min(S.explorer.page, pages - 1);
    const cols = ex.columns.filter((c) => c.type !== 'empty' || S.explorer.showEmpty);
    return pageHead('Data Explorer') +
      `<div class="tabs no-print">${S.ds.sheets.map((s, i) => `<button class="tab ${i === S.explorer.sheet ? 'active' : ''}" data-action="ex-sheet" data-i="${i}">${esc(s.name)}</button>`).join('')}</div>
      <div class="filters no-print"><label>Cari<input type="search" id="exSearch" value="${esc(S.explorer.q)}" placeholder="Cari di semua kolom…"></label>
        <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" data-action="ex-empty" ${S.explorer.showEmpty ? 'checked' : ''}> Tampilkan kolom kosong</label>
        <button class="btn btn-sm reset" data-action="ex-csv">Unduh CSV</button></div>
      <div class="meta" style="margin-bottom:8px">${esc(sh.title)} · ${rows.length} baris${ex.truncated ? ' (dibatasi 3.000 baris pertama)' : ''} · header di baris ${sh.headerRow ?? '–'}</div>
      <div class="table-wrap" style="max-height:70vh"><table><thead><tr><th class="r">Baris</th>${cols.map((c) => `<th class="sortable ${c.type === 'number' ? 'r' : ''}" data-action="ex-sort" data-k="${esc(c.key)}" title="Kolom ${esc(c.letter)}${c.role ? ' · ' + esc(c.role) : ''}">${esc(c.name)}${S.explorer.sort === c.key ? (S.explorer.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody>
      ${rows.slice(page * per, page * per + per).map((r) => `<tr><td class="r muted">${r._row}</td>${cols.map((c) => `<td class="${typeof r[c.key] === 'number' ? 'r' : ''}">${esc(cellFmt(r[c.key], c))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length + 1}" class="muted">Tidak ada data.</td></tr>`}
      </tbody></table></div>
      <div class="pager no-print"><button class="btn btn-sm" data-action="ex-page" data-d="-1" ${page <= 0 ? 'disabled' : ''}>‹ Sebelumnya</button><span>Halaman ${page + 1} / ${pages}</span><button class="btn btn-sm" data-action="ex-page" data-d="1" ${page >= pages - 1 ? 'disabled' : ''}>Berikutnya ›</button></div>`;
  }
  function exportCsv() {
    const { sh, ex, rows } = explorerRows();
    const cols = ex.columns;
    const q = (v) => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = '﻿' + [['Baris', ...cols.map((c) => c.name)].map(q).join(';'), ...rows.map((r) => [r._row, ...cols.map((c) => r[c.key])].map(q).join(';'))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${sh.name.replace(/[^\w-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ───────── Merge (Gabung Data) ─────────
  const originals = () => S.list.filter((d) => !d.merged);
  const normEnt = (e) => String(e || '').toLowerCase().replace(/\s+/g, ' ').trim();
  function suggestMode(items) {
    if (items.length < 2) return null;
    const ents = items.map((d) => normEnt(d.entity));
    const same = ents.every((e) => e && e === ents[0]);
    const dates = new Set(items.map((d) => d.asOf || ''));
    if (same && dates.size > 1) return { mode: 'compare', why: `Semua file berisi entitas yang sama (${items[0].entity}) dengan tanggal data berbeda — cocok untuk melihat perkembangan antar periode.` };
    if (same) return { mode: 'compare', why: `Semua file berisi entitas yang sama (${items[0].entity}). Jika ini pembaruan berkala, bandingkan periode; menjumlahkannya akan menghitung ganda.` };
    const names = [...new Set(items.map((d) => d.entity).filter(Boolean))];
    return { mode: 'sum', why: names.length >= 2 ? `File berisi entitas berbeda (${names.slice(0, 4).join(', ')}${names.length > 4 ? ', …' : ''}) — angka nominal dijumlahkan menjadi total gabungan.` : 'Entitas tidak dapat dipastikan sama — angka nominal dijumlahkan menjadi total gabungan.' };
  }
  function pageMerge() {
    const M = S.merge;
    const files = originals();
    for (const id of [...M.sel]) if (!files.some((d) => d.id === id && d.hasFile)) M.sel.delete(id);
    const chosen = files.filter((d) => M.sel.has(d.id));
    const sug = suggestMode(chosen);
    const mode = M.mode || sug?.mode || 'sum';
    const usable = files.filter((d) => d.hasFile);
    const allOn = usable.length && usable.every((d) => M.sel.has(d.id));
    const replacing = M.replaceId && S.list.find((d) => d.id === M.replaceId);
    const merged = S.list.filter((d) => d.merged);
    const opt = (m, title, text) => `<label class="mode-opt ${mode === m ? 'on' : ''}"><input type="radio" name="mmode" data-action="m-mode" data-mode="${m}" ${mode === m ? 'checked' : ''}>
      <span><b>${esc(title)}${sug?.mode === m ? ' <span class="tag">disarankan</span>' : ''}</b><span class="muted">${esc(text)}</span></span></label>`;
    return `<div class="page-head"><div><h1>Gabung Data</h1><div class="meta">Pilih beberapa file yang sudah diunggah sebagai basis data analisis — hasilnya satu dashboard gabungan (total konsolidasi atau perbandingan antar periode).</div></div></div>
      ${replacing ? `<div class="card" style="border-color:var(--accent);margin-bottom:14px">${I.layers} Mengubah sumber dataset gabungan <b>${esc(replacing.filename)}</b>. Hasil akan menggantikan analisis gabungan tersebut. <a href="#/gabung" data-action="m-cancel">Batal — buat gabungan baru</a></div>` : ''}
      <div class="drop compact" data-action="pick-multi">${I.upload}<div><h3>Tambah file Excel</h3><div class="muted">Seret & lepas atau klik — boleh beberapa file sekaligus. File yang baru diunggah langsung dicentang.</div></div></div>
      <h2 class="section">1 · Pilih sumber data<span class="hint">${chosen.length} dari ${files.length} file dipilih</span></h2>
      ${files.length ? `<div class="table-wrap checklist"><table><thead><tr><th class="c"><input type="checkbox" data-action="m-all" aria-label="Pilih semua" ${allOn ? 'checked' : ''} ${usable.length ? '' : 'disabled'}></th><th>File</th><th>Entitas / judul</th><th>Data per</th><th class="r">Sheet</th><th>Kualitas</th><th>Diunggah</th></tr></thead><tbody>
        ${files.map((d) => {
          const on = M.sel.has(d.id);
          return `<tr class="${on ? 'sel' : ''} ${d.hasFile ? '' : 'off'}"><td class="c"><input type="checkbox" id="mc_${esc(d.id)}" data-action="m-toggle" data-id="${esc(d.id)}" ${on ? 'checked' : ''} ${d.hasFile ? '' : 'disabled'} aria-label="Pilih ${esc(d.filename)}"></td>
            <td><label class="row-label" for="mc_${esc(d.id)}"><b>${esc(d.filename)}</b>${d.hasFile ? '' : '<span class="tag warn" title="File ini diunggah sebelum fitur gabung tersedia; file aslinya tidak tersimpan">unggah ulang untuk digabung</span>'}</label></td>
            <td>${d.entity ? `<b>${esc(d.entity)}</b><div class="muted" style="font-size:12px">${esc(d.title)}</div>` : esc(d.title)}</td><td>${esc(fmtDate(d.asOf))}</td><td class="r">${d.sheetCount}</td>
            <td>${pill(`${d.quality.score} · ${d.quality.label}`, d.quality.score >= 80 ? 'good' : d.quality.score >= 60 ? 'warning' : 'critical')}</td><td>${esc(fmtDateTime(d.uploadedAt))}</td></tr>`;
        }).join('')}</tbody></table></div>` : emptyCard('Belum ada file', 'Unggah minimal 2 file Excel untuk digabungkan.')}
      <h2 class="section">2 · Cara menggabungkan</h2>
      <div class="mode-opts">
        ${opt('sum', 'Konsolidasi (dijumlahkan)', 'Untuk entitas berbeda (regional, cabang, anak usaha). Indikator nominal dijumlahkan, rasio dihitung rata-rata tertimbang pendapatan; tabel sejenis ditumpuk dengan kolom "Sumber File".')}
        ${opt('compare', 'Bandingkan periode', 'Untuk file entitas yang sama pada tanggal berbeda. Snapshot terbaru menjadi angka utama; perubahan realisasi, revisi proyeksi, dan pergeseran status ditampilkan.')}
      </div>
      ${sug ? `<p class="notice">${I.info} ${esc(sug.why)}</p>` : '<p class="muted">Centang minimal 2 file untuk melihat saran mode.</p>'}
      <div class="merge-bar"><label>Nama dataset gabungan (opsional)<input type="text" id="mName" maxlength="120" value="${esc(M.name)}" placeholder="Contoh: Konsolidasi Regional 3 & 4 — Des 2026"></label>
        <button class="btn btn-primary" data-action="m-run" ${chosen.length >= 2 && !M.busy ? '' : 'disabled'}>${M.busy ? '<span class="spinner" style="width:16px;height:16px"></span>' : I.layers}<span>${M.busy ? 'Memproses…' : `${replacing ? 'Perbarui' : 'Gabungkan'} & Analisis (${chosen.length} file)`}</span></button></div>
      ${merged.length ? `<h2 class="section">Dataset gabungan tersimpan</h2><div class="table-wrap"><table><thead><tr><th>Nama</th><th>Mode</th><th class="r">File</th><th>Data per</th><th>Dibuat</th><th></th></tr></thead><tbody>
        ${merged.map((d) => `<tr><td><b>${esc(d.filename)}</b></td><td>${pill(d.merged.modeLabel || d.merged.mode, d.merged.mode === 'compare' ? 'blue' : 'neutral')}</td><td class="r">${d.merged.count}</td><td>${esc(fmtDate(d.asOf))}</td><td>${esc(fmtDateTime(d.uploadedAt))}</td>
          <td style="white-space:nowrap"><button class="btn btn-sm" data-action="open" data-id="${esc(d.id)}">Buka</button> <button class="btn btn-sm" data-action="m-edit" data-id="${esc(d.id)}">Ubah sumber</button> <button class="btn btn-sm" data-action="delete" data-id="${esc(d.id)}">Hapus</button></td></tr>`).join('')}
        </tbody></table></div>` : ''}`;
  }
  function editMerge(id) {
    const d = S.list.find((x) => x.id === id);
    if (!d?.merged) return;
    S.merge = { sel: new Set(d.merged.sourceIds), mode: d.merged.mode, name: d.merged.customName || '', replaceId: id, busy: false };
    if (location.hash !== '#/gabung') location.hash = '#/gabung'; else render();
  }
  async function runMerge() {
    const M = S.merge;
    const chosen = originals().filter((d) => M.sel.has(d.id));
    if (chosen.length < 2 || M.busy) return;
    const mode = M.mode || suggestMode(chosen)?.mode || 'sum';
    M.name = ($('#mName')?.value || '').trim();
    M.busy = true; render();
    try {
      const ds = await api('/api/merge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chosen.map((d) => d.id), mode, name: M.name || undefined, replaceId: M.replaceId || undefined }) });
      S.ds = ds; S.chat = []; S.f = {}; S.ai = { state: 'idle', error: null };
      S.explorer = { sheet: 0, q: '', sort: null, dir: 1, page: 0 };
      S.merge = { sel: new Set(), mode: null, name: '', replaceId: null, busy: false };
      localStorage.setItem('ei:last', ds.id);
      await loadList();
      toast(`${chosen.length} file berhasil digabung — ${ds.merged.modeLabel}`);
      location.hash = '#/ringkasan';
      if (S.config?.ai?.enabled && S.config.ai.auto) runAI();
    } catch (e) {
      M.busy = false;
      toast(e.message, true);
      render();
    }
  }

  // ───────── History ─────────
  function pageHistory() {
    return `<div class="page-head"><div><h1>Riwayat Unggahan</h1><div class="meta">File yang pernah dianalisis tersimpan di server (volume data).</div></div><div style="display:flex;gap:8px"><a class="btn" href="#/gabung">${I.layers}<span>Gabung Data</span></a><button class="btn btn-primary" data-action="pick">${I.upload}<span>Unggah file baru</span></button></div></div>
      ${S.list.length ? `<div class="table-wrap"><table><thead><tr><th>File</th><th>Jenis</th><th>Judul</th><th>Data per</th><th>Diunggah</th><th class="r">Sheet</th><th>Kualitas</th><th>AI</th><th></th></tr></thead><tbody>
      ${S.list.map((d) => `<tr><td><b>${esc(d.filename)}</b></td><td>${d.merged ? pill(`Gabungan ${d.merged.count} file`, 'blue') : `File tunggal${d.hasFile ? '' : '<span class="tag warn" title="File asli tidak tersimpan; unggah ulang untuk dapat digabung">tanpa file asli</span>'}`}</td><td>${esc(d.title)}</td><td>${esc(fmtDate(d.asOf))}</td><td>${esc(fmtDateTime(d.uploadedAt))}</td><td class="r">${d.sheetCount}</td>
        <td>${pill(`${d.quality.score} · ${d.quality.label}`, d.quality.score >= 80 ? 'good' : d.quality.score >= 60 ? 'warning' : 'critical')}</td><td>${d.hasAi ? pill('Ada', 'blue') : '<span class="muted">–</span>'}</td>
        <td style="white-space:nowrap"><button class="btn btn-sm" data-action="open" data-id="${esc(d.id)}">Buka</button> ${d.merged ? `<button class="btn btn-sm" data-action="m-edit" data-id="${esc(d.id)}">Ubah sumber</button> ` : ''}<button class="btn btn-sm" data-action="delete" data-id="${esc(d.id)}">Hapus</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="drop" data-action="pick">${I.upload}<h2>Belum ada file</h2><p class="muted">Klik untuk mengunggah file Excel pertama Anda.</p></div>`}`;
  }

  // ───────── data loading ─────────
  async function loadList() { S.list = await api('/api/datasets'); }
  async function openDataset(id) {
    S.ds = await api(`/api/datasets/${id}`);
    S.chat = []; S.f = {}; S.ai = { state: 'idle', error: null };
    S.explorer = { sheet: 0, q: '', sort: null, dir: 1, page: 0 };
    localStorage.setItem('ei:last', id);
  }
  async function uploadFile(file) {
    if (!file) return;
    if (!/\.(xlsx|xlsm|xls|xlsb|ods|csv)$/i.test(file.name)) return toast('Format tidak didukung. Gunakan .xlsx, .xls, .xlsm, .ods, atau .csv', true);
    destroyCharts();
    $('#content').innerHTML = `<div class="card empty"><div class="loading" style="justify-content:center"><span class="spinner"></span>Membaca & menganalisis <b>${esc(file.name)}</b>…</div></div>`;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const ds = await api('/api/upload', { method: 'POST', body: fd });
      S.ds = ds; S.chat = []; S.f = {}; S.ai = { state: 'idle', error: null };
      S.explorer = { sheet: 0, q: '', sort: null, dir: 1, page: 0 };
      localStorage.setItem('ei:last', ds.id);
      await loadList();
      toast(`${file.name} berhasil dianalisis (${ds.sheetCount} sheet)`);
      if (location.hash !== '#/ringkasan') location.hash = '#/ringkasan'; else render();
      if (S.config?.ai?.enabled && S.config.ai.auto) runAI();
    } catch (e) {
      toast(e.message, true);
      render();
    }
  }

  // Several files (or any upload from the merge page) → upload one by one, then pre-check them for merging.
  async function uploadFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    if (files.length === 1 && S.route !== 'gabung') return uploadFile(files[0]);
    const ok = files.filter((f) => /\.(xlsx|xlsm|xls|xlsb|ods|csv)$/i.test(f.name));
    const skipped = files.length - ok.length;
    const failed = [];
    const done = [];
    destroyCharts();
    for (let i = 0; i < ok.length; i++) {
      $('#content').innerHTML = `<div class="card empty"><div class="loading" style="justify-content:center"><span class="spinner"></span>Mengunggah & menganalisis ${i + 1}/${ok.length}: <b>${esc(ok[i].name)}</b>…</div></div>`;
      const fd = new FormData();
      fd.append('file', ok[i]);
      try { done.push(await api('/api/upload', { method: 'POST', body: fd })); } catch (e) { failed.push(`${ok[i].name} (${e.message})`); }
    }
    await loadList();
    if (S.merge.replaceId == null) S.merge.mode = null;
    for (const d of done) S.merge.sel.add(d.id);
    if (!S.ds && done.length) await openDataset(done[0].id);
    const msg = [done.length ? `${done.length} file diunggah dan dicentang untuk digabung` : '', failed.length ? `gagal: ${failed.join('; ')}` : '', skipped ? `${skipped} file format tidak didukung` : ''].filter(Boolean).join(' · ');
    toast(msg || 'Tidak ada file diunggah', !done.length || failed.length > 0);
    if (location.hash !== '#/gabung') location.hash = '#/gabung'; else render();
  }

  // ───────── events ─────────
  const keepName = () => { const el = $('#mName'); if (el) S.merge.name = el.value; };
  function route() {
    const r = (location.hash.replace(/^#\/?/, '') || 'ringkasan').split('?')[0];
    S.route = ROUTES.some(([id]) => id === r) ? r : 'ringkasan';
    render();
    $('#content').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-action]');
    if (!t) return;
    const act = t.dataset.action;
    if (act === 'pick' || act === 'pick-multi') $('#fileInput').click();
    else if (act === 'm-toggle') { const id = t.dataset.id; if (t.checked) S.merge.sel.add(id); else S.merge.sel.delete(id); if (!S.merge.replaceId) S.merge.mode = null; keepName(); render(); }
    else if (act === 'm-all') { const ids = originals().filter((d) => d.hasFile).map((d) => d.id); S.merge.sel = t.checked ? new Set(ids) : new Set(); if (!S.merge.replaceId) S.merge.mode = null; keepName(); render(); }
    else if (act === 'm-mode') { S.merge.mode = t.dataset.mode; keepName(); render(); }
    else if (act === 'm-run') runMerge();
    else if (act === 'm-edit') { e.preventDefault(); editMerge(t.dataset.id); }
    else if (act === 'm-cancel') { e.preventDefault(); S.merge = { sel: new Set(), mode: null, name: '', replaceId: null, busy: false }; render(); }
    else if (act === 'print') window.print();
    else if (act === 'ai-run') runAI(false);
    else if (act === 'ai-refresh') runAI(true);
    else if (act === 'ask-chip') ask(t.dataset.q);
    else if (act === 'reset-filters') { S.f = {}; render(); }
    else if (act === 'ex-sheet') { S.explorer = { sheet: +t.dataset.i, q: '', sort: null, dir: 1, page: 0 }; render(); }
    else if (act === 'ex-sort') { const k = t.dataset.k; S.explorer.dir = S.explorer.sort === k ? -S.explorer.dir : 1; S.explorer.sort = k; render(); }
    else if (act === 'ex-page') { S.explorer.page = Math.max(0, S.explorer.page + +t.dataset.d); render(); }
    else if (act === 'ex-empty') { S.explorer.showEmpty = t.checked; render(); }
    else if (act === 'ex-csv') exportCsv();
    else if (act === 'open') { await openDataset(t.dataset.id); location.hash = '#/ringkasan'; render(); }
    else if (act === 'delete') {
      if (!confirm('Hapus dataset ini dari server?')) return;
      await api(`/api/datasets/${t.dataset.id}`, { method: 'DELETE' });
      if (S.ds && S.ds.id === t.dataset.id) { S.ds = null; localStorage.removeItem('ei:last'); }
      S.merge.sel.delete(t.dataset.id);
      if (S.merge.replaceId === t.dataset.id) S.merge.replaceId = null;
      await loadList(); render();
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.filter) {
      S.f[t.dataset.filter] = t.dataset.filter === 'kpiSheet' ? +t.value : t.value;
      if (t.dataset.filter === 'kpiSheet') S.f.group = '';
      render();
    }
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'exSearch') {
      S.explorer.q = e.target.value; S.explorer.page = 0;
      clearTimeout(S._st);
      S._st = setTimeout(() => { const pos = e.target.selectionStart; render(); const el = $('#exSearch'); el.focus(); el.setSelectionRange(pos, pos); }, 250);
    }
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'askForm') { e.preventDefault(); const v = $('#askInput').value; ask(v); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'askInput' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(e.target.value); }
  });
  $('#uploadBtn').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', (e) => { uploadFiles(e.target.files); e.target.value = ''; });
  $('#printBtn').addEventListener('click', () => window.print());
  $('#toggleSidebar').addEventListener('click', () => { $('#shell').classList.toggle('collapsed'); setTimeout(() => S.charts.forEach((c) => c.resize()), 220); });
  $('#themeBtn').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('ei:theme', dark ? 'dark' : 'light');
    render();
  });
  $('#datasetSelect').addEventListener('change', async (e) => { await openDataset(e.target.value); render(); });
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; $('#dropOverlay').classList.add('show'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropOverlay').classList.remove('show'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('#dropOverlay').classList.remove('show'); uploadFiles(e.dataTransfer.files); });
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeprint', () => S.charts.forEach((c) => c.resize()));

  // ───────── boot ─────────
  (async () => {
    const theme = localStorage.getItem('ei:theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    try {
      S.config = await api('/api/config');
      await loadList();
      const last = localStorage.getItem('ei:last');
      const pick = S.list.find((d) => d.id === last) || S.list[0];
      if (pick) await openDataset(pick.id);
    } catch (e) { toast(e.message, true); }
    route();
  })();
})();
