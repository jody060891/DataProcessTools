import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeBuffer } from './src/analyzer/analyze.js';
import { mergeSources, entityOfSheet } from './src/analyzer/merge.js';
import { aiInfo, generateBrief, askQuestion } from './src/ai.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(here, 'data');
const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 25);
const DS_DIR = path.join(DATA_DIR, 'datasets');
const FILE_DIR = path.join(DATA_DIR, 'files'); // original uploads, kept so they can be merged later
await fs.mkdir(DS_DIR, { recursive: true });
await fs.mkdir(FILE_DIR, { recursive: true });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');

// Security headers
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  });
  next();
});

app.get('/healthz', (req, res) => res.json({ ok: true }));

// Client IP: behind Cloudflare Tunnel the real visitor is in CF-Connecting-IP.
const viaTunnel = (req) => !!req.headers['cf-connecting-ip'];
const clientIp = (req) => String(req.headers['cf-connecting-ip'] || req.ip || '');

// Optional HTTP Basic auth (set APP_PASSWORD; user = APP_USER or "direksi")
if (process.env.APP_PASSWORD) {
  const user = process.env.APP_USER || 'direksi';
  const expected = crypto.createHash('sha256').update(`${user}:${process.env.APP_PASSWORD}`).digest();
  const fails = new Map(); // ip → {n, until}: slows down password guessing from the internet
  const WINDOW = 15 * 60 * 1000, MAX_FAILS = 10;
  app.use((req, res, next) => {
    const ip = clientIp(req), now = Date.now();
    const f = fails.get(ip);
    if (f && f.until > now && f.n >= MAX_FAILS) {
      return res.status(429).set('Retry-After', String(Math.ceil((f.until - now) / 1000))).send('Terlalu banyak percobaan login. Coba lagi dalam 15 menit.');
    }
    const h = req.headers.authorization || '';
    if (h.startsWith('Basic ')) {
      const got = crypto.createHash('sha256').update(Buffer.from(h.slice(6), 'base64').toString()).digest();
      if (crypto.timingSafeEqual(got, expected)) { fails.delete(ip); return next(); }
      const cur = f && f.until > now ? f : { n: 0, until: now + WINDOW };
      cur.n += 1; fails.set(ip, cur);
      if (fails.size > 10000) fails.clear();
    }
    res.set('WWW-Authenticate', 'Basic realm="Executive Insight", charset="UTF-8"').status(401).send('Autentikasi diperlukan');
  });
} else {
  // Never serve unprotected data to the internet.
  app.use((req, res, next) => (viaTunnel(req)
    ? res.status(403).send('Akses internet dinonaktifkan: atur APP_PASSWORD di file .env lalu jalankan ulang.')
    : next()));
}

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(here, 'public'), { maxAge: '1h', index: 'index.html' }));
app.get('/vendor/chart.umd.min.js', (req, res) => res.sendFile(path.join(here, 'node_modules/chart.js/dist/chart.umd.min.js')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, /\.(xlsx|xlsm|xls|xlsb|ods|csv)$/i.test(file.originalname)),
});

const ID_RE = /^[a-f0-9]{16}$/;
const dsPath = (id) => path.join(DS_DIR, `${id}.json`);
async function loadDs(id) {
  if (!ID_RE.test(id)) return null;
  try { return JSON.parse(await fs.readFile(dsPath(id), 'utf8')); } catch { return null; }
}
const saveDs = (ds) => fs.writeFile(dsPath(ds.id), JSON.stringify(ds));
const EXT_RE = /^(xlsx|xlsm|xls|xlsb|ods|csv)$/;
const rawPath = (ds) => (EXT_RE.test(ds.ext || '') ? path.join(FILE_DIR, `${ds.id}.${ds.ext}`) : null);
const entityOf = (ds) => entityOfSheet(ds.sheets?.find((s) => s.type === 'kpi' && s.analysis?.headline?.length)) || null;
const listItem = (ds) => ({
  id: ds.id, filename: ds.filename, title: ds.title, uploadedAt: ds.uploadedAt, asOf: ds.asOf,
  sheetCount: ds.sheetCount, quality: ds.quality, hasAi: !!ds.ai, hasFile: !!ds.hasFile, entity: entityOf(ds),
  merged: ds.merged ? { mode: ds.merged.mode, modeLabel: ds.merged.modeLabel, customName: ds.merged.customName || null, count: ds.merged.sources.length, sourceIds: ds.merged.sources.map((x) => x.id) } : null,
});

app.get('/api/config', (req, res) => res.json({ ai: aiInfo(), maxUploadMb: MAX_MB }));

app.post('/api/upload', (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `File melebihi ${MAX_MB} MB.` : err.message });
    if (!req.file) return res.status(400).json({ error: 'Pilih file Excel (.xlsx, .xls, .xlsm, .ods) atau CSV.' });
    const filename = path.basename(Buffer.from(req.file.originalname, 'latin1').toString('utf8')).slice(0, 200);
    try {
      const t0 = Date.now();
      const analysis = analyzeBuffer(req.file.buffer, filename);
      if (!analysis.sheets.length) return res.status(422).json({ error: 'Tidak ada sheet berisi data yang dapat dibaca.' });
      const ext = path.extname(filename).slice(1).toLowerCase();
      const ds = { id: crypto.randomBytes(8).toString('hex'), uploadedAt: new Date().toISOString(), size: req.file.size, processingMs: Date.now() - t0, ...analysis, ai: null, ext, hasFile: false };
      try { await fs.writeFile(rawPath(ds), req.file.buffer); ds.hasFile = true; } catch (e) { console.error('raw file not stored', e.message); }
      await saveDs(ds);
      res.json(ds);
    } catch (e) {
      console.error('analyze failed', e);
      res.status(422).json({ error: `File tidak dapat diproses: ${e.message}` });
    }
  });
});

app.get('/api/datasets', async (req, res) => {
  const files = (await fs.readdir(DS_DIR)).filter((f) => f.endsWith('.json'));
  const items = [];
  for (const f of files) {
    const ds = await loadDs(f.slice(0, -5));
    if (ds) items.push(listItem(ds));
  }
  items.sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : -1));
  res.json(items);
});

app.get('/api/datasets/:id', async (req, res) => {
  const ds = await loadDs(req.params.id);
  if (!ds) return res.status(404).json({ error: 'Dataset tidak ditemukan.' });
  res.json(ds);
});

app.delete('/api/datasets/:id', async (req, res) => {
  if (!ID_RE.test(req.params.id)) return res.status(400).end();
  const ds = await loadDs(req.params.id);
  if (ds && rawPath(ds)) await fs.rm(rawPath(ds), { force: true });
  await fs.rm(dsPath(req.params.id), { force: true });
  res.json({ ok: true });
});

// Merge several uploaded files into one analysis base.
//   body: { ids: string[], mode: 'sum'|'compare', name?: string, replaceId?: string }
app.post('/api/merge', async (req, res) => {
  const ids = [...new Set(Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [])];
  const mode = req.body?.mode === 'compare' ? 'compare' : 'sum';
  const name = String(req.body?.name || '').trim().slice(0, 120) || undefined;
  if (ids.length < 2) return res.status(400).json({ error: 'Pilih minimal 2 file untuk digabungkan.' });
  if (ids.length > 30) return res.status(400).json({ error: 'Maksimal 30 file per penggabungan.' });
  if (!ids.every((id) => ID_RE.test(id))) return res.status(400).json({ error: 'ID file tidak valid.' });
  const sources = [];
  for (const id of ids) {
    const src = await loadDs(id);
    if (!src) return res.status(404).json({ error: `File sumber ${id} tidak ditemukan (mungkin sudah dihapus).` });
    if (src.merged) return res.status(400).json({ error: `"${src.filename}" adalah hasil gabungan; pilih file aslinya.` });
    let buffer = null;
    try { buffer = rawPath(src) && (await fs.readFile(rawPath(src))); } catch { /* missing */ }
    if (!buffer) return res.status(409).json({ error: `File asli "${src.filename}" tidak tersimpan (diunggah sebelum fitur gabung tersedia). Unggah ulang file tersebut.` });
    sources.push({ id, buffer, filename: src.filename, uploadedAt: src.uploadedAt });
  }
  let replace = null;
  if (req.body?.replaceId) {
    replace = await loadDs(String(req.body.replaceId));
    if (!replace?.merged) return res.status(400).json({ error: 'Dataset gabungan yang akan diperbarui tidak ditemukan.' });
  }
  try {
    const t0 = Date.now();
    const analysis = mergeSources(sources, { mode, name });
    const ds = {
      id: replace?.id || crypto.randomBytes(8).toString('hex'), uploadedAt: new Date().toISOString(),
      size: sources.reduce((n, s) => n + s.buffer.length, 0), processingMs: Date.now() - t0, ...analysis, ai: null, hasFile: false,
    };
    await saveDs(ds);
    res.json(ds);
  } catch (e) {
    console.error('merge failed', e);
    res.status(422).json({ error: `Penggabungan gagal: ${e.message}` });
  }
});

const running = new Map(); // id → promise, so a double click does not bill twice
app.post('/api/datasets/:id/ai', async (req, res) => {
  const ds = await loadDs(req.params.id);
  if (!ds) return res.status(404).json({ error: 'Dataset tidak ditemukan.' });
  if (ds.ai && !req.query.refresh) return res.json(ds.ai);
  try {
    if (!running.has(ds.id)) running.set(ds.id, generateBrief(ds).finally(() => running.delete(ds.id)));
    const ai = await running.get(ds.id);
    const fresh = (await loadDs(ds.id)) || ds;
    fresh.ai = ai;
    await saveDs(fresh);
    res.json(ai);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.post('/api/datasets/:id/ask', async (req, res) => {
  const ds = await loadDs(req.params.id);
  if (!ds) return res.status(404).json({ error: 'Dataset tidak ditemukan.' });
  const q = String(req.body?.question || '').trim();
  if (!q) return res.status(400).json({ error: 'Pertanyaan kosong.' });
  try {
    res.json(await askQuestion(ds, q, Array.isArray(req.body.history) ? req.body.history : []));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.listen(PORT, () => console.log(`Executive Insight berjalan di http://localhost:${PORT} (AI: ${aiInfo().enabled ? aiInfo().model : 'nonaktif'})`));
