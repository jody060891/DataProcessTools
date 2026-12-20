// Semantic layer: what does each column mean? (target / actual / forecast / status / PIC …)
// Patterns are bilingual (Bahasa Indonesia + English) so differently formatted files still map.
import { MONTHS, norm, pad2 } from './util.js';

const MON = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const RE_DMY = new RegExp(`(\\d{1,2})\\s*[-/ ]?\\s*(${MON})\\.?(?:\\s*'?(\\d{4}|\\d{2})\\b)?`, 'i');
const RE_MY = new RegExp(`\\b(${MON})\\.?\\s*'?(\\d{4})\\b`, 'i');
const RE_ISO = /\b(20\d{2})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?\b/;
const RE_MONTH_ONLY = new RegExp(`^(${MON})$`, 'i');
const RE_Q = /\b(?:q|tw|triwulan\s?|kuartal\s?)([1-4])\b(?:\s*(20\d{2}))?/i;

/** Ordered: the first matching role wins, so specific patterns come first. */
const ROLE_RULES = [
  ['deadline', /target selesai|tenggat|deadline|due date|go-?live|target realisasi|batas waktu|jatuh tempo/],
  ['weighted', /tertimbang|weighted/],
  ['probability', /probabilit|likelihood|confidence|kemungkinan/],
  ['gap', /\bgap\b|deviasi|selisih|variance|\bvarian\b/],
  ['achievement', /pencapaian|achievement|% ?capai|capaian ?\(?%|\bach\b/],
  ['forecast', /proyeksi|forecast|prognos|outlook|estimasi|perkiraan|projected|projection/],
  ['actual', /realisasi|actual|aktual|capaian|\breal\b|ytd/],
  ['prior', /tahun lalu|prior year|last year|\bly\b|\byoy\b/],
  ['uplift', /uplift|tambahan|potensi|pipeline|dampak pendapatan|dampak laba|kontribusi/],
  ['target', /\brkap\b|\brka\b|target|budget|anggaran|rencana|\bplan\b/],
  ['progress', /progres|progress|% ?selesai|completion/],
  ['status', /status/],
  ['pic', /\bpic\b|penanggung ?jawab|\bowner\b|person in charge|\bpj\b/],
  ['date', /tanggal|\bdate\b|periode|period|bulan|month|\btgl\b|waktu|tahun|year/],
  ['direction', /arah positif|\barah\b|direction|polaritas|polarity/],
  ['note', /catatan|keterangan|penyebab|hambatan|risiko|risk|mitigasi|tindak ?lanjut|keputusan|eskalasi|\bisu\b|issue|dampak jika|bukti|update terakhir|asumsi|deskripsi|description|remark|milestone|output|tindakan|dukungan|aksi|action|komentar|comment|fokus|kebutuhan/],
  ['indicator', /indikator|\bkpi\b|metric|uraian|parameter|komponen|\bakun\b|\bcoa\b|measure|ukuran/],
  ['dimension', /area|unit|cabang|wilayah|regional|region|lokasi|location|entity|entitas|segmen|segment|layanan|service|inisiatif|initiative|terminal|pelabuhan|port|customer|pelanggan|produk|product|kategori|category|jenis|tipe|type|divisi|nama|name|siklus|fungsi|bagian|anak usaha|subsidiary|kapal|vessel|komoditas|commodity|proyek|project|program/],
  ['id', /^(no\.?|nomor|id|kode|code|#|no urut|no\. urut|ref)$/],
];

const NUMERIC_ROLES = new Set(['target', 'actual', 'forecast', 'gap', 'achievement', 'prior', 'uplift', 'weighted', 'probability', 'progress']);
const TEXT_ROLES = new Set(['status', 'pic', 'note', 'indicator', 'dimension', 'direction']);

function guessYear(table) {
  const m = `${table.title} ${table.description} ${table.name}`.match(/\b(20\d{2})\b/);
  return m ? +m[1] : new Date().getFullYear();
}

/** Parse a date expression inside a header. Returns { iso, prefix, label } or null. */
export function parseHeaderDate(header, defYear) {
  const h = String(header);
  let m, iso, matched;
  if ((m = h.match(RE_ISO))) {
    iso = `${m[1]}-${pad2(m[2])}${m[3] ? '-' + pad2(m[3]) : ''}`; matched = m[0];
  } else if ((m = h.match(RE_DMY))) {
    const mon = MONTHS[m[2].toLowerCase()];
    let y = m[3] ? +m[3] : defYear;
    if (y < 100) y += 2000;
    iso = `${y}-${pad2(mon)}-${pad2(m[1])}`; matched = m[0];
  } else if ((m = h.match(RE_MY))) {
    iso = `${m[2]}-${pad2(MONTHS[m[1].toLowerCase()])}`; matched = m[0];
  } else if ((m = h.trim().match(RE_MONTH_ONLY))) {
    iso = `${defYear}-${pad2(MONTHS[m[1].toLowerCase()])}`; matched = m[0];
  } else if ((m = h.match(RE_Q))) {
    const y = m[2] ? +m[2] : defYear;
    iso = `${y}-${pad2(+m[1] * 3)}`; matched = m[0];
  } else return null;
  const prefix = norm(h.replace(matched, ' ').replace(/\(.*?\)/g, ' ').replace(/\b20\d{2}\b/g, ' ').replace(/\(\d+\)$/, ''))
    .replace(/[^a-z ./]/g, ' ').replace(/\s+/g, ' ').trim();
  return { iso, prefix, matched: matched.trim() };
}

/** Wide time-series: contiguous numeric/empty columns sharing a prefix with a date in the header. */
export function detectTimeColumns(table) {
  const year = guessYear(table);
  table.timeGroups = [];
  const cols = table.columns;
  let run = [];
  const flush = () => {
    if (run.length >= 2) {
      const prefix = run[0].ts.prefix;
      const group = {
        id: `g${table.timeGroups.length}`,
        label: run[0].name.replace(run[0].ts.matched, '').replace(/\s+/g, ' ').trim() || 'Periode',
        prefix,
        role: roleFromText(prefix) || 'value',
        cols: run.map((c) => c.key),
      };
      run.forEach((c) => { c.ts.group = group.id; });
      // Data-quality checks on the period sequence
      const dates = run.map((c) => c.ts.iso);
      const dup = dates.filter((d, i) => dates.indexOf(d) !== i);
      if (dup.length) table.issues.push({ severity: 'warning', message: `Kolom periode ganda pada "${group.label}": ${[...new Set(dup)].join(', ')}.` });
      if (dates.some((d, i) => i && d < dates[i - 1])) table.issues.push({ severity: 'warning', message: `Urutan kolom periode "${group.label}" tidak kronologis.` });
      table.timeGroups.push(group);
    } else run.forEach((c) => delete c.ts);
    run = [];
  };
  for (const col of cols) {
    const ts = col.type === 'number' || col.type === 'empty' ? parseHeaderDate(col.rawHeader || col.name, year) : null;
    if (ts && (!run.length || run[0].ts.prefix === ts.prefix)) { col.ts = ts; run.push(col); }
    else {
      flush();
      if (ts) { col.ts = ts; run.push(col); }
    }
  }
  flush();
}

function compatible(role, type) {
  if (!type || type === 'empty') return true;
  if (NUMERIC_ROLES.has(role)) return type === 'number';
  if (TEXT_ROLES.has(role)) return type === 'text';
  return true;
}

function roleFromText(text, type) {
  const t = norm(text);
  for (const [role, re] of ROLE_RULES) if (re.test(t) && compatible(role, type)) return role;
  return null;
}

/** Unit detection from header: idr / pct / num, plus declared scale (e.g. "Rp M" = miliar). */
export function detectUnit(col) {
  const h = norm(col.name);
  let unit = 'num';
  if (col.pctFormatted || /%|persen|percent|probabilit|progres|progress|rasio|ratio|margin|\bbopo\b|\broa\b|\broi\b|\broe\b|yield|utilisasi|utilization|occupancy|bor\b|yor\b/.test(h)) unit = 'pct';
  else if (/\brp\b|rupiah|\bidr\b|pendapatan|revenue|laba|profit|ebitda|biaya|beban|cost|expense|uplift|nilai|tertimbang|anggaran|budget|rkap|realisasi|proyeksi|dampak pendapatan|dampak laba|gap vs/.test(h)) unit = 'idr';
  let scale = 1;
  if (/\(rp ?m\)|rp ?miliar|rp ?milyar|\bmiliar\b|\bmilyar\b|\bbillion\b|\bbn\b|rp ?m\b/.test(h)) scale = 1e9;
  else if (/\btriliun\b|\btrillion\b|rp ?t\b/.test(h)) scale = 1e12;
  else if (/\bjuta\b|\bjt\b|\bmillion\b|\bmn\b/.test(h)) scale = 1e6;
  else if (/\bribu\b|\bthousand\b|\brb\b/.test(h)) scale = 1e3;
  col.declaredScale = scale;
  return unit;
}

export function detectRoles(table) {
  const roles = {};
  const candidates = {};
  for (const col of table.columns) {
    if (col.ts) continue;
    const role = roleFromText(col.name, col.type);
    col.role = role;
    if (!role) continue;
    (candidates[role] ||= []).push(col);
  }
  // id columns are often numbered "No"
  for (const [role, cols] of Object.entries(candidates)) {
    if (role === 'dimension' || role === 'note') continue;
    roles[role] = [...cols].sort((a, b) => b.filled - a.filled)[0].key;
  }
  const textCols = table.columns.filter((c) => c.type === 'text' && !c.ts);
  // Dimensions: explicit dimension/indicator columns, else short-ish text columns.
  let dims = (candidates.dimension || []).filter((c) => c.type === 'text');
  if (!dims.length && !roles.indicator) {
    dims = textCols.filter((c) => c.avgLen <= 60 && !['note', 'status', 'pic', 'direction'].includes(c.role)).slice(0, 2);
  }
  roles.dims = dims.map((c) => c.key);
  roles.notes = (candidates.note || []).filter((c) => c.type !== 'number').map((c) => c.key);
  // Fallback: a numeric value column for generic analysis
  table.roles = roles;
}
