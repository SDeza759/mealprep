// One day, checked independently of the app's solver:
//   node tests/exact/day.js "Recipe A" "Recipe B" [...] [--targets=2000,175,200,55.6]
//   what-if, a counted ingredient allowed other counts:  --flex="Pita Bread:1,2,3"
// Prints which ingredients may change and by how much, the range each number can reach, what the
// app returns, and what is exactly possible (closest day, most even split, with and without a shake).
'use strict';
const m = require('./model.js');
const warn = console.warn; console.warn = () => {};
const args = process.argv.slice(2);
let T = m.DEFAULT_T.slice();
const flex = {};
const names = [];
args.forEach((a) => {
  if (a.startsWith('--targets=')) T = a.slice(10).split(',').map(Number);
  else if (a.startsWith('--flex=')) { const [n, list] = a.slice(7).split(':'); flex[n] = list.split(',').map(Number); }
  else names.push(a);
});
const meals = names.map((n) => m.mealByName(n));
const opts = Object.keys(flex).length ? { unitFlex: flex } : {};
const model = m.buildModel(meals, opts);

console.log('Targets:', T.join(' / '), ' (kcal / carbs / protein / fat)');
console.log('Meals:', names.join('  +  '));
console.log('\nScalable ingredients (0.5x–3.0x):');
model.vars.forEach((v) => console.log(`  meal ${v.mi + 1}  ${v.name.padEnd(26)} ${String(v.g0).padStart(4)} g   ${v.A.map((x) => x.toFixed(1)).join(' / ')}`));
model.discrete.forEach((d) => console.log(`  meal ${d.mi + 1}  ${d.name.padEnd(26)} one of ${d.grams.join(', ')} g`));
console.log('Fixed part of each meal (kcal / carbs / protein / fat):');
model.mealFixed.forEach((f, i) => console.log(`  meal ${i + 1}  ${f.map((x) => x.toFixed(1)).join(' / ')}`));
// simple hard ceilings/floors
const lo = model.baseline.slice(), hi = model.baseline.slice();
model.vars.forEach((v) => { for (let k = 0; k < 4; k++) { lo[k] += v.A[k] * 0.5; hi[k] += v.A[k] * 3; } });
model.discrete.forEach((d) => { for (let k = 0; k < 4; k++) { lo[k] += Math.min(...d.options.map((o) => o[k])); hi[k] += Math.max(...d.options.map((o) => o[k])); } });
console.log('\nReach of each number on its own (everything at 0.5x … everything at 3.0x):');
['kcal', 'carbs', 'protein', 'fat'].forEach((n, k) => console.log(`  ${n.padEnd(8)} ${lo[k].toFixed(0)} … ${hi[k].toFixed(0)}   = ${(lo[k] / T[k] * 100).toFixed(0)}% … ${(hi[k] / T[k] * 100).toFixed(0)}% of target`));

function show(label, sol) {
  if (!sol) { console.log(label, '—'); return; }
  console.log(label);
  console.log('   ' + m.fmtTot(sol.totals, T) + (sol.shake ? '   [with shake]' : ''));
  console.log('   meals: ' + sol.mealCal.map((c) => Math.round(c) + ' kcal').join(' | ') + `   split ${sol.mealCal.map((c) => Math.round(c / sol.mealCal.reduce((a, b) => a + b, 0) * 100)).join('/')}   (largest ÷ smallest = ${sol.spread.toFixed(2)})`);
  if (sol.scales) console.log('   ' + sol.scales.map((s) => `${s.name} ${Math.round(s.grams)}g (${s.scale.toFixed(2)}x)`).join(', ') + (sol.discrete && sol.discrete.length ? ', ' + sol.discrete.map((d) => `${d.name} ${d.grams}g`).join(', ') : ''));
}

if (!Object.keys(flex).length) {
  m.alg.setRandomSeed(1);
  const app = m.appDay(meals, T);
  console.log('\n=== WHAT THE APP RETURNS ===');
  show(app.inZone ? 'on target' : 'OFF target (worst number ' + (app.dev * 100).toFixed(1) + '% away)', { totals: app.totals, mealCal: app.mealCal, spread: app.spread, shake: app.shake });
  console.log('   ' + app.mealData.map((md) => md.ingredients.filter((i) => !i.isSpice && i.adjustment).map((i) => `${i.name} ${i.grams}g`).join(', ')).join(' || '));
}
console.log('\n=== WHAT IS EXACTLY ACHIEVABLE (same rules, linear programme) ===');
[false, true].forEach((shake) => {
  const tag = shake ? 'WITH a shake' : 'NO shake';
  const b = m.bestMaxDev(model, T, shake);
  console.log(`\n-- ${tag}: closest possible day: worst number ${(b.dev * 100).toFixed(2)}% from target ${b.dev <= 0.05 ? '→ CAN be on target' : '→ can NOT be on target'}`);
  show('   closest day:', b.sol);
  if (b.dev <= 0.05) {
    const r = m.minRatio(model, T, shake, 0.05);
    show('   most even split that is still on target:', r.sol);
  } else {
    const s = m.bestSpread(model, T, shake, 0.05);
    console.log(`   on-target check: infeasible for all ${s.choices} discrete choice(s); certificates verified: ${s.infeasibleCertified}/${s.choices}`);
    // an even split costs closeness: the most even split for each level of "how far off"
    console.log('   how even the split can be, against how far off the day then is:');
    console.log('     every number within   most even split               that day, % of target (kcal / carbs / protein / fat)');
    [b.dev + 0.0005, 0.20, 0.25, 0.30, 0.40, 0.50].filter((p, i) => i === 0 || p > b.dev + 0.005).forEach((p) => {
      const r = m.minRatio(model, T, shake, p);
      if (!r) return;
      const cal = r.sol.mealCal, sum = cal.reduce((x, y) => x + y, 0);
      console.log('     ' + ((p * 100).toFixed(1) + '%').padEnd(22) + (cal.map((c) => Math.round(c / sum * 100)).join('/') + '  (' + cal.map(Math.round).join(' | ') + ' kcal)').padEnd(30) + m.pctOf(r.sol.totals, T).join(' / '));
    });
  }
});
console.warn = warn;
