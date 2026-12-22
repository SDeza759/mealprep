// The app's plan logic outside the browser: node tests/app.mjs
// Loads the three core scripts the way index.html does (as globals), then the app's own modules.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['data.js', 'algorithm.js', 'grocery.js']) vm.runInThisContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f });
const src = (p) => import(path.join(ROOT, 'app/src', p));
const core = await src('core/index.js');
const ops = await src('core/planOps.js');
const B = await src('fuel/batches.js');
const K = await src('fuel/kitchen.js');
const G = await src('fuel/bought.js');
const L = await src('fuel/log.js');
const C = await src('store/check.js');
const { addDaysIso, weekStartOf, weekdayIndex } = await src('fuel/dates.js');

let fails = 0;
const ok = (cond, label, detail) => { if (!cond) fails++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${cond || detail === undefined ? '' : `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), label, `got ${JSON.stringify(a)}, wanted ${JSON.stringify(b)}`);
const T = ops.targetsFrom({ calories: 2000, carbPct: 35, proteinPct: 40, fatPct: 25 });
const emptyWeek = (ws) => ({ days: Array(7).fill(null), groups: {}, eaten: {}, servings: {}, tags: {}, weekStart: ws, targets: T });
const units = ops.planningUnits([[0, 1, 2], [3, 4, 5]], [6], {});
const dayAt = (weeks, iso) => { const w = weeks[weekStartOf(iso)]; return w && w.days[weekdayIndex(iso)]; };
const plan = (weeks, from, n, prefs) => {
  const dates = B.windowDates(from, n);
  return B.applyJobs(weeks, B.planJobs(weeks, units, dates).jobs, { T, overrides: {}, mealCounts: {}, emptyWeek, gen: Date.now() + Math.random(), prefs });
};
core.setRandomSeed(3);

console.log('Targets');
ok(ops.targetsFrom({ calories: 2000, carbPct: 33.3, proteinPct: 33.4, fatPct: 33.3 }).pctValid, '33.3 / 33.4 / 33.3 is a valid split');
ok(ops.targetsFrom({ calories: 2000, carbPct: 33.3, proteinPct: 33.3, fatPct: 33.3 }).pctValid, 'three times 33.3 is a valid split');
ok(!ops.targetsFrom({ calories: 2000, carbPct: 35, proteinPct: 40, fatPct: 24 }).pctValid, '99% is not');
const keep = JSON.stringify(core.state.recipeRotation);
const trial = ops.trialWeek({ T, prefs: {}, mealCounts: {} });
ok(trial.days === 7 && trial.on === 7, 'trial week: 2000 kcal, 7 of 7', trial);
const keto = ops.trialWeek({ T: ops.targetsFrom({ calories: 2000, carbPct: 5, proteinPct: 25, fatPct: 70 }), prefs: {}, mealCounts: {} });
ok(keto.on < 3 && keto.misses.length > 0, `trial week: keto says so (${keto.on} of 7, misses ${keto.misses.map((m) => m.label + ' ' + m.dir).join(', ')})`);
eq(JSON.stringify(core.state.recipeRotation), keep, 'a trial leaves the rotation as it was');

console.log('Variety from the stored plan');
let weeks = {};
const seen = new Set();
let repeats = 0, off = 0;
for (let w = 0; w < 26; w++) {
  core.state.recipeRotation.counts = {}; core.state.recipeRotation.totalSlots = 0; // the app was closed
  const from = addDaysIso('2026-01-05', w * 7);
  weeks = plan(weeks, from, 7, {}).weeks;
  const names = (f) => new Set(B.windowDates(f, 7).flatMap((iso) => (dayAt(weeks, iso) || { meals: [] }).meals.map((m) => m.name)));
  const now = names(from), before = names(addDaysIso(from, -7));
  now.forEach((n) => { seen.add(n); if (before.has(n)) repeats++; });
  B.windowDates(from, 7).forEach((iso) => { const d = dayAt(weeks, iso); if (d && !ops.zoneCheck(d.totals, T).ok) off++; });
}
ok(seen.size >= 60, `half a year with the app closed every week: ${seen.size} of ${104} planned meals are different recipes`);
ok(repeats <= 3, `repeats from the week before: ${repeats} in 26 weeks`);
ok(off === 0, 'every day on target', off);
{
  const from = '2026-06-29'; // the last planned week: Monday to Wednesday get new meals
  const old = dayAt(weeks, from).meals.map((m) => m.name);
  const job = B.regenJob(weeks, units, from, 0);
  const again = B.applyJobs(weeks, [job], { T, overrides: {}, mealCounts: {}, emptyWeek, gen: 1, prefs: {} });
  const fresh = dayAt(again.weeks, from).meals.map((m) => m.name);
  ok(!fresh.some((n) => old.includes(n)), 'Regenerate does not bring the same meals back', { old, fresh });
  ok(!!dayAt(again.weeks, from).targets, 'a generated day keeps the targets it was built for');
}

console.log('Swap list');
{
  const from = '2026-06-29';
  const day = dayAt(weeks, from);
  const w = weeks[from];
  let same = 0, fit = 0, ms = Date.now();
  const list = core.RECIPES.filter((r) => !day.meals.some((m) => m.name === r.name));
  const tries = list.map((recipe) => ops.tryRecipe({ day, mi: 1, recipe, T, overrides: {} }));
  ms = Date.now() - ms;
  list.forEach((recipe, i) => { const real = ops.swapMeal({ days: w.days, planGroups: w.groups, di: 0, mi: 1, recipe, T, overrides: {} }); if (real.zone.ok === tries[i].zone.ok) same++; if (tries[i].zone.ok) fit++; });
  ok(same === list.length, `"fits" is what the swap gives for all ${list.length} recipes (${fit} fit, checked in ${ms} ms)`, same);
}

console.log('Food that should not wait');
{
  const only = { food: { recipes: core.RECIPES.map((r) => r.name).filter((n) => !['Ceviche de Pescado', 'Poke Bowl', 'Sushi Bowl (Chirashi)', 'Tuna Tataki Bowl', 'Lomo Saltado'].includes(n)) } };
  const r = plan({}, '2026-12-21', 6, only).weeks['2026-12-21'];
  let bad = 0, raw = 0;
  r.days.forEach((d, di) => d && d.meals.forEach((m, mi) => { const f = !!core.COOK_FRESH[m.name]; if (f) raw++; if ((r.tags[`${di}-${mi}`] === 'fresh') !== f) bad++; }));
  ok(raw > 0 && !bad, `raw fish starts as cooked fresh, the rest as cook-ahead (${raw} raw-fish meals)`, bad);
  const meal = (g, kcal) => ({ originalName: 'x', ingredients: [{ name: 'White Rice', grams: g }], totalMacros: { calories: kcal } });
  const pot = K.potOf([{ iso: 'a', meal: meal(100, 500), servings: 1 }, { iso: 'b', meal: meal(140, 700), servings: 2 }, { iso: 'c', meal: meal(140, 700), servings: 1 }]);
  ok(pot.portions === 4 && pot.ingredients[0].grams === 520 && pot.sizes.length === 2, 'a pot adds up days with different portion sizes', pot);
  const w = plan({}, '2026-12-21', 6, { food: { groups: ['fish'] } }).weeks['2026-12-21'];
  const cooks = K.cooksOn({ '2026-12-21': w }, units, {}, '2026-12-20');
  ok(cooks.length === 1 && cooks[0].isos.length === 3, 'Sunday the 20th cooks Mon–Wed', cooks);
  eq(K.cooksOn({ '2026-12-21': w }, units, {}, '2026-12-23').map((c) => c.isos[0]), ['2026-12-24'], 'Wednesday cooks Thu–Sat');
  eq(K.cooksOn({ '2026-12-21': w }, units, {}, '2026-12-22'), [], 'Tuesday cooks nothing');
}
eq(K.keepSplit(B.windowDates('2026-12-21', 6), '2026-12-20'), { fridge: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'], freeze: ['2026-12-25', '2026-12-26'] }, 'Sunday cooking: Mon–Thu in the fridge, Fri–Sat frozen');

console.log('Amounts in steps');
eq(K.scaleStep('Add about 1 1/4 cups of water.', 3), 'Add about 3 3/4 cups of water.', 'mixed fraction × 3');
eq(K.scaleStep('with about half a cup of dashi', 4.5), 'with about 2 1/4 cups of dashi', 'half a cup × 4.5');
eq(K.scaleStep('three quarters of a cup of chicken stock', 6), '4 1/2 cups of chicken stock', 'three quarters × 6');
eq(K.scaleStep('about a third of a cup of water', 2), 'about 2/3 cup of water', 'a third × 2');
eq(K.scaleStep('about 200 ml of water', 2.6), 'about 520 ml of water', 'ml');
eq(K.scaleStep('a teaspoon of the soy sauce', 6), '2 tablespoons of the soy sauce', 'teaspoons become tablespoons');
eq(K.scaleStep('Fill the lettuce cups; cook 5 minutes in a pan', 3), 'Fill the lettuce cups; cook 5 minutes in a pan', 'nothing else is touched');
eq(K.scaleStep('about 3 cups of water', 1.02), 'about 3 cups of water', 'one portion at recipe size stays as written');
{
  let odd = [], changed = 0;
  Object.entries(core.RECIPE_COOKING_DATA).forEach(([n, c]) => c.steps.forEach((s) => { const x = K.scaleStep(s, 3.4); if (x !== s) changed++; if (/NaN|undefined|Infinity|\b0 (cup|ml|g)\b/.test(x)) odd.push(n); }));
  ok(!odd.length && changed >= 30, `${changed} steps carry an amount that is scaled`, odd);
  let none = 0, steps = 0;
  const missing = [];
  core.RECIPES.forEach((r) => { const c = core.RECIPE_COOKING_DATA[r.name]; const got = new Set(); c.steps.forEach((s) => { steps++; const l = K.ingredientsIn(s, r.ingredients); if (!l.length) none++; l.forEach((i) => got.add(i.name)); }); r.ingredients.forEach((i) => { if (!i.isSpice && !got.has(i.name)) missing.push(`${r.name}: ${i.name}`); }); });
  ok(missing.length < 40, `${missing.length} of ${core.RECIPES.reduce((s, r) => s + r.ingredients.filter((i) => !i.isSpice).length, 0)} ingredients are not matched to a step`, missing.slice(0, 60));
}

console.log('Grocery ticks');
{
  const p = plan({}, '2026-12-21', 14, {});
  const plans = { weeks: p.weeks, groceryChecked: {} };
  const a = ['2026-12-21', '2026-12-27'], b = ['2026-12-28', '2027-01-03'], mid = ['2026-12-24', '2026-12-30'];
  const n1 = G.needsFor(plans, a[0], 7), n2 = G.needsFor(plans, b[0], 7), nm = G.needsFor(plans, mid[0], 7);
  const name = Object.keys(n1).find((k) => n2[k] && nm[k] && Object.keys(nm[k]).some((d) => d > a[1]) && Object.keys(nm[k]).some((d) => d <= a[1]));
  let ch = G.setBought({}, name, n1[name], true, ...a);
  ok(G.lineState(ch, name, n1[name], ...a).done, `${name} ticked for the first week`);
  ok(!G.lineState(ch, name, n2[name], ...b).done && G.lineState(ch, name, n2[name], ...b).had === 0, 'the next week starts unticked');
  const m = G.lineState(ch, name, nm[name], ...mid);
  ok(!m.done && m.had > 0 && m.left < m.total, 'a list that runs further asks only for the rest', m);
  const more = { [Object.keys(n1[name])[0]]: 9999 };
  ok(!G.lineState(ch, name, { ...n1[name], ...more }, ...a).done, 'a plan that needs more after shopping is unticked again');
  ch = G.setBought(ch, name, n1[name], false, ...a);
  eq(ch, {}, 'unticking clears it');
  const old = G.datedChecks({ ...plans, groceryChecked: { [name]: true, Ghost: true } }, '2026-12-21');
  ok(typeof old[name] === 'object' && !old.Ghost, 'ticks from before are given dates');
}

console.log('Past days keep their targets');
{
  const p = plan({}, '2026-12-14', 7, {});
  const week = p.weeks['2026-12-14'];
  const T2 = ops.targetsFrom({ calories: 2600, carbPct: 35, proteinPct: 40, fatPct: 25 });
  const e = L.slotEntry(week.days[0], 0);
  const log = L.toggleEntry({ days: {} }, '2026-12-14', e.key, e.snap, ops.slimTargets(T));
  eq(L.targetsOn({ log, week, di: 0, iso: '2026-12-14', today: '2026-12-21', T: T2 }).calories, 2000, 'a past day is judged by the targets it had');
  eq(L.targetsOn({ log: { days: {} }, week, di: 1, iso: '2026-12-15', today: '2026-12-21', T: T2 }).calories, 2000, '…also when only its plan knows them');
  eq(L.targetsOn({ log, week, di: 0, iso: '2026-12-21', today: '2026-12-21', T: T2 }).calories, 2600, 'today uses the current ones');
  const isos = B.windowDates('2026-12-14', 6);
  const re = B.refitDays(p.weeks, isos, { T: T2, overrides: {} });
  const good = isos.filter((d) => ops.zoneCheck(dayAt(re, d).totals, T2).ok).length;
  ok(isos.every((d) => ops.sameMealNames(dayAt(re, d), dayAt(p.weeks, d))) && good >= 3, `adjusting keeps the meals and re-sizes them (${good} of 6 on the new targets)`);
  ok(ops.batchMembers(re, '2026-12-14', 0).length === 3 && ops.zoneCheck(week.days[0].totals, T).ok, 'shared days stay together, and the old plan is not touched');
}

console.log('Damaged and merged data');
{
  const p = plan({}, '2026-12-21', 7, {});
  const good = { settings: { targets: { calories: 2000, carbPct: 35, proteinPct: 40, fatPct: 25 } }, plans: { weeks: p.weeks, groceryChecked: {} }, log: { days: { '2026-12-20': { X: { name: 'X', calories: 1, carbs: 1, protein: 1, fat: 1 } } } }, favorites: { A: true } };
  const c = C.cleanDocs(JSON.parse(JSON.stringify(good)));
  ok(c.dropped === 0 && JSON.stringify(c.docs.plans.weeks['2026-12-21'].days) === JSON.stringify(p.weeks['2026-12-21'].days), 'good data passes unchanged', c.dropped);
  const bad = C.cleanDocs({ plans: { weeks: { '2026-12-21': { days: [{ meals: 'x' }, p.weeks['2026-12-21'].days[1], 5] }, nope: 1, '2026-12-28': null } }, log: { days: { '2026-12-20': { X: null }, z: 1 } }, savedPlans: 'no', settings: { targets: { calories: 'a' } }, daygroups: { groups: 'x' } });
  ok(bad.docs.plans.weeks['2026-12-21'].days[1].meals.length === 2 && bad.docs.plans.weeks['2026-12-21'].days[0] === null && !bad.docs.settings.targets, `damaged parts are left out, the rest is kept (${bad.dropped} dropped)`);
  const mine = { log: { days: { '2026-12-20': { Y: { name: 'Y' } }, '2026-12-19': { Z: { name: 'Z' } } } }, favorites: { B: true }, plans: { weeks: { '2026-12-21': { ...emptyWeek('2026-12-21'), days: [null, p.weeks['2026-12-21'].days[3], null, null, null, null, null] } } }, savedPlans: [{ name: 'Cut', plan: [1] }], settings: { theme: 'dark' } };
  const m = C.mergeDocs(mine, { ...good, savedPlans: [{ name: 'Cut', plan: [2] }, { name: 'Cut', plan: [1] }] });
  eq([Object.keys(m.log.days['2026-12-20']).sort(), Object.keys(m.log.days).length], [['X', 'Y'], 2], 'Add to mine joins the history');
  eq(m.favorites, { A: true, B: true }, '…and the favorites');
  eq(m.savedPlans.map((e) => e.name), ['Cut', 'Cut (2)'], '…keeps both saved plans of one name, and no copies');
  ok(m.plans.weeks['2026-12-21'].days[1] === mine.plans.weeks['2026-12-21'].days[1] && m.plans.weeks['2026-12-21'].days[0].meals.length === 2, '…keeps planned days and fills the empty ones');
  eq(m.settings, { theme: 'dark' }, '…and leaves settings alone');
}
console.log(fails ? `\n${fails} failed` : '\nAll passed');
process.exit(fails ? 1 : 0);
