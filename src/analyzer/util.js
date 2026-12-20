// Shared helpers: number formatting (Indonesian conventions), text normalisation.

export const nf = (v, d = 0) =>
  Number(v).toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Rupiah with Indonesian magnitude suffixes: T = triliun, M = miliar, Jt = juta. */
export function fmtRp(v) {
  if (v == null || !Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '';
  if (a >= 1e12) return `${s}Rp ${nf(a / 1e12, 2)} T`;
  if (a >= 1e9) return `${s}Rp ${nf(a / 1e9, a >= 1e11 ? 1 : 2)} M`;
  if (a >= 1e6) return `${s}Rp ${nf(a / 1e6, 1)} Jt`;
  return `${s}Rp ${nf(a, 0)}`;
}

export function fmtNum(v) {
  if (v == null || !Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a >= 1e12) return `${nf(v / 1e12, 2)} T`;
  if (a >= 1e9) return `${nf(v / 1e9, 2)} M`;
  if (a >= 1e6) return `${nf(v / 1e6, 2)} Jt`;
  return nf(v, a < 10 && a % 1 ? 2 : a % 1 ? 1 : 0);
}

export const fmtPct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '–' : `${nf(v, d)}%`);

export function fmtVal(v, unit) {
  if (unit === 'idr') return fmtRp(v);
  if (unit === 'pct') return fmtPct(v, 2);
  return fmtNum(v);
}

export const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Indicator key used to match the same metric across sheets: drop units in brackets. */
export const metricKey = (s) =>
  norm(s)
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function median(arr) {
  const a = arr.filter(isNum).map(Math.abs).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export const sum = (arr) => arr.filter(isNum).reduce((s, v) => s + v, 0);

export const colLetter = (c) => {
  let s = '';
  c += 1;
  while (c > 0) {
    const m = (c - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s;
};

/** Placeholder ("belum diisi") tokens commonly left in templates. */
export const PLACEHOLDER_RE =
  /^(\.{2,}|…+|\?+|\(diisi\)|diisi|n\/?a|tbd|tba|belum diisi|x{2,}|#n\/a|null|none|-?\s*tbd\s*-?)$/i;

/** Status words that mean "done". */
export const DONE_RE = /^(done|selesai|sudah|closed|close|tuntas|complete|completed|ok|terkonsolidasi|tercapai|on track)$/i;

export const MONTHS = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2, peb: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, ags: 8, agustus: 8, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nop: 11, nov: 11, nopember: 11, november: 11,
  des: 12, desember: 12, dec: 12, december: 12,
};
export const MONTH_NAMES = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export const pad2 = (n) => String(n).padStart(2, '0');

export function fmtDateID(iso) {
  if (!iso) return '–';
  const [y, m, d] = iso.split('-').map(Number);
  return d ? `${d} ${MONTH_NAMES[m]} ${y}` : `${MONTH_NAMES[m]} ${y}`;
}

export const todayISO = () => {
  const t = new Date();
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
};
