// Smoke test: analyse a workbook and print the executive output.
import fs from 'node:fs';
import { analyzeBuffer } from '../src/analyzer/analyze.js';
const file = process.argv[2];
if (!file) { console.error('usage: node scripts/smoke.js <file.xlsx>'); process.exit(1); }
const a = analyzeBuffer(fs.readFileSync(file), file.split(/[\\/]/).pop());
console.log('TITLE', a.title, '| asOf', a.asOf, '| quality', a.quality);
for (const s of a.sheets) console.log(`- ${s.name}: ${s.type}${s.template ? ' (template)' : ''} rows=${s.stats.rows} roles=${JSON.stringify(s.roles)}`);
console.log('\nSUMMARY'); a.summary.forEach((l) => console.log(' •', l));
console.log('\nINSIGHTS'); a.insights.forEach((i) => console.log(` [${i.severity}] (${i.category}) ${i.title}\n      ${i.detail}`));
console.log('\nISSUES'); a.issues.forEach((i) => console.log(` [${i.severity}] ${i.sheet}: ${i.message}`));
console.log('\nRECS'); a.recommendations.forEach((r) => console.log(` [${r.priority}] ${r.action}`));
