// Smoke test for multi-file merge: node scripts/merge-smoke.js sum|compare file1 file2 ...
import fs from 'node:fs';
import { mergeSources } from '../src/analyzer/merge.js';
const [mode, ...files] = process.argv.slice(2);
const src = files.map((f, i) => ({ id: `s${i}`, buffer: fs.readFileSync(f), filename: f.split(/[\\/]/).pop(), uploadedAt: new Date(Date.now() + i * 1000).toISOString() }));
const a = mergeSources(src, { mode });
console.log('TITLE', a.title, '| asOf', a.asOf, '| quality', a.quality.score, a.quality.label);
for (const s of a.sheets) console.log(`- ${s.name}: ${s.type} rows=${s.stats.rows}`);
console.log('\nSUMMARY'); a.summary.forEach((l) => console.log(' •', l));
const k = a.sheets[0].analysis;
if (k?.headline) { console.log('\nHEADLINE'); k.headline.forEach((r) => console.log(`  ${r.label}: T=${r.target} A=${r.actual} F=${r.forecast} ${r.status} ${r.note || ''} ${r.series?.length ? 'series=' + r.series.length : ''}`)); }
console.log('\nINSIGHTS (top 14)'); a.insights.slice(0, 14).forEach((i) => console.log(` [${i.severity}] ${i.title} — ${i.detail.slice(0, 160)}`));
console.log('\nMERGE ISSUES'); a.issues.filter((i) => /file|antar|Entitas|snapshot|skala|Tanggal|RKAP .* berubah/i.test(i.message)).forEach((i) => console.log(` [${i.severity}] ${i.message.slice(0, 200)}`));
