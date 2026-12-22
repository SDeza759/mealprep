// Reference model of one day, used to CHECK the app's solver — it shares no code with it.
// The rules are the same ones (which ingredients may scale, the 0.5x–3.0x window, eggs in 50 g
// steps, an egg that only binds stays as written, small items — under 50 kcal, soy sauce — in step
// with the size of their meal), written out again here and solved with the
// reference simplex in lp.js. When a day cannot be on target, lp.js returns a certificate that
// is re-checked with plain arithmetic.
'use strict';
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const data = require(path.join(ROOT, 'data.js'));
const alg = require(path.join(ROOT, 'algorithm.js'));
const { lp, checkFarkas } = require('./lp.js');
if (!data.RECIPES[0].totalMacros) alg.initializeData();

const SHAKE = alg.PROTEIN_SHAKE;
const KEYS = ['calories', 'carbs', 'protein', 'fat'];
const DEFAULT_T = [2000, 175, 200, 55.6];
const LO = 0.5, HI = 3.0;

function recipeByName(name) {
  const r = data.RECIPES.find((x) => x.name === name);
  if (!r) throw new Error('no recipe ' + name);
  return r;
}
// "Recipe" or "Recipe [variant label]" -> a meal at recipe grams
function mealByName(name) {
  const mm = /^(.*) \[(.*)\]$/.exec(name);
  if (mm && data.RECIPES.some((x) => x.name === mm[1] && x.variants)) {
    const r = recipeByName(mm[1]);
    const v = r.variants.find((x) => x.label === mm[2]);
    if (!v) throw new Error('no variant ' + name);
    return mealOf(r, v);
  }
  return mealOf(recipeByName(name));
}
// A "meal" here = { name, ingredients } at recipe grams (the anchor every manual re-solve uses).
function mealOf(recipe, variant) {
  const src = variant ? variant.ingredients : recipe.ingredients;
  return { name: recipe.name + (variant ? ' [' + variant.label + ']' : ''), recipe, ingredients: src.map((i) => Object.assign({}, i, { adjustment: null })) };
}

// opts.unitFlex: { name: [counts...] } lets a unit ingredient take other whole counts (what-if only).
function buildModel(meals, opts) {
  const o = opts || {};
  const baseline = [0, 0, 0, 0];
  const mealFixed = meals.map(() => [0, 0, 0, 0]);
  const vars = [];     // continuous: { mi, name, g0, A }
  const discrete = []; // { mi, name, options: [[cal,carbs,pro,fat] ...], grams: [...] }
  const isSmall = (ing) => !ing.isSpice && !alg.isUnitBased(ing.name) && (ing.name === 'Soy Sauce' || (ing.calories || 0) < 50);
  meals.forEach((meal, mi) => {
    // Small items follow the meal: small scale = meal kcal ÷ recipe kcal. Writing the meal as
    // rest + small × scale and solving for the scale gives scale = rest now ÷ rest in the recipe, so
    // a calorie of the rest always carries the same amount of the small items' macros.
    const small = meal.ingredients.filter(isSmall);
    const restKcal = meal.ingredients.reduce((s, i) => s + (i.isSpice || isSmall(i) ? 0 : i.calories || 0), 0);
    const tied = KEYS.map((k) => (restKcal > 0 ? small.reduce((s, i) => s + (i[k] || 0), 0) / restKcal : 0));
    meal.ingredients.forEach((ing) => {
      if (ing.isSpice || isSmall(ing)) return;
      const own = KEYS.map((k) => ing[k] || 0);
      const A = own.map((v, k) => v + own[0] * tied[k]);
      const unit = alg.isUnitBased(ing.name);
      if (ing.name !== 'Egg' && unit) {
        const flex = o.unitFlex && o.unitFlex[ing.name];
        if (flex && unit && !ing.isSpice) {
          const per = data.UNIT_INGREDIENTS[ing.name].gPerUnit;
          const grams = flex.map((n) => n * per);
          discrete.push({ mi, name: ing.name, grams, options: grams.map((g) => A.map((a) => (a / ing.grams) * g)) });
          return;
        }
        for (let k = 0; k < 4; k++) { baseline[k] += A[k]; mealFixed[mi][k] += A[k]; }
        return;
      }
      if (ing.name === 'Egg') {
        let top = true;
        meal.ingredients.forEach((other) => { if (other.name !== 'Egg' && !other.isSpice && (other.protein || 0) > own[2]) top = false; });
        if (!top) { // binder egg: stays at recipe grams
          for (let k = 0; k < 4; k++) { baseline[k] += A[k]; mealFixed[mi][k] += A[k]; }
          return;
        }
        const g0 = ing.grams;
        let minG = Math.ceil((g0 * LO) / 50) * 50; if (minG <= 0) minG = 50;
        const maxG = Math.floor((g0 * HI) / 50) * 50;
        const grams = [];
        for (let g = minG; g <= maxG; g += 50) grams.push(g);
        discrete.push({ mi, name: 'Egg', grams, options: grams.map((g) => A.map((a) => (a / g0) * g)) });
        return;
      }
      vars.push({ mi, name: ing.name, g0: ing.grams, A, lo: Math.ceil(ing.grams * LO - 1e-9) / ing.grams, hi: Math.floor(ing.grams * HI + 1e-9) / ing.grams });
    });
  });
  return { meals, baseline, mealFixed, vars, discrete, M: meals.length };
}

// Enumerate the discrete choices (eggs; unit counts in what-ifs). Calls fn(base, mealBase, pick).
function eachDiscrete(model, fn) {
  const D = model.discrete;
  const idx = new Array(D.length).fill(0);
  for (;;) {
    const base = model.baseline.slice();
    const mealBase = model.mealFixed.map((m) => m[0]);
    D.forEach((d, j) => { const op = d.options[idx[j]]; for (let k = 0; k < 4; k++) base[k] += op[k]; mealBase[d.mi] += op[0]; });
    fn(base, mealBase, idx.slice());
    let p = D.length - 1;
    while (p >= 0 && ++idx[p] >= D[p].options.length) { idx[p] = 0; p--; }
    if (p < 0) break;
  }
}

// One LP over the continuous scales for a fixed discrete choice.
//   kind 'maxdev'  : minimise t = the worst of the four |macro − target| / target
//   kind 'spread'  : inside the zone (pct), minimise (largest meal − smallest meal) in kcal
//   kind 'ratio'   : inside the zone, is "largest meal <= r × smallest meal" possible? (feasibility)
function solveLP(model, base, mealBase, T, shake, kind, arg) {
  const K = model.vars.length, M = model.M;
  const sh = shake ? [SHAKE.calories, SHAKE.carbs, SHAKE.protein, SHAKE.fat] : [0, 0, 0, 0];
  // totals_k = c0_k + sum A_ki x_i, with x_i = s_i − LO in [0, HI − LO]
  const c0 = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) { c0[k] = base[k] + sh[k]; model.vars.forEach((v) => { c0[k] += v.A[k] * v.lo; }); }
  const m0 = mealBase.slice();
  model.vars.forEach((v) => { m0[v.mi] += v.A[0] * v.lo; });
  const extra = kind === 'maxdev' ? 1 : kind === 'spread' ? 2 : 0;
  const n = K + extra;
  const A = [], b = [];
  const row = () => new Array(n).fill(0);
  for (let i = 0; i < K; i++) { const r = row(); r[i] = 1; A.push(r); b.push(model.vars[i].hi - model.vars[i].lo); }
  if (kind === 'maxdev') {
    for (let k = 0; k < 4; k++) {
      if (!(T[k] > 0)) continue;
      const r1 = row(), r2 = row();
      model.vars.forEach((v, i) => { r1[i] = v.A[k] / T[k]; r2[i] = -v.A[k] / T[k]; });
      r1[K] = -1; r2[K] = -1;
      A.push(r1); b.push((T[k] - c0[k]) / T[k]);
      A.push(r2); b.push(-(T[k] - c0[k]) / T[k]);
    }
    const c = row(); c[K] = 1;
    const res = lp(c, A, b);
    return { res, A, b, dev: res.status === 'optimal' ? res.x[K] : null };
  }
  const pct = kind === 'spread' ? arg.pct : arg.pct;
  for (let k = 0; k < 4; k++) {
    if (!(T[k] > 0)) continue;
    const r1 = row(), r2 = row();
    model.vars.forEach((v, i) => { r1[i] = v.A[k]; r2[i] = -v.A[k]; });
    A.push(r1); b.push(T[k] * (1 + pct) - c0[k]);
    A.push(r2); b.push(-(T[k] * (1 - pct) - c0[k]));
  }
  if (kind === 'spread') {
    for (let j = 0; j < M; j++) {
      const r1 = row(), r2 = row();
      model.vars.forEach((v, i) => { if (v.mi === j) { r1[i] = v.A[0]; r2[i] = -v.A[0]; } });
      r1[K] = -1; r2[K + 1] = 1; // meal_j <= u ; l <= meal_j
      A.push(r1); b.push(-m0[j]);
      A.push(r2); b.push(m0[j]);
    }
    const c = row(); c[K] = 1; c[K + 1] = -1;
    const res = lp(c, A, b);
    return { res, A, b };
  }
  if (kind === 'ratio') {
    const rr = arg.r;
    for (let j = 0; j < M; j++) for (let l = 0; l < M; l++) {
      if (j === l) continue;
      const r1 = row(); // meal_j − rr·meal_l <= 0
      model.vars.forEach((v, i) => { if (v.mi === j) r1[i] += v.A[0]; if (v.mi === l) r1[i] -= rr * v.A[0]; });
      A.push(r1); b.push(-(m0[j] - rr * m0[l]));
    }
    const res = lp(row(), A, b);
    return { res, A, b };
  }
  throw new Error('kind');
}

function describe(model, base, mealBase, pick, x, shake) {
  const tot = base.slice();
  const mealCal = mealBase.slice();
  const scales = model.vars.map((v, i) => {
    const s = v.lo + x[i];
    for (let k = 0; k < 4; k++) tot[k] += v.A[k] * s;
    mealCal[v.mi] += v.A[0] * s;
    return { name: v.name, mi: v.mi, scale: s, grams: v.g0 * s };
  });
  if (shake) { tot[0] += SHAKE.calories; tot[1] += SHAKE.carbs; tot[2] += SHAKE.protein; tot[3] += SHAKE.fat; }
  const disc = model.discrete.map((d, j) => ({ name: d.name, mi: d.mi, grams: d.grams[pick[j]] }));
  return { totals: tot, mealCal, scales, discrete: disc, shake: !!shake, spread: Math.max(...mealCal) / Math.min(...mealCal) };
}

// Best achievable worst-macro deviation (0.05 or less = the day can be on target).
function bestMaxDev(model, T, shake) {
  let best = null;
  eachDiscrete(model, (base, mealBase, pick) => {
    const r = solveLP(model, base, mealBase, T, shake, 'maxdev');
    if (r.res.status !== 'optimal') return;
    if (!best || r.dev < best.dev) best = { dev: r.dev, sol: describe(model, base, mealBase, pick, r.res.x, shake) };
  });
  return best;
}
// Most even split among on-target days (zone = pct). null when no on-target day exists.
function bestSpread(model, T, shake, pct) {
  let best = null, certs = 0, total = 0;
  eachDiscrete(model, (base, mealBase, pick) => {
    total++;
    const r = solveLP(model, base, mealBase, T, shake, 'spread', { pct: pct == null ? 0.05 : pct });
    if (r.res.status === 'infeasible') { if (checkFarkas(r.A, r.b, r.res.farkas)) certs++; return; }
    if (r.res.status !== 'optimal') return;
    const sol = describe(model, base, mealBase, pick, r.res.x, shake);
    if (!best || sol.spread < best.spread) best = sol;
  });
  return { best, infeasibleCertified: certs, choices: total };
}
function ratioFeasible(model, T, shake, pct, r) {
  let ok = null;
  eachDiscrete(model, (base, mealBase, pick) => {
    if (ok) return;
    const q = solveLP(model, base, mealBase, T, shake, 'ratio', { pct, r });
    if (q.res.status === 'optimal') ok = describe(model, base, mealBase, pick, q.res.x, shake);
  });
  return ok;
}
function minRatio(model, T, shake, pct) {
  if (!ratioFeasible(model, T, shake, pct, 1e6)) return null;
  let lo = 1, hi = 64, sol = null;
  for (let it = 0; it < 40; it++) {
    const mid = (lo + hi) / 2;
    const s = ratioFeasible(model, T, shake, pct, mid);
    if (s) { hi = mid; sol = s; } else lo = mid;
  }
  return { ratio: hi, sol };
}

// ---- what the app returns for these meals after a manual edit (the logic of planOps.computeDay) ----
function appDay(meals, T) {
  const mealData = meals.map((m) => ({
    recipe: { name: m.name, tags: (m.recipe && m.recipe.tags) || [] },
    ingredients: m.ingredients.map((i) => Object.assign({}, i, { adjustment: null })),
  }));
  const solved = alg.solveDayShakeAware(mealData, T[0], T[1], T[2], T[3]);
  const tot = [0, 0, 0, 0];
  const mealCal = [];
  solved.mealData.forEach((md) => {
    let c = 0;
    md.ingredients.forEach((i) => { if (i.isSpice) return; KEYS.forEach((k, j) => { tot[j] += i[k]; }); c += i.calories; });
    mealCal.push(c);
  });
  let shake = false;
  if (solved.planShake) { // the shake is the solver's decision, made together with the amounts
    shake = true;
    tot[0] += SHAKE.calories; tot[1] += SHAKE.carbs; tot[2] += SHAKE.protein; tot[3] += SHAKE.fat;
  }
  for (let k = 0; k < 4; k++) tot[k] = Math.round(tot[k] * 10) / 10; // the app stores day totals to one decimal
  const dev = Math.max(...tot.map((v, k) => (T[k] > 0 ? Math.abs(v - T[k]) / T[k] : 0)));
  const inZone = tot.every((v, k) => !(T[k] > 0) || (v >= T[k] * 0.95 && v <= T[k] * 1.05));
  return { totals: tot, mealCal, shake, planned: solved.planShake, dev, inZone, spread: Math.max(...mealCal) / Math.min(...mealCal), mealData: solved.mealData };
}

const pctOf = (tot, T) => tot.map((v, k) => Math.round((v / T[k]) * 1000) / 10);
const fmtTot = (tot, T) => `${Math.round(tot[0])} kcal  ${Math.round(tot[1])}C ${Math.round(tot[2])}P ${Math.round(tot[3])}F   (${pctOf(tot, T).join(' / ')} % of target)`;

module.exports = { mealByName, data, alg, SHAKE, KEYS, DEFAULT_T, recipeByName, mealOf, buildModel, eachDiscrete, solveLP, bestMaxDev, bestSpread, minRatio, ratioFeasible, appDay, pctOf, fmtTot, checkFarkas };
