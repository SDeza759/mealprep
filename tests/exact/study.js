// Does the app's solver find what exists? Every day of N meals drawn from the recipe list: what
// the app returns after a manual edit versus what is exactly possible under the same rules
// (reference model in model.js — it shares no code with the app's solver).
//   node tests/exact/study.js                       every two-meal day (about 10 s)
//   node tests/exact/study.js --meals=3 --sample=6000
//   options: --targets=2000,175,200,55.6  --seed=7  --out=file.json
'use strict';
const fs = require('fs');
const m = require('./model.js');
console.warn = () => {};
let T = m.DEFAULT_T.slice(), MEALS = 2, SAMPLE = 0, OUT = null, SEED = 7;
process.argv.slice(2).forEach((a) => {
  if (a.startsWith('--targets=')) T = a.slice(10).split(',').map(Number);
  if (a.startsWith('--meals=')) MEALS = Number(a.slice(8));
  if (a.startsWith('--sample=')) SAMPLE = Number(a.slice(9));
  if (a.startsWith('--out=')) OUT = a.slice(6);
  if (a.startsWith('--seed=')) SEED = Number(a.slice(7));
});
// one entry per recipe; a recipe with variants contributes each variant
const items = [];
m.data.RECIPES.forEach((r) => {
  if (r.variants && r.variants.length) r.variants.forEach((v) => items.push({ r, v }));
  else items.push({ r, v: null });
});
let s = SEED;
const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const combos = [];
if (MEALS === 2 && !SAMPLE) {
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (items[i].r !== items[j].r) combos.push([i, j]);
} else {
  const seen = new Set();
  while (combos.length < (SAMPLE || 5000)) {
    const pick = [];
    while (pick.length < MEALS) { const k = Math.floor(rnd() * items.length); if (!pick.some((p) => items[p].r === items[k].r)) pick.push(k); }
    pick.sort((a, b) => a - b);
    const key = pick.join(',');
    if (!seen.has(key)) { seen.add(key); combos.push(pick); }
  }
}
m.alg.setRandomSeed(SEED);
const rows = [];
const t0 = Date.now();
combos.forEach((idx) => {
  const meals = idx.map((i) => m.mealOf(items[i].r, items[i].v));
  const model = m.buildModel(meals);
  const app = m.appDay(meals, T);
  const d0 = m.bestMaxDev(model, T, false);
  const d1 = m.bestMaxDev(model, T, true);
  const row = { names: meals.map((x) => x.name), dev0: d0.dev, dev1: d1.dev, app: { inZone: app.inZone, shake: app.shake, planned: app.planned, dev: app.dev, spread: app.spread, cal: app.mealCal.map(Math.round), tot: app.totals.map((v) => Math.round(v * 10) / 10) } };
  if (d0.dev <= 0.05) { const b = m.bestSpread(model, T, false, 0.05).best; row.spread0 = b ? b.spread : null; }
  if (d1.dev <= 0.05) { const b = m.bestSpread(model, T, true, 0.05).best; row.spread1 = b ? b.spread : null; }
  rows.push(row);
});
const secs = ((Date.now() - t0) / 1000).toFixed(1);
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ T, MEALS, rows }));

const N = rows.length;
const pct = (n, d) => (d ? (n / d * 100).toFixed(1) + '%' : '—');
const A = rows.filter((r) => r.dev0 <= 0.05);
const B = rows.filter((r) => r.dev0 > 0.05 && r.dev1 <= 0.05);
const C = rows.filter((r) => r.dev0 > 0.05 && r.dev1 > 0.05);
console.log(`\n${N} days of ${MEALS} meals at ${T.join('/')}   (${secs}s)`);
console.log(`\nTRUTH  (exact):`);
console.log(`  can be on target WITHOUT a shake : ${A.length}  (${pct(A.length, N)})`);
console.log(`  on target ONLY with a shake      : ${B.length}  (${pct(B.length, N)})`);
console.log(`  cannot be on target at all       : ${C.length}  (${pct(C.length, N)})`);
const A1 = A.filter((r) => r.app.inZone && !r.app.shake), A2 = A.filter((r) => r.app.inZone && r.app.shake), A3 = A.filter((r) => !r.app.inZone);
console.log(`\nAPP on the ${A.length} days that CAN be on target without a shake:`);
console.log(`  on target, no shake   : ${A1.length}  (${pct(A1.length, A.length)})`);
console.log(`  on target, WITH shake : ${A2.length}  (${pct(A2.length, A.length)})   <- shake that was not needed`);
console.log(`  OFF target            : ${A3.length}  (${pct(A3.length, A.length)})   <- missed a day that exists   (of these with a shake: ${A3.filter((r) => r.app.shake).length})`);
const B1 = B.filter((r) => r.app.inZone), B2 = B.filter((r) => !r.app.inZone);
console.log(`APP on the ${B.length} days that need a shake to be on target:`);
console.log(`  on target : ${B1.length}  (${pct(B1.length, B.length)})      OFF target : ${B2.length}  (${pct(B2.length, B.length)})`);
// balance
function buckets(vals) {
  const edges = [1.1, 1.2, 1.35, 1.6, 2, 3, Infinity];
  const out = edges.map(() => 0);
  vals.forEach((v) => { for (let i = 0; i < edges.length; i++) if (v <= edges[i]) { out[i]++; break; } });
  return edges.map((e, i) => `<=${e === Infinity ? 'inf' : e}: ${out[i]} (${pct(out[i], vals.length)})`).join('   ');
}
console.log(`\nBALANCE (largest meal ÷ smallest meal; 1.00 = even, 1.35 = 57/43, 2.0 = 67/33, 3.0 = 75/25)`);
console.log(`  on the ${A.length} days that can be on target without a shake:`);
console.log(`   best possible : ${buckets(A.map((r) => r.spread0))}`);
console.log(`   app (all)     : ${buckets(A.map((r) => r.app.spread))}`);
console.log(`   app when it is on target without a shake (${A1.length}): ${buckets(A1.map((r) => r.app.spread))}`);
const worse = A1.filter((r) => r.app.spread > 1.35 && r.spread0 <= 1.35);
const worse2 = A.filter((r) => r.app.spread > 1.35 && r.spread0 <= 1.35);
console.log(`   an even day (<=1.35) exists but the app returned a lopsided one (>1.35): ${worse2.length} of ${A.length} (${pct(worse2.length, A.length)})  [app on target, no shake: ${worse.length}]`);
const even = A.filter((r) => r.spread0 <= 1.05).length;
console.log(`   a practically 50/50 day (<=1.05) exists: ${even} (${pct(even, A.length)});  app returned <=1.05: ${A.filter((r) => r.app.spread <= 1.05).length}`);
const med = (v) => { const a = v.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
console.log(`   median: best ${med(A.map((r) => r.spread0)).toFixed(2)}   app ${med(A.map((r) => r.app.spread)).toFixed(2)}`);
const inZ = (r, k) => r.app.tot[k] >= T[k] * 0.95 && r.app.tot[k] <= T[k] * 1.05;
const share = (k) => pct(C.filter((r) => inZ(r, k)).length, C.length);
console.log(`\nDAYS THAT CANNOT BE ON TARGET (${C.length}) — what the app returns:`);
console.log(`   on target anyway: kcal ${share(0)}   carbs ${share(1)}   protein ${share(2)}   fat ${share(3)}`);
console.log(`   numbers on target per day (of 4): ${(C.reduce((a, r) => a + [0, 1, 2, 3].filter((k) => inZ(r, k)).length, 0) / (C.length || 1)).toFixed(2)}   median split ${C.length ? med(C.map((r) => r.app.spread)).toFixed(2) : '—'}   with a shake: ${C.filter((r) => r.app.shake).length}`);
console.log(`   worst number, median: ${C.length ? (med(C.map((r) => r.app.dev)) * 100).toFixed(1) : '—'}% from target (the smallest possible worst miss: ${C.length ? (med(C.map((r) => Math.min(r.dev0, r.dev1))) * 100).toFixed(1) : '—'}%)`);
const exact = A2.concat(A3).map((r) => r.dev0 * 100).concat(B2.map((r) => r.dev1 * 100));
if (exact.length) {
  console.log(`\nNOT FOUND (${exact.length}): ${A2.length + A3.length} shake-free day(s) returned with a shake or off target, ${B2.length} shake-only day(s) returned off target.`);
  console.log(`   Their best possible answers sit ${Math.min(...exact).toFixed(2)}–${Math.max(...exact).toFixed(2)}% from target (the line is 5%): rounding to whole grams decides.`);
}
