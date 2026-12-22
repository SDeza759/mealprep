// algorithm.js — extracted from index.html. Mechanical extraction; algorithm logic unchanged.
// Browser usage: load data.js first, then this file. Then call initializeData() once.
// Node usage: require this module — data.js is loaded automatically via the shim below.

// Node compatibility: load data and expose as globals so the functions below work
// without any changes to their bodies. In the browser, data.js sets these as globals.
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(global, require('./data.js'));
}

// ===== MUTABLE MODULE STATE =====
// Solver diagnostics and recipe rotation tracker, exposed via the exported `state` object
// so importers can reset/inspect cleanly.
const state = {
  solverDiagnostics: [],
  recipeRotation: { counts: {}, totalSlots: 0 },
};

// ===== RANDOMNESS =====
// Every random draw in this file goes through rng(), so a run can be made reproducible.
// Unseeded (the default, and always the case in the browser) it IS Math.random, so behaviour
// is unchanged. setRandomSeed(n) swaps in a deterministic PRNG: the same seed replays the exact
// same plan, which is the only way to re-examine a week the harness reported as failing.
//
// NOTE: deliberately NOT called `seed` — `generatePlan`'s 8th arg already uses that name for the
// partial-regen dedup seed, which is an unrelated concept.
var _rng = Math.random;
// mulberry32: small, fast, well-distributed. Not cryptographic — it doesn't need to be.
function setRandomSeed(n) {
  if (n === null || n === undefined) { _rng = Math.random; return; }
  var a = (n >>> 0) || 1;
  _rng = function() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function rng() { return _rng(); }

// ===== UNIT INGREDIENT HELPERS =====
function isUnitBased(name) { return !!UNIT_INGREDIENTS[name]; }
function getUnitCount(name, grams) {
  var u = UNIT_INGREDIENTS[name];
  if (!u) return null;
  return Math.round(grams / u.gPerUnit);
}

// ===== ENRICHMENT FROM REGISTRY =====
function _enrichFromRegistry(ingredients) {
  ingredients.forEach(function(ing) {
    var reg = INGREDIENT_REGISTRY[ing.name];
    if (reg) {
      var s = ing.grams / 100;
      ing.calories = Math.round(reg.calories * s * 10) / 10;
      ing.carbs = Math.round(reg.carbs * s * 10) / 10;
      ing.protein = Math.round(reg.protein * s * 10) / 10;
      ing.fat = Math.round(reg.fat * s * 10) / 10;
    } else if (ing.calories === undefined && !ing.isSpice) {
      console.warn("[Registry] Missing entry for: " + ing.name);
      ing.calories = 0; ing.carbs = 0; ing.protein = 0; ing.fat = 0;
    }
  });
}

// ===== UTILITY: round to one decimal =====
function round1(n) { return Math.round(n * 10) / 10; }

// ===== STARTUP-DERIVED DATA =====
// Was top-level: assigned inside initializeData() so it picks up enriched RECIPES.
var DEFAULT_MACROS_PER100 = {};

// ===== INITIALIZATION (must be called once before any other algorithm function) =====
// Wraps the two top-level RECIPES.forEach blocks that previously ran at script load.
function initializeData() {
RECIPES.forEach(function(r) {
  var cookData = RECIPE_COOKING_DATA[r.name];
  if (cookData) { r.steps = cookData.steps; r.prepTime = cookData.prepTime; r.cookTime = cookData.cookTime; }
  var spices = RECIPE_SPICE_OVERRIDES[r.name] || [];
  spices.forEach(function(s) {
    r.ingredients.push({ name: s.name, grams: s.grams, calories: 0, carbs: 0, protein: 0, fat: 0, isSpice: true });
  });
  _enrichFromRegistry(r.ingredients);
  r.totalMacros = r.ingredients.reduce(function(a, i) {
    return { calories: a.calories+i.calories, carbs: a.carbs+i.carbs, protein: a.protein+i.protein, fat: a.fat+i.fat };
  }, { calories:0, carbs:0, protein:0, fat:0 });
  if (r.variants) {
    r.variants.forEach(function(v) {
      spices.forEach(function(s) {
        v.ingredients.push({ name: s.name, grams: s.grams, calories: 0, carbs: 0, protein: 0, fat: 0, isSpice: true });
      });
      _enrichFromRegistry(v.ingredients);
      v.totalMacros = v.ingredients.reduce(function(a, i) {
        return { calories: a.calories+i.calories, carbs: a.carbs+i.carbs, protein: a.protein+i.protein, fat: a.fat+i.fat };
      }, { calories:0, carbs:0, protein:0, fat:0 });
    });
  }
});

RECIPES.forEach(function(r) {
  r.ingredients.forEach(function(ing) {
    if (!ing.isSpice && !DEFAULT_MACROS_PER100[ing.name] && ing.grams > 0) {
      var s = 100 / ing.grams;
      DEFAULT_MACROS_PER100[ing.name] = { calories: round1(ing.calories * s), carbs: round1(ing.carbs * s), protein: round1(ing.protein * s), fat: round1(ing.fat * s) };
    }
  });
});
}

// ===== APPLY INGREDIENT OVERRIDES =====
function applyIngredientOverrides(ingredients, overrides) {
  if (!overrides || Object.keys(overrides).length === 0) return;
  ingredients.forEach(function(ing) {
    if (ing.isSpice || !overrides[ing.name]) return;
    var ov = overrides[ing.name];
    var s = ing.grams / 100;
    ing.calories = round1(ov.calories * s);
    ing.carbs = round1(ov.carbs * s);
    ing.protein = round1(ov.protein * s);
    ing.fat = round1(ov.fat * s);
  });
}

// RESCUE_ALLOWLIST and MEAT_FISH_NAMES: removed. Both were only used by the protein rescue
// phase and the macroNudge sequential selection gates, which were removed in the combo-first
// rewrite. No remaining references in the codebase.
// Dead reference scan complete: macroNudge, BREAKFAST_RECIPES, MAIN_RECIPES, rescueTotals,
// rescueProteinGap, boostTotals, boostProPct, bestRescueMi, boostMi — all confirmed absent.


// ===== PROTEIN SHAKE (single definition) =====
// One scoop, max one per day, never a meal card.
var PROTEIN_SHAKE = { scoops: 1, protein: 25, carbs: 3, fat: 1, calories: 120 };

// ===== TINY LP: minimise c·x subject to A x <= b, x >= 0 =====
// Dense two-phase simplex with Bland's rule (cannot cycle). Returns null when no x satisfies the
// rows, else { x, obj }. The problems here are small: 10–60 variables.
function lpMin(c, A, b) {
  var EPS = 1e-9;
  var m = A.length, n = c.length, i, j;
  var nArt = 0;
  for (i = 0; i < m; i++) if (b[i] < 0) nArt++;
  var N = n + m + nArt;
  var T = new Array(m), basis = new Array(m), ai = 0;
  for (i = 0; i < m; i++) {
    var row = new Float64Array(N + 1), sg = b[i] < 0 ? -1 : 1, Ai = A[i];
    for (j = 0; j < n; j++) row[j] = sg * Ai[j];
    row[n + i] = sg;
    row[N] = sg * b[i];
    if (sg < 0) { row[n + m + ai] = 1; basis[i] = n + m + ai; ai++; } else basis[i] = n + i;
    T[i] = row;
  }
  function pivot(r, col) {
    var pr = T[r], pv = pr[col], k, q;
    for (k = 0; k <= N; k++) pr[k] /= pv;
    for (q = 0; q < m; q++) {
      if (q === r) continue;
      var f = T[q][col];
      if (f === 0) continue;
      var rq = T[q];
      for (k = 0; k <= N; k++) rq[k] -= f * pr[k];
    }
    basis[r] = col;
  }
  // z = the objective row (reduced costs), carried through the pivots.
  function run(cost, maxCol) {
    var z = new Float64Array(N + 1), k, q;
    for (k = 0; k < N; k++) z[k] = cost[k];
    for (q = 0; q < m; q++) {
      var cb = cost[basis[q]];
      if (cb !== 0) { var rq = T[q]; for (k = 0; k <= N; k++) z[k] -= cb * rq[k]; }
    }
    for (var it = 0; it < 50000; it++) {
      var col = -1;
      for (k = 0; k < maxCol; k++) if (z[k] < -EPS) { col = k; break; }
      if (col === -1) return true;
      var r = -1, best = Infinity;
      for (q = 0; q < m; q++) {
        var a = T[q][col];
        if (a > EPS) {
          var ratio = T[q][N] / a;
          if (ratio < best - 1e-12 || (ratio <= best + 1e-12 && (r === -1 || basis[q] < basis[r]))) { best = ratio; r = q; }
        }
      }
      if (r === -1) return false; // unbounded: cannot happen here, every variable is boxed
      pivot(r, col);
      var f = z[col];
      if (f !== 0) { var pr = T[r]; for (k = 0; k <= N; k++) z[k] -= f * pr[k]; }
    }
    return false;
  }
  if (nArt) {
    var cost1 = new Float64Array(N);
    for (j = n + m; j < N; j++) cost1[j] = 1;
    run(cost1, N);
    var w = 0;
    for (i = 0; i < m; i++) if (basis[i] >= n + m) w += T[i][N];
    if (w > 1e-7) return null;
    for (i = 0; i < m; i++) {
      if (basis[i] >= n + m) {
        for (j = 0; j < n + m; j++) if (Math.abs(T[i][j]) > 1e-7) { pivot(i, j); break; }
      }
    }
  }
  var cost2 = new Float64Array(N);
  for (j = 0; j < n; j++) cost2[j] = c[j];
  if (!run(cost2, n + m)) return null;
  var x = new Array(n), obj = 0;
  for (j = 0; j < n; j++) x[j] = 0;
  for (i = 0; i < m; i++) if (basis[i] < n) x[basis[i]] = T[i][N];
  for (j = 0; j < n; j++) obj += c[j] * x[j];
  return { x: x, obj: obj };
}

// ===== WHAT MOVES IN A MEAL =====
// free   - scales on its own between 0.5x and 3.0x of the recipe;
// egg    - moves in 50 g steps;
// fixed  - counted items (bread, tortillas, a banana) and an egg that only binds: as written;
// side   - spices, soy sauce and everything under 50 kcal (vegetables, aromatics, a spoon of oil).
// Sides are not free to chase a macro, but they follow the SIZE of the meal: a meal served at twice
// the recipe's calories gets twice the spinach, garlic and salt. That tie is linear. With D = the
// recipe's calories without its sides, a side's scale is (calories of everything else) / D, so each
// other ingredient simply carries its share of the sides with it. `carry` is that share: the sides'
// macros per calorie of the rest.
function mealShape(ingredients) {
  var free = [], eggs = [], fixed = [], sides = [];
  var sideMac = [0, 0, 0, 0], coreCal = 0;
  ingredients.forEach(function(ing, ii) {
    var A = [ing.calories || 0, ing.carbs || 0, ing.protein || 0, ing.fat || 0];
    var it = { ii: ii, ing: ing, A: A };
    if (ing.isSpice) { sides.push(it); return; }
    if (ing.name === "Egg") {
      // An egg that is not the meal's top protein source is a binder (katsu, milanese…): as written.
      var binder = ingredients.some(function(o) { return o.name !== "Egg" && !o.isSpice && (o.protein || 0) > A[2]; });
      (binder ? fixed : eggs).push(it);
    } else if (isUnitBased(ing.name)) fixed.push(it);
    else if (ing.name === "Soy Sauce" || A[0] < 50) {
      sides.push(it);
      for (var k = 0; k < 4; k++) sideMac[k] += A[k];
      return;
    } else free.push(it);
    coreCal += A[0];
  });
  var carry = sideMac.map(function(v) { return coreCal > 0 ? v / coreCal : 0; });
  return { free: free, eggs: eggs, fixed: fixed, sides: sides, coreCal: coreCal, carry: carry };
}
// An ingredient's macros together with the sides it brings along.
function withSides(A, carry) { return A.map(function(v, k) { return v + A[0] * carry[k]; }); }
// Sides in kitchen amounts: whole grams, seasoning to half a gram, never nothing.
function sideGrams(ing, scale) {
  if (ing.isSpice) return Math.max(Math.min(0.5, ing.grams), Math.round(ing.grams * scale * 2) / 2);
  return Math.max(Math.min(1, ing.grams), Math.round(ing.grams * scale));
}

// ===== EXACT DAY SOLVER =====
// The rules about WHAT may change (see mealShape above): an ingredient scales between 0.5x and 3.0x
// of the recipe unless it is counted in units; eggs move in 50 g steps, and an egg that only binds
// stays as written; spices, soy sauce and items under 50 kcal follow the size of their meal. HOW the
// amounts are found is exact. The old solver walked downhill from the recipe and stopped at the first acceptable point,
// so it could miss a day that existed, and it had no say in how the calories were split. Each
// question is now put to a linear programme, which answers it exactly:
//   Can the day be on target (all four numbers within 5%)? If these meals can do it, it is found.
//   Then, in this order,
//     1. the most even calorie split between the meals (a miss beyond ACC counts against it, so a
//        sliver of evenness is never bought with a day that only just scrapes into the zone),
//     2. each meal scaled as proportionally as possible (the least stretched recipe),
//     3. totals as close to the targets as 1 and 2 leave room for.
//   If it cannot be on target, the totals are the closest there are (least squares on the four
//   percentages, calories and protein counted double), and steps 1–3 follow for whatever freedom
//   is left: a number that ended up outside the zone stays put, one inside stays inside.
// opts.shake: false = no shake · true = one shake is part of the day · 'auto' = no shake if the
// meals can be on target alone; else a shake if that puts the day on target; else, on a day that
// cannot be on target, a shake only when protein is below the zone without one and the day ends
// up closer with it (the amounts are then solved WITH the shake, not around it).
// Returns { planShake, onTarget, reachable, proven, bestMiss, totals, mealCal, stretch }; reachable
// false with proven true = no amounts put these meals on target. `stretch` = how far the recipes were
// pulled out of proportion: the average over the meals of ln(largest scale / smallest scale).
var DAY_SOLVE = {
  LO: 0.5, HI: 3.0,
  ZONE: 0.05,       // the one fixed rule: every number within 5% of its target
  ZONE_SAFE: 0.048, // aimed at when reachable, so rounding to whole grams cannot tip a day out
  EVEN: 0.02,       // meals within 2% of an even share of each other count as even
  ACC: 0.02,        // totals within 2% count as exact
  MISS_COST: 2,     // a point of miss beyond ACC weighs as much as 2 points of unevenness
  STRETCH_COST: 0.06,  // a full 1x of stretch inside a meal weighs as much as this much unevenness
  OFF_W: [2, 1, 2, 1], // a day that cannot be on target: calories and protein count double (carbs and fat once)
  MAX_CHOICES: 256  // egg amounts move in 50 g steps; up to this many combinations are all tried
};

function solveDay(allMealData, targetCal, targetCarbs, targetProtein, targetFat, opts) {
  opts = opts || {};
  var C = DAY_SOLVE;
  var T = [targetCal, targetCarbs, targetProtein, targetFat];
  var macroKeys = ["calories", "carbs", "protein", "fat"];
  var M = allMealData.length, k, i, j;
  var SH = [PROTEIN_SHAKE.calories, PROTEIN_SHAKE.carbs, PROTEIN_SHAKE.protein, PROTEIN_SHAKE.fat];

  // ----- classify ingredients -----
  var baseline = [0, 0, 0, 0], ownBaseline = [0, 0, 0, 0]; // fixed items, with and without the sides they bring
  var mealFixedCal = [], mealFixedCore = [];
  var vars = [];  // free to scale: { mi, ii, grams0, A, perGram }
  var eggs = [];  // 50 g steps:    { ..., grams: [options] }
  for (i = 0; i < M; i++) { mealFixedCal.push(0); mealFixedCore.push(0); }
  var shapes = allMealData.map(function(meal) { return mealShape(meal.ingredients); });
  // `A` / `perGram` are the ingredient's own macros; `E` adds the sides it brings along, and is what
  // every linear programme below works with.
  shapes.forEach(function(sh, mi) {
    sh.fixed.forEach(function(it) {
      var F = withSides(it.A, sh.carry);
      for (var f = 0; f < 4; f++) { baseline[f] += F[f]; ownBaseline[f] += it.A[f]; }
      mealFixedCal[mi] += F[0];
      mealFixedCore[mi] += it.A[0];
    });
    function movable(it) {
      var g0 = it.ing.grams, E = withSides(it.A, sh.carry);
      return { mi: mi, ii: it.ii, grams0: g0, A: E, perGramE: E.map(function(v) { return v / g0; }), perGram: it.A.map(function(v) { return v / g0; }) };
    }
    sh.free.forEach(function(it) {
      var v = movable(it), g0 = v.grams0;
      // whole grams: the smallest and largest amounts inside 0.5x–3.0x
      v.gMin = Math.ceil(g0 * C.LO - 1e-9); v.gMax = Math.max(v.gMin, Math.floor(g0 * C.HI + 1e-9));
      v.lo = v.gMin / g0; v.span = (v.gMax - v.gMin) / g0;
      vars.push(v);
    });
    sh.eggs.forEach(function(it) {
      var v = movable(it), g0 = v.grams0;
      var minG = Math.ceil(g0 * C.LO / 50) * 50, maxG = Math.floor(g0 * C.HI / 50) * 50;
      if (minG <= 0) minG = 50;
      v.grams = [];
      for (var g = minG; g <= maxG; g += 50) v.grams.push(g);
      if (!v.grams.length) v.grams.push(Math.max(50, Math.round(g0 / 50) * 50));
      eggs.push(v);
    });
  });
  var K = vars.length;
  var zoneLo = Math.round(100 * (1 - C.ZONE) * 1e6) / 1e6, zoneHi = Math.round(100 * (1 + C.ZONE) * 1e6) / 1e6; // 95 and 105
  var result = { planShake: false, onTarget: false, reachable: false, proven: true, bestMiss: null, stretch: 0 };
  if (K === 0 && eggs.length === 0) return result;

  var evenShare = (targetCal > 0 ? targetCal : 1) / M;
  var hasSpread = M >= 2, hasDist = false;
  var adjustables = []; // per meal: how many items can move (a proportion row needs two)
  for (i = 0; i < M; i++) adjustables.push(0);
  vars.forEach(function(v) { adjustables[v.mi]++; });
  eggs.forEach(function(v) { adjustables[v.mi]++; });
  for (j = 0; j < M; j++) if (adjustables[j] >= 2) hasDist = true;

  // ----- egg choices: eggs move in 50 g steps, so each combination of steps is its own problem -----
  function makeChoice(pick) {
    var base = baseline.slice(), mealBase = mealFixedCal.slice(), eggScale = [];
    for (var q = 0; q < eggs.length; q++) {
      var e = eggs[q], g = e.grams[pick[q]];
      for (var kk = 0; kk < 4; kk++) base[kk] += e.perGramE[kk] * g;
      mealBase[e.mi] += e.perGramE[0] * g;
      eggScale.push(g / e.grams0);
    }
    return { pick: pick.slice(), base: base, mealBase: mealBase, eggScale: eggScale };
  }
  var nChoices = 1;
  eggs.forEach(function(e) { nChoices *= e.grams.length; });
  var exhaustive = nChoices <= C.MAX_CHOICES; // true for every day with up to three egg dishes

  // ----- one linear programme over the scales (x_i = scale_i − its lowest scale) -----
  // macro[k]: null, or { c: centre (default the target), band: |miss| <= band, t: |miss| − t <= off }
  // spread:   null | 'var' | number — meals' calories within (number × an even share) of each other
  // dist:     null | 'var' | number — within a meal, scales within `number` of each other
  // w:        objective weights { t, spread, dist }
  function runLP(ch, shake, macro, spread, dist, w) {
    var n = K, tI = -1, uI = -1, lI = -1, dI = -1, hiI = [], loI = [];
    var useT = false;
    for (k = 0; k < 4; k++) if (macro[k] && macro[k].t && T[k] > 0) useT = true;
    if (useT) tI = n++;
    var useSpread = spread !== null && hasSpread;
    if (useSpread) { uI = n++; lI = n++; }
    var useDist = dist !== null && hasDist;
    if (useDist) {
      for (j = 0; j < M; j++) { if (adjustables[j] >= 2) { hiI[j] = n++; loI[j] = n++; } else { hiI[j] = -1; loI[j] = -1; } }
      dI = n++;
    }
    var A = [], b = [], r;
    function row() { var a = new Array(n); for (var q = 0; q < n; q++) a[q] = 0; return a; }
    for (i = 0; i < K; i++) { r = row(); r[i] = 1; A.push(r); b.push(vars[i].span); }
    for (k = 0; k < 4; k++) {
      var sp = macro[k];
      if (!sp || !(T[k] > 0)) continue;
      var c0 = ch.base[k] + (shake ? SH[k] : 0);
      for (i = 0; i < K; i++) c0 += vars[i].A[k] * vars[i].lo;
      var p0 = (c0 - (sp.c == null ? T[k] : sp.c)) / T[k]; // miss at x = 0
      var r1, r2;
      if (sp.band != null) {
        r1 = row(); r2 = row();
        for (i = 0; i < K; i++) { r1[i] = vars[i].A[k] / T[k]; r2[i] = -r1[i]; }
        A.push(r1); b.push(sp.band - p0); A.push(r2); b.push(sp.band + p0);
      }
      if (sp.t) {
        r1 = row(); r2 = row();
        for (i = 0; i < K; i++) { r1[i] = vars[i].A[k] / T[k]; r2[i] = -r1[i]; }
        r1[tI] = -1; r2[tI] = -1;
        A.push(r1); b.push((sp.off || 0) - p0); A.push(r2); b.push((sp.off || 0) + p0);
      }
    }
    if (useSpread) {
      for (j = 0; j < M; j++) {
        var m0 = ch.mealBase[j];
        for (i = 0; i < K; i++) if (vars[i].mi === j) m0 += vars[i].A[0] * vars[i].lo;
        var s1 = row(), s2 = row();
        for (i = 0; i < K; i++) if (vars[i].mi === j) { s1[i] = vars[i].A[0] / evenShare; s2[i] = -s1[i]; }
        s1[uI] = -1; s2[lI] = 1; // meal <= u ; l <= meal
        A.push(s1); b.push(-m0 / evenShare);
        A.push(s2); b.push(m0 / evenShare);
      }
      if (spread !== 'var') { r = row(); r[uI] = 1; r[lI] = -1; A.push(r); b.push(spread); }
    }
    if (useDist) {
      for (i = 0; i < K; i++) {
        j = vars[i].mi;
        if (hiI[j] < 0) continue;
        r = row(); r[i] = 1; r[hiI[j]] = -1; A.push(r); b.push(-vars[i].lo); // scale_i <= hi_j
        r = row(); r[i] = -1; r[loI[j]] = 1; A.push(r); b.push(vars[i].lo);  // lo_j <= scale_i
      }
      for (i = 0; i < eggs.length; i++) {
        j = eggs[i].mi;
        if (hiI[j] < 0) continue;
        var es = ch.eggScale[i];
        r = row(); r[hiI[j]] = -1; A.push(r); b.push(-es);
        r = row(); r[loI[j]] = 1; A.push(r); b.push(es);
      }
      for (j = 0; j < M; j++) {
        if (hiI[j] < 0) continue;
        r = row(); r[hiI[j]] = 1; r[loI[j]] = -1; r[dI] = -1; A.push(r); b.push(0);
      }
      if (dist !== 'var') { r = row(); r[dI] = 1; A.push(r); b.push(dist); }
    }
    var c = row();
    if (useT && w.t) c[tI] = w.t;
    if (useSpread && w.spread) { c[uI] = w.spread; c[lI] = -w.spread; }
    if (useDist && w.dist) {
      c[dI] = w.dist;
      for (j = 0; j < M; j++) if (hiI[j] >= 0) { c[hiI[j]] += 0.1 * w.dist; c[loI[j]] -= 0.1 * w.dist; }
    }
    var sol = lpMin(c, A, b);
    if (!sol) return null;
    return { x: sol.x.slice(0, K), obj: sol.obj, t: useT ? sol.x[tI] : 0,
             spread: useSpread ? sol.x[uI] - sol.x[lI] : 0, dist: useDist ? sol.x[dI] : 0 };
  }
  // Ask one question of every egg choice still alive; drop the ones that cannot answer it.
  function ask(alive, shake, macroOf, spread, dist, w) {
    var out = [];
    alive.forEach(function(ch) {
      var r = runLP(ch, shake, typeof macroOf === 'function' ? macroOf(ch) : macroOf, spread, dist, w);
      if (!r) return;
      ch.r = r; ch.x = r.x;
      out.push(ch);
    });
    return out;
  }
  function best(alive) {
    var b = null;
    alive.forEach(function(ch) { if (!b || ch.r.obj < b.r.obj - 1e-12) b = ch; });
    return b;
  }
  function within(alive, slack) {
    var b = best(alive);
    return b ? alive.filter(function(ch) { return ch.r.obj <= b.r.obj + slack; }) : [];
  }
  function all4(spec) { return [spec, spec, spec, spec]; }

  // Proportions, then accuracy — inside whatever the macro rows and the split allow.
  function polish(alive, shake, macroOf, spreadBand, finishOf) {
    var b;
    if (hasDist && alive.length) {
      var d = ask(alive, shake, macroOf, spreadBand, 'var', { dist: 1 });
      if (d.length) {
        b = best(d);
        alive = within(d, 0.02);
        var fin = ask(alive, shake, finishOf, spreadBand, b.r.dist + 0.02, { t: 1 });
        if (fin.length) alive = fin;
      }
    } else if (alive.length) {
      var fin2 = ask(alive, shake, finishOf, spreadBand, null, { t: 1 });
      if (fin2.length) alive = fin2;
    }
    return best(alive);
  }

  function onTargetPath(shake, zone, alive) {
    var spreadBand = null, accBand;
    if (hasSpread) {
      // evenness, with a miss beyond ACC counted against it
      alive = ask(alive, shake, all4({ band: zone, t: true, off: C.ACC }), 'var', C.STRETCH_COST > 0 ? 'var' : null, { spread: 1, t: C.MISS_COST, dist: C.STRETCH_COST });
      var b = best(alive);
      if (!b) return null;
      alive = within(alive, 0.005);
      spreadBand = Math.max(b.r.spread + 0.005, C.EVEN);
      accBand = Math.min(zone, C.ACC + b.r.t + 0.001);
    } else {
      var t4 = Infinity;
      alive.forEach(function(ch) { if (ch.t4 < t4) t4 = ch.t4; });
      accBand = Math.min(zone, Math.max(C.ACC, t4 + 0.001));
      alive = alive.filter(function(ch) { return ch.t4 <= accBand + 1e-9; });
    }
    return polish(alive, shake, all4({ band: accBand }), spreadBand, all4({ t: true }));
  }

  // A day that cannot be on target: the closest day, by least squares on the four percentage
  // misses with calories and protein counted double (OFF_W). Measured on every two-meal day and
  // 6,000 three-meal days that cannot be on target, that weighting leaves more numbers on target
  // than equal weights and than the old solver, without the runaway fat a hard "calories and
  // protein first" rule produces. Solved by accelerated projected gradient; the totals of the
  // minimum are unique, which amounts produce them is settled by offTargetPath.
  function closest(ch, shake) {
    var a = [], p = [], q, it, W = C.OFF_W;
    for (k = 0; k < 4; k++) {
      var on = T[k] > 0, rowK = [];
      var c0 = ch.base[k] + (shake ? SH[k] : 0);
      for (i = 0; i < K; i++) rowK.push(on ? vars[i].A[k] / T[k] : 0);
      a.push(rowK); p.push(on ? (c0 - T[k]) / T[k] : 0);
    }
    function missAt(sc) { var e = p.slice(); for (var kk = 0; kk < 4; kk++) for (var ii = 0; ii < K; ii++) e[kk] += a[kk][ii] * sc[ii]; return e; }
    function lossOf(e) { return W[0] * e[0] * e[0] + W[1] * e[1] * e[1] + W[2] * e[2] * e[2] + W[3] * e[3] * e[3]; }
    var s = [];
    for (i = 0; i < K; i++) s.push(Math.max(vars[i].lo, Math.min(vars[i].lo + vars[i].span, 1)));
    if (K > 0) {
      // step 1/L, L = 2 × largest eigenvalue of a·aᵀ (4×4, power iteration)
      var G = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], v = [1, 1, 1, 1], lam = 0;
      for (k = 0; k < 4; k++) for (q = 0; q < 4; q++) for (i = 0; i < K; i++) G[k][q] += Math.sqrt(W[k] * W[q]) * a[k][i] * a[q][i];
      for (it = 0; it < 60; it++) {
        var nv = [0, 0, 0, 0], norm = 0;
        for (k = 0; k < 4; k++) { for (q = 0; q < 4; q++) nv[k] += G[k][q] * v[q]; norm += nv[k] * nv[k]; }
        norm = Math.sqrt(norm);
        if (!(norm > 0)) break;
        lam = norm;
        for (k = 0; k < 4; k++) v[k] = nv[k] / norm;
      }
      var L = 2 * lam * 1.01 + 1e-12, y = s.slice(), tk = 1;
      for (it = 0; it < 6000; it++) {
        var e = missAt(y), sNew = [], move = 0, dot = 0;
        for (i = 0; i < K; i++) {
          var gr = 0;
          for (k = 0; k < 4; k++) gr += 2 * W[k] * e[k] * a[k][i];
          var val = y[i] - gr / L;
          val = val < vars[i].lo ? vars[i].lo : val > vars[i].lo + vars[i].span ? vars[i].lo + vars[i].span : val;
          sNew.push(val);
          dot += (y[i] - val) * (val - s[i]);
          if (Math.abs(val - s[i]) > move) move = Math.abs(val - s[i]);
        }
        if (dot > 0) { tk = 1; y = sNew.slice(); }             // overshoot: restart the momentum
        else {
          var tn = (1 + Math.sqrt(1 + 4 * tk * tk)) / 2;
          for (i = 0; i < K; i++) y[i] = sNew[i] + ((tk - 1) / tn) * (sNew[i] - s[i]);
          tk = tn;
        }
        s = sNew;
        if (move < 1e-11) break;
      }
    }
    var eFin = missAt(s);
    ch.x = s.map(function(val, q5) { return val - vars[q5].lo; });
    ch.loss = lossOf(eFin);
    ch.m = eFin.map(function(val, kk) { return T[kk] > 0 ? T[kk] * (1 + val) : 0; });
    ch.r = { obj: ch.loss };
  }
  function offTargetPath(shake, alive) {
    alive.forEach(function(ch) { closest(ch, shake); ch.fitX = ch.x; });
    var b = best(alive);
    var out = { loss: b.loss, ch: b };
    alive = alive.filter(function(ch) { return ch.loss <= b.loss * 1.01 + 1e-12; });
    // A number the fit left outside the zone stays where it is (to a fifth of a point); a number
    // it left inside may move, but only inside. Then the same order as on an on-target day:
    // even split, proportions, accuracy. Rounding to whole grams must not tip a number that was
    // inside out of the zone: if it does, the same again with less room, last the fit as it is.
    function specs(free) { return function(ch) { return ch.held.map(function(hd) { return hd || free; }); }; }
    var rooms = [C.ZONE_SAFE, 0.04, 0.03];
    for (var ri = 0; ri < rooms.length; ri++) {
      var room = rooms[ri], spreadBand = null, accBand = room, cand = alive;
      cand.forEach(function(ch) {
        ch.x = ch.fitX; ch.r = { obj: ch.loss };
        ch.held = ch.m.map(function(val, kk) {
          if (!(T[kk] > 0)) return null;
          return Math.abs(val - T[kk]) / T[kk] > room ? { c: val, band: 0.002 } : null;
        });
      });
      if (hasSpread) {
        var sp = ask(cand, shake, specs({ band: room, t: true, off: C.ACC }), 'var', C.STRETCH_COST > 0 ? 'var' : null, { spread: 1, t: C.MISS_COST, dist: C.STRETCH_COST });
        if (!sp.length) continue;
        var sb = best(sp);
        cand = within(sp, 0.005);
        spreadBand = Math.max(sb.r.spread + 0.005, C.EVEN);
        accBand = Math.min(room, C.ACC + sb.r.t + 0.001);
      }
      var done = polish(cand, shake, specs({ band: accBand }), spreadBand, specs({ t: true }));
      if (!done) continue;
      var real = realise(done, shake), kept = true;
      for (k = 0; k < 4; k++) {
        if (!(T[k] > 0) || done.held[k]) continue;
        var pc = real.totals[k] / T[k] * 100;
        if (pc < zoneLo || pc > zoneHi) kept = false;
      }
      if (kept) { out.ch = done; return out; }
    }
    b.x = b.fitX;
    return out;
  }

  // The sides of every meal once the rest of it is in whole grams: { mi, ii, grams, mac }.
  function sidesFor(core) {
    var out = [];
    shapes.forEach(function(sh, mi) {
      var scale = sh.coreCal > 0 ? core[mi] / sh.coreCal : 1;
      sh.sides.forEach(function(it) {
        var g0 = it.ing.grams, g = sideGrams(it.ing, scale);
        out.push({ mi: mi, ii: it.ii, grams: g, grams0: g0, mac: it.A.map(function(v) { return round1(v / g0 * g); }) });
      });
    });
    return out;
  }
  function sumSides(sides) {
    var t = [0, 0, 0, 0];
    sides.forEach(function(x) { for (var q = 0; q < 4; q++) t[q] += x.mac[q]; });
    return t;
  }

  // Turn a choice into grams and totals exactly as they will be written. `heldSides` keeps the sides
  // a whole-gram repair started from (a gram of rice does not move the salt).
  function realise(ch, shake, heldSides) {
    var grams = [], eggGrams = [], tot = ownBaseline.slice(), mealCal = mealFixedCore.slice();
    for (i = 0; i < K; i++) {
      var g = Math.round(vars[i].grams0 * (vars[i].lo + ch.x[i]));
      g = g < vars[i].gMin ? vars[i].gMin : g > vars[i].gMax ? vars[i].gMax : g;
      grams.push(g);
      for (k = 0; k < 4; k++) tot[k] += round1(vars[i].perGram[k] * g);
      mealCal[vars[i].mi] += round1(vars[i].perGram[0] * g);
    }
    for (i = 0; i < eggs.length; i++) {
      var eg = eggs[i].grams[ch.pick[i]];
      eggGrams.push(eg);
      for (k = 0; k < 4; k++) tot[k] += round1(eggs[i].perGram[k] * eg);
      mealCal[eggs[i].mi] += round1(eggs[i].perGram[0] * eg);
    }
    var sides = heldSides || sidesFor(mealCal), sideTot = sumSides(sides);
    for (k = 0; k < 4; k++) tot[k] += sideTot[k];
    sides.forEach(function(x) { mealCal[x.mi] += x.mac[0]; });
    if (shake) for (k = 0; k < 4; k++) tot[k] += SH[k];
    // On target is judged exactly as the app judges the stored day: totals to one decimal, each
    // as a percentage of its target, none below 95 or above 105.
    var inZone = true, miss = 0;
    for (k = 0; k < 4; k++) {
      tot[k] = round1(tot[k]);
      if (!(T[k] > 0)) continue;
      var pc = tot[k] / T[k] * 100;
      if (Math.abs(pc - 100) > miss) miss = Math.abs(pc - 100);
      if (pc < zoneLo || pc > zoneHi) inZone = false;
    }
    miss /= 100;
    return { grams: grams, eggGrams: eggGrams, sides: sides, totals: tot, mealCal: mealCal, inZone: inZone, miss: miss };
  }

  // Whole-gram repair for a day that rounding tipped out of the zone: move one ingredient by a
  // gram, or two ingredients by a gram each, for as long as that shrinks the worst miss.
  function nudge(real, ch, shake) {
    var grams = real.grams.slice(), q;
    var fixedTot = ownBaseline.slice(), heldTot = sumSides(real.sides);
    for (k = 0; k < 4; k++) fixedTot[k] += heldTot[k];
    for (q = 0; q < eggs.length; q++) for (k = 0; k < 4; k++) fixedTot[k] += round1(eggs[q].perGram[k] * real.eggGrams[q]);
    if (shake) for (k = 0; k < 4; k++) fixedTot[k] += SH[k];
    function missNow() {
      var mx = 0;
      for (k = 0; k < 4; k++) {
        if (!(T[k] > 0)) continue;
        var tot = fixedTot[k];
        for (q = 0; q < K; q++) tot += round1(vars[q].perGram[k] * grams[q]);
        var dv = Math.abs(round1(tot) / T[k] * 100 - 100) / 100;
        if (dv > mx) mx = dv;
      }
      return mx;
    }
    function ok(idx) { return grams[idx] >= vars[idx].gMin && grams[idx] <= vars[idx].gMax; }
    var cur = missNow();
    for (var pass = 0; pass < 80 && cur > C.ZONE - 0.0005; pass++) {
      var bI = -1, bD = 0, bJ = -1, bE = 0, bM = cur, mm, d, e2, i2;
      for (i = 0; i < K; i++) for (d = -1; d <= 1; d += 2) {
        grams[i] += d;
        if (ok(i)) { mm = missNow(); if (mm < bM - 1e-12) { bM = mm; bI = i; bD = d; bJ = -1; } }
        grams[i] -= d;
      }
      if (bI < 0) {
        for (i = 0; i < K; i++) for (d = -1; d <= 1; d += 2) {
          grams[i] += d;
          if (ok(i)) for (i2 = i + 1; i2 < K; i2++) for (e2 = -1; e2 <= 1; e2 += 2) {
            grams[i2] += e2;
            if (ok(i2)) { mm = missNow(); if (mm < bM - 1e-12) { bM = mm; bI = i; bD = d; bJ = i2; bE = e2; } }
            grams[i2] -= e2;
          }
          grams[i] -= d;
        }
      }
      if (bI < 0) break;
      grams[bI] += bD;
      if (bJ >= 0) grams[bJ] += bE;
      cur = bM;
    }
    if (cur > C.ZONE + 1e-9 && K <= 12) {
      // last resort: every round-up / round-down combination of the exact amounts
      var exact = [], keepG = grams.slice(), bestG = null, bestMiss = cur, combo, total = 1 << K;
      for (q = 0; q < K; q++) exact.push(vars[q].grams0 * (vars[q].lo + ch.x[q]));
      for (combo = 0; combo < total; combo++) {
        var valid = true;
        for (q = 0; q < K; q++) {
          grams[q] = (combo >> q) & 1 ? Math.ceil(exact[q]) : Math.floor(exact[q]);
          if (!ok(q)) { valid = false; break; }
        }
        if (!valid) continue;
        var cm = missNow();
        if (cm < bestMiss - 1e-12) { bestMiss = cm; bestG = grams.slice(); }
      }
      grams = bestG || keepG;
    }
    var keep = ch.x;
    ch.x = grams.map(function(g, qi) { return g / vars[qi].grams0 - vars[qi].lo; });
    var out = realise(ch, shake, real.sides);
    ch.x = keep;
    return out;
  }

  // A day that cannot be on target, once it is in whole grams: if moving one ingredient by up to
  // three grams puts one more number on target without pushing another out (and without making
  // the day measurably less close), take it. A number at 94.98% reads as a miss; a gram fixes it.
  function settle(real, ch, shake) {
    var grams = real.grams.slice(), fixedTot = ownBaseline.slice(), heldTot = sumSides(real.sides), q, pass, d;
    for (k = 0; k < 4; k++) fixedTot[k] += heldTot[k];
    for (q = 0; q < eggs.length; q++) for (k = 0; k < 4; k++) fixedTot[k] += round1(eggs[q].perGram[k] * real.eggGrams[q]);
    if (shake) for (k = 0; k < 4; k++) fixedTot[k] += SH[k];
    function look() {
      var on = [], count = 0, loss = 0;
      for (var kk = 0; kk < 4; kk++) {
        if (!(T[kk] > 0)) { on.push(true); continue; }
        var tot = fixedTot[kk];
        for (var qq = 0; qq < K; qq++) tot += round1(vars[qq].perGram[kk] * grams[qq]);
        var pc = round1(tot) / T[kk] * 100;
        on.push(pc >= zoneLo && pc <= zoneHi);
        if (on[kk]) count++;
        loss += C.OFF_W[kk] * (pc / 100 - 1) * (pc / 100 - 1);
      }
      return { on: on, count: count, loss: loss };
    }
    var cur = look(), changed = false;
    for (pass = 0; pass < 4; pass++) {
      var move = null;
      for (i = 0; i < K; i++) for (d = -3; d <= 3; d++) {
        if (!d || grams[i] + d < vars[i].gMin || grams[i] + d > vars[i].gMax) continue;
        grams[i] += d;
        var st = look(), lost = false;
        for (k = 0; k < 4; k++) if (cur.on[k] && !st.on[k]) lost = true;
        if (!lost && st.count > cur.count && st.loss <= cur.loss * 1.03 + 1e-6 &&
            (!move || st.count > move.st.count || (st.count === move.st.count && st.loss < move.st.loss))) move = { i: i, d: d, st: st };
        grams[i] -= d;
      }
      if (!move) break;
      grams[move.i] += move.d;
      cur = move.st;
      changed = true;
    }
    if (!changed) return real;
    var keep = ch.x;
    ch.x = grams.map(function(g, qi) { return g / vars[qi].grams0 - vars[qi].lo; });
    var out = realise(ch, shake, real.sides);
    ch.x = keep;
    return out;
  }

  // The closest the four numbers can get together (the smallest possible worst miss), per egg choice.
  function centre(ch, shake) {
    var r = runLP(ch, shake, all4({ t: true }), null, null, { t: 1 });
    ch.t4 = r ? r.t : Infinity;
    if (r) { ch.r = r; ch.x = r.x; }
    return ch;
  }
  function pool(shake) {
    var list = [], idx = eggs.map(function() { return 0; }), q;
    if (exhaustive) {
      for (;;) {
        list.push(centre(makeChoice(idx), shake));
        q = eggs.length - 1;
        while (q >= 0 && ++idx[q] >= eggs[q].grams.length) { idx[q] = 0; q--; }
        if (q < 0) break;
      }
      return list;
    }
    // Four or more egg dishes in one day: too many combinations to try them all. Start from the
    // recipe amounts, change one egg at a time for as long as the day gets closer, and keep every
    // combination visited.
    var seen = {};
    function visit(pick) {
      var key = pick.join(",");
      if (!seen[key]) { seen[key] = centre(makeChoice(pick), shake); list.push(seen[key]); }
      return seen[key];
    }
    var cur = visit(eggs.map(function(e) {
      var near = 0;
      e.grams.forEach(function(g, gi) { if (Math.abs(g - e.grams0) < Math.abs(e.grams[near] - e.grams0)) near = gi; });
      return near;
    }));
    for (var sweep = 0; sweep < 3; sweep++) {
      var moved = false;
      for (q = 0; q < eggs.length; q++) {
        for (var o = 0; o < eggs[q].grams.length; o++) {
          var pick = cur.pick.slice();
          pick[q] = o;
          var cand = visit(pick);
          if (cand.t4 < cur.t4 - 1e-9) { cur = cand; moved = true; }
        }
      }
      if (!moved) break;
    }
    return list;
  }
  // With the eggs free to take any amount between their smallest and largest step: the smallest
  // possible worst miss. If even that is outside the zone, no combination of steps can be on
  // target — the proof for a day with too many egg combinations to try one by one.
  function relaxedMiss(shake) {
    var K0 = K;
    eggs.forEach(function(e) {
      vars.push({ mi: e.mi, ii: e.ii, grams0: e.grams0, A: e.A, perGram: e.perGram, perGramE: e.perGramE,
                  lo: e.grams[0] / e.grams0, span: (e.grams[e.grams.length - 1] - e.grams[0]) / e.grams0 });
    });
    K = vars.length;
    var r = runLP({ base: baseline, mealBase: mealFixedCal, eggScale: [] }, shake, all4({ t: true }), null, null, { t: 1 });
    vars.length = K0; K = K0;
    return r ? r.t : 0;
  }

  function attempt(shake) {
    var all = pool(shake).filter(function(ch) { return ch.x; });
    var t4 = Infinity;
    all.forEach(function(ch) { if (ch.t4 < t4) t4 = ch.t4; });
    var out = { shake: shake, t4: t4, reachable: t4 <= C.ZONE + 1e-9 };
    if (out.reachable) {
      // Aim inside the zone when there is room, so rounding to whole grams cannot tip the day
      // out; if it still does, aim tighter.
      var zones = [];
      [C.ZONE_SAFE, 0.04, 0.032, 0.024].forEach(function(z) { if (t4 <= z) zones.push(z); });
      zones.push(C.ZONE);
      for (var zi = 0; zi < zones.length; zi++) {
        var z = zones[zi];
        var ch = onTargetPath(shake, z, all.filter(function(q) { return q.t4 <= z + 1e-9; }));
        if (!ch) continue;
        var real = realise(ch, shake);
        if (!real.inZone) real = nudge(real, ch, shake); // tipped out by rounding: repair in whole grams
        if (!out.real || (real.inZone && !out.real.inZone)) out.real = real;
        if (real.inZone) break;
      }
      if (out.real && out.real.inZone) return out;
      // Still tipped out by rounding: take the most central amounts there are and nudge whole grams.
      var mid = null;
      all.forEach(function(q) { if (!mid || q.t4 < mid.t4) mid = q; });
      var asked = runLP(mid, shake, all4({ t: true }), null, null, { t: 1 });
      if (asked) {
        mid.x = asked.x;
        var fixed = nudge(realise(mid, shake), mid, shake);
        if (fixed.inZone || !out.real || fixed.miss < out.real.miss) out.real = fixed;
        if (out.real.inZone) return out;
      }
    }
    var off = offTargetPath(shake, all);
    out.loss = off.loss;
    var offReal = settle(realise(off.ch, shake), off.ch, shake);
    if (!out.real || offReal.miss < out.real.miss) out.real = offReal;
    return out;
  }

  // ----- decide -----
  // No shake if the meals can be on target alone. Else a shake if it puts the day on target. Else
  // (the day cannot be on target) a shake only when protein is below the zone without one and
  // the day ends up closer with it — the amounts are then solved WITH the shake, not around it.
  var canShake = targetCal > SH[0] && targetCarbs > SH[1] && targetProtein > SH[2] && targetFat > SH[3];
  var chosen, modes;
  if (opts.shake === true) { chosen = attempt(true); modes = [true]; }
  else {
    chosen = attempt(false); modes = [false];
    if (opts.shake === 'auto' && canShake && !chosen.real.inZone) {
      var withShake = attempt(true);
      modes.push(true);
      if (chosen.reachable) withShake.reachable = true; // "can these meals be on target" covers both
      if (withShake.real.inZone) chosen = withShake;
      else if (withShake.reachable && !chosen.reachable && withShake.real.miss < chosen.real.miss) chosen = withShake; // on target but for a gram of rounding
      else if (chosen.loss != null && withShake.loss != null && withShake.loss < chosen.loss - 1e-9 &&
               chosen.real.totals[2] < targetProtein * (1 - C.ZONE)) chosen = withShake;
      else if (withShake.reachable) chosen.reachable = true;
    }
  }
  var real = chosen.real;
  result.planShake = !!chosen.shake;
  result.onTarget = real.inZone;
  result.reachable = chosen.reachable;
  // `proven`: when reachable is false, is that a proof? Always, unless the day has more egg
  // combinations than were tried — then only if the relaxed day cannot be on target either.
  result.proven = exhaustive || chosen.reachable ||
    modes.every(function(sh) { return relaxedMiss(sh) > C.ZONE + 1e-9; });
  result.bestMiss = chosen.t4;
  result.totals = real.totals;
  result.mealCal = real.mealCal;

  // ----- write the amounts back -----
  function write(v, newG) {
    var ing = allMealData[v.mi].ingredients[v.ii];
    if (newG !== v.grams0) ing.adjustment = "adjusted from " + v.grams0 + "g to " + newG + "g for macro balance";
    ing.grams = newG;
    for (var mk = 0; mk < 4; mk++) ing[macroKeys[mk]] = round1(v.perGram[mk] * newG);
  }
  for (i = 0; i < K; i++) write(vars[i], real.grams[i]);
  for (i = 0; i < eggs.length; i++) write(eggs[i], real.eggGrams[i]);
  real.sides.forEach(function(x) {
    var ing = allMealData[x.mi].ingredients[x.ii];
    if (x.grams === x.grams0) return;
    if (!ing.isSpice) ing.adjustment = "adjusted from " + x.grams0 + "g to " + x.grams + "g with the size of the meal";
    ing.grams = x.grams;
    for (var sk = 0; sk < 4; sk++) ing[macroKeys[sk]] = x.mac[sk];
  });

  // ----- how far the recipes were pulled out of proportion -----
  var hiS = [], loS = [];
  function see(mi, sc) { hiS[mi] = Math.max(hiS[mi] || 0, sc); loS[mi] = Math.min(loS[mi] || Infinity, sc); }
  for (i = 0; i < K; i++) see(vars[i].mi, real.grams[i] / vars[i].grams0);
  for (i = 0; i < eggs.length; i++) see(eggs[i].mi, real.eggGrams[i] / eggs[i].grams0);
  for (j = 0; j < M; j++) if (hiS[j]) result.stretch += Math.log(hiS[j] / loS[j]) / M;

  // ----- off target: record why (read by the harness and the old app's debug panel) -----
  if (!real.inZone && !opts.suppressDiag) {
    var raw = baseline.slice(), fMin = baseline.slice(), fMax = baseline.slice(), q4;
    vars.forEach(function(v) { for (q4 = 0; q4 < 4; q4++) { raw[q4] += v.A[q4]; fMin[q4] += v.perGramE[q4] * v.gMin; fMax[q4] += v.perGramE[q4] * v.gMax; } });
    eggs.forEach(function(v) { for (q4 = 0; q4 < 4; q4++) { raw[q4] += v.A[q4]; fMin[q4] += v.perGramE[q4] * v.grams[0]; fMax[q4] += v.perGramE[q4] * v.grams[v.grams.length - 1]; } });
    var labels = ["cal", "carbs", "pro", "fat"];
    var named = function(arr, fn) { var o = {}; labels.forEach(function(l, qi) { o[l] = fn(arr[qi], qi); }); return o; };
    var rnd = function(val) { return Math.round(val); };
    var pctOf = function(val, qi) { return T[qi] > 0 ? Math.round(val / T[qi] * 100) : 0; };
    var entry = {
      recipes: allMealData.map(function(md) { return md.recipe.name; }),
      targets: { cal: targetCal, carbs: targetCarbs, pro: targetProtein, fat: targetFat },
      rawMacros: named(raw, rnd), rawPcts: named(raw, pctOf),
      finalMacros: named(real.totals, rnd), finalPcts: named(real.totals, pctOf),
      reachable: !!chosen.reachable,                        // false = no amounts put these meals on target…
      proven: !!result.proven,                              // …and that is a proof, not a search that came up empty
      closestWorstMiss: Math.round(chosen.t4 * 1000) / 10,  // the smallest possible worst miss, in %
      shake: !!chosen.shake,
      scales: vars.map(function(v, qi) {
        var sc = real.grams[qi] / v.grams0;
        return { name: allMealData[v.mi].ingredients[v.ii].name, scale: Math.round(sc * 100) / 100, from: v.grams0, to: real.grams[qi],
                 bound: real.grams[qi] <= v.gMin ? "min" : real.grams[qi] >= v.gMax ? "max" : null };
      }),
      feasibilityRanges: named(fMin, function(val, qi) { return { min: Math.round(val), max: Math.round(fMax[qi]) }; })
    };
    state.solverDiagnostics.push(entry);
    console.warn("[Solver] off target: " + entry.recipes.join(" + ") + " | closest possible worst miss " + entry.closestWorstMiss +
      "% | final " + labels.map(function(l) { return entry.finalPcts[l]; }).join("/") + "%" + (entry.shake ? " with shake" : ""));
  }
  return result;
}

// Shakeless solve; the amounts are written into allMealData (the signature every caller knows).
function adjustDayMeals(allMealData, targetCal, targetCarbs, targetProtein, targetFat, suppressDiag) {
  solveDay(allMealData, targetCal, targetCarbs, targetProtein, targetFat, { shake: false, suppressDiag: suppressDiag });
  return allMealData;
}

// Manual edits (swap / add / remove) solve a FIXED set of meals and let the solver decide the
// shake: none if the meals can be on target alone, one if that is what puts the day on target.
// Input mealData is never mutated; read the result from the returned clone. `reachable` false
// means it is proven that no amounts put these meals on target.
function solveDayShakeAware(mealData, tCal, tCarbs, tPro, tFat) {
  var copy = mealData.map(function(md) {
    return { recipe: md.recipe, ingredients: md.ingredients.map(function(i) { return Object.assign({}, i); }) };
  });
  var res = solveDay(copy, tCal, tCarbs, tPro, tFat, { shake: 'auto' });
  return { mealData: copy, planShake: res.planShake, onTarget: res.onTarget, reachable: res.reachable, bestMiss: res.bestMiss };
}

// Picks the variant whose macros best fit the remaining budget. Pure — closes over nothing — and
// lives at module scope so the UI can reuse it when swapping a variant recipe into a day. It used
// to be nested inside generatePlan; index.html called it anyway, inside a try/catch that swallowed
// the resulting ReferenceError, which silently scored Shawarma Bowl (the only variant recipe) as
// incompatible in every swap. Keep it exported.
function selectVariant(recipe, remainingCal, remainingCarbs, remainingPro, remainingFat) {
  recipe.selectedVariant = null;
  if (!recipe.variants || recipe.variants.length === 0) return;
  var bestV = null, bestDev = Infinity;
  recipe.variants.forEach(function(v) {
    var vm = v.totalMacros;
    var devCal = remainingCal > 0 ? Math.abs(vm.calories - remainingCal) / remainingCal : 0;
    var devCarbs = remainingCarbs > 0 ? Math.abs(vm.carbs - remainingCarbs) / remainingCarbs : 0;
    var devPro = remainingPro > 0 ? Math.abs(vm.protein - remainingPro) / remainingPro : 0;
    var devFat = remainingFat > 0 ? Math.abs(vm.fat - remainingFat) / remainingFat : 0;
    var worstDev = Math.max(devCal, devCarbs, devPro, devFat);
    var avgDev = (devCal + devCarbs + devPro + devFat) / 4;
    var score = worstDev * 0.6 + avgDev * 0.4;
    if (score < bestDev) { bestDev = score; bestV = v; }
  });
  recipe.selectedVariant = bestV;
}

// ===== FOOD PREFERENCES =====
// food = { groups: ["pork", …] (keys of FOOD_GROUPS), ingredients: [names], recipes: [names],
//          maxMinutes: n | null }. Everything optional; nothing set = every recipe.
function minutesOf(text) {
  var h = /(\d+)\s*h/i.exec(text || ""), m = /(\d+)\s*min/i.exec(text || "");
  return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
}
// Start to finish, as the recipe states it (preparation + cooking).
function recipeMinutes(name) {
  var c = RECIPE_COOKING_DATA[name];
  return c ? minutesOf(c.prepTime) + minutesOf(c.cookTime) : 0;
}
function foodRules(food) {
  var f = food || {}, names = {}, recipes = {};
  (f.ingredients || []).forEach(function(n) { names[n] = true; });
  (f.recipes || []).forEach(function(n) { recipes[n] = true; });
  (f.groups || []).forEach(function(g) {
    var G = FOOD_GROUPS[g];
    if (!G) return;
    G.items.forEach(function(n) { names[n] = true; });
    (G.recipes || []).forEach(function(n) { recipes[n] = true; });
  });
  return { names: names, recipes: recipes, max: f.maxMinutes > 0 ? f.maxMinutes : 0 };
}
// The recipe as this person can have it: null when it is out, a copy holding only the allowed
// versions when some of its variants are out, otherwise the recipe itself.
function recipeFor(recipe, rules) {
  if (rules.recipes[recipe.name]) return null;
  if (rules.max && recipeMinutes(recipe.name) > rules.max) return null;
  var clean = function(ings) { return !ings.some(function(i) { return rules.names[i.name]; }); };
  if (recipe.variants && recipe.variants.length) {
    var ok = recipe.variants.filter(function(v) { return clean(v.ingredients); });
    if (!ok.length) return null;
    return ok.length === recipe.variants.length ? recipe : Object.assign({}, recipe, { variants: ok });
  }
  return clean(recipe.ingredients) ? recipe : null;
}
function allowedRecipes(food) {
  var rules = foodRules(food), out = [];
  RECIPES.forEach(function(r) { var a = recipeFor(r, rules); if (a) out.push(a); });
  return out;
}

// ===== COMBO-FIRST RECIPE SELECTION =====
// Evaluates complete day combinations (2 or 3 recipes) before committing to any meal.
// 50 random combos are sampled, hard-rejected if structurally incompatible, scored by
// macro fit + rotation, then one is selected via weighted random draw (τ=0.3).
// This eliminates failure modes from sequential selection (two ultra-lean recipes,
// two low-calorie recipes, etc.) because the FULL day is evaluated as a unit.
// mealCounts (optional): { dayIndex: n } — explicit meals-per-day chosen by the user in the UI.
// When a slot's day has no entry (or the arg is omitted, as the Node harness does), the legacy
// calorie/parity heuristic below is used instead.
// opts (optional), what the app knows about the person:
//   food      - foodRules input: what to leave out, longest cooking time
//   favorites - { name: true }: come up more often
//   recent    - { name: true }: eaten or planned lately, or just rejected: come up less often
//   reuse     - true: prefer recipes that share ingredients (a shorter shopping list)
//   have      - [recipe names] already in this week, whose ingredients are bought anyway
//   quiet     - true: a trial run, log nothing
var CHOOSE = {
  TRIES: 16, TRIES_REUSE: 40,
  STRETCH: 1, ROTATION: 0.15, RECENT: 0.5,
  NEW_FRESH: 0.1, NEW_PANTRY: 0.05
};
var PERISHABLE = { "Produce": true, "Fruit": true, "Meat & Seafood": true, "Eggs & Dairy": true, "Bakery & Bread": true };
function generatePlan(targetCal, targetCarbs, targetProtein, targetFat, overrides, dayGroups, excludedDays, seed, mealCounts, opts) {
  opts = opts || {};
  var days = new Array(7);
  var pool = opts.food ? allowedRecipes(opts.food) : RECIPES;
  if (!pool.length) return days;
  var favorites = opts.favorites || {}, recent = opts.recent || {};
  // Ingredients already on this week's shopping list (reuse mode).
  var bought = {};
  function buy(ings) { ings.forEach(function(i) { if (!i.isSpice) bought[i.name] = true; }); }
  if (opts.reuse) (opts.have || []).forEach(function(n) { RECIPES.forEach(function(r) { if (r.name === n) buy(r.ingredients); }); });
  var excluded = excludedDays || [];

  // Build generation slots: each group shares one plan, ungrouped days get individual plans
  var assigned = {};
  var slots = [];
  (dayGroups || []).forEach(function(group) {
    var active = group.filter(function(d) { return excluded.indexOf(d) === -1; });
    if (active.length > 0) { slots.push(active); active.forEach(function(d) { assigned[d] = true; }); }
  });
  for (var dd = 0; dd < 7; dd++) { if (!assigned[dd] && excluded.indexOf(dd) === -1) slots.push([dd]); }
  slots.sort(function(a, b) { return a[0] - b[0]; });

  // Track recipes used this week (for same-recipe-different-day exclusion)
  var weekRecipeNames = {};

  // Optional seed: pre-populate week trackers from kept days when regenerating a
  // subset of the week, so regenerated days still avoid duplicating kept recipes.
  if (seed) {
    if (seed.recipeNames) Object.keys(seed.recipeNames).forEach(function(n) { weekRecipeNames[n] = seed.recipeNames[n]; });
  }

  // Rotation: fairness across the recipes in play, from how often each has been planned. The app
  // keeps state.recipeRotation between launches; without that memory the same twenty recipes win.
  // A favorite counts as planned half as often, so it comes round sooner.
  var poolTotal = 0;
  pool.forEach(function(r) { poolTotal += state.recipeRotation.counts[r.name] || 0; });
  function rotationRatio(recipe) {
    if (poolTotal < 1) return 1;
    var count = state.recipeRotation.counts[recipe.name] || 0;
    if (favorites[recipe.name]) count /= 2;
    return count / Math.max(poolTotal / pool.length, 0.1);
  }
  function rotationMultiplier(recipe) {
    var ratio = rotationRatio(recipe);
    var m = ratio <= 1 ? 1.0 + (1.0 - ratio) * 2.0 : Math.max(0.1, 1.0 / ratio);
    if (favorites[recipe.name]) m *= 1.3;
    if (recent[recipe.name]) m *= 0.1;
    return m;
  }

  // Sample one valid combo of mealsPerDay recipes from the pool.
  // Hard exclusions: no duplicate recipe in same combo, no same recipe elsewhere in the week.
  // The old cuisine ≤2/week cap was removed (S14, user's call): it existed to hold the grocery
  // list down, but it also blocked the relabelled cuisines from ever appearing together.
  function sampleCombo(mealsPerDay) {
    var combo = [], names = {};
    // Track cumulative macros for variant selection during sampling
    var cumCal = 0, cumCarbs = 0, cumPro = 0, cumFat = 0;
    for (var m = 0; m < mealsPerDay; m++) {
      var attempts = 0;
      while (attempts < 20) {
        var r = pool[Math.floor(rng() * pool.length)];
        if (names[r.name]) { attempts++; continue; }
        if (weekRecipeNames[r.name]) { attempts++; continue; }
        // Select best variant based on remaining budget
        var mealsLeft = mealsPerDay - m;
        var remCal = Math.max(1, (targetCal - cumCal) / mealsLeft);
        var remCarbs = Math.max(0.1, (targetCarbs - cumCarbs) / mealsLeft);
        var remPro = Math.max(0.1, (targetProtein - cumPro) / mealsLeft);
        var remFat = Math.max(0.1, (targetFat - cumFat) / mealsLeft);
        // A variant recipe goes in as a copy: the pick belongs to this combo, not to the recipe.
        if (r.variants && r.variants.length) r = Object.assign({}, r);
        selectVariant(r, remCal, remCarbs, remPro, remFat);
        // Use variant macros if selected, else base macros
        var macros = (r.selectedVariant ? r.selectedVariant.totalMacros : r.totalMacros);
        combo.push(r);
        names[r.name] = true;
        cumCal += macros.calories; cumCarbs += macros.carbs;
        cumPro += macros.protein; cumFat += macros.fat;
        break;
      }
      if (combo.length <= m) {
        // Every draw was taken: any recipe not in this day yet, one not used this week if there is one.
        var left = pool.filter(function(x) { return !names[x.name]; });
        var unused = left.filter(function(x) { return !weekRecipeNames[x.name]; });
        if (unused.length) left = unused;
        if (left.length) {
          var f = left[Math.floor(rng() * left.length)];
          if (f.variants && f.variants.length) f = Object.assign({}, f);
          selectVariant(f, targetCal / mealsPerDay, targetCarbs / mealsPerDay, targetProtein / mealsPerDay, targetFat / mealsPerDay);
          combo.push(f); names[f.name] = true;
        }
      }
    }
    return combo;
  }

  // ===== PER-COMBO FEASIBILITY ANALYSIS =====
  // Computes achievable macro ranges with 10% buffer (FIX A), runs full multi-target
  // cross-constraint checks for all binding macro pairs (FIX B), and returns the
  // tightest feasibility margin for use in combo scoring (FIX C).
  // Returns: number. Negative = infeasible, positive = tightest margin fraction.
  function comboFeasible(combo, relaxPct) {
    var rp = relaxPct || 0;
    var fixCal = 0, fixPro = 0, fixFat = 0, fixCarbs = 0;
    var adj = [];
    combo.forEach(function(recipe) {
      var ings = recipe.selectedVariant ? recipe.selectedVariant.ingredients : recipe.ingredients;
      var sh = mealShape(ings);
      sh.fixed.forEach(function(it) {
        var F = withSides(it.A, sh.carry);
        fixCal += F[0]; fixCarbs += F[1]; fixPro += F[2]; fixFat += F[3];
      });
      sh.free.concat(sh.eggs).forEach(function(it) {
        var E = withSides(it.A, sh.carry);
        adj.push({ cal: E[0], carbs: E[1], pro: E[2], fat: E[3] });
      });
    });

    // Independent min/max ranges
    var minCal = fixCal, maxCal = fixCal, minPro = fixPro, maxPro = fixPro;
    var minFat = fixFat, maxFat = fixFat, minCarbs = fixCarbs, maxCarbs = fixCarbs;
    for (var i = 0; i < adj.length; i++) {
      var a = adj[i];
      minCal += a.cal * 0.5;  maxCal += a.cal * 3.0;
      minPro += a.pro * 0.5;  maxPro += a.pro * 3.0;
      minFat += a.fat * 0.5;  maxFat += a.fat * 3.0;
      minCarbs += a.carbs * 0.5; maxCarbs += a.carbs * 3.0;
    }

    // FIX A: Tightened range checks — target must be well WITHIN the achievable range,
    // not at the edge. 10% buffer ensures the solver has room to maneuver when
    // multiple constraints interact. Margins widen with relaxPct.
    var rangeHi = 0.95 + rp; // target <= max * 0.95 (5% headroom from top)
    var rangeLo = 1.05 - rp; // target >= min * 1.05 (5% headroom from bottom)

    if (targetCal > maxCal * rangeHi || targetCal < minCal * rangeLo) return -1;
    if (targetProtein > maxPro * rangeHi || targetProtein < minPro * rangeLo) return -1;
    if (targetFat > maxFat * rangeHi || targetFat < minFat * rangeLo) return -1;
    if (targetCarbs > maxCarbs * rangeHi || targetCarbs < minCarbs * rangeLo) return -1;

    // Cross-constraint target zones (validation zone: 95-105%)
    var zLo = 0.95 - rp, zHi = 1.05 + rp;
    var proLo = targetProtein * zLo, proHi = targetProtein * zHi;
    var fatLo = targetFat * zLo, fatHi = targetFat * zHi;
    var calLo = targetCal * zLo, calHi = targetCal * zHi;
    var carbsLo = targetCarbs * zLo, carbsHi = targetCarbs * zHi;

    // Helper: greedy path — scale sorted ingredients to reach a target macro value.
    // macroIdx: 0=cal, 1=pro, 2=fat, 3=carbs (maps to adj.{cal,pro,fat,carbs}).
    // minRest: if true, scale non-contributing ingredients to 0.5x; if false, to 3.0x.
    function greedyPath(sorted, targetMacro, macroIdx, minRest) {
      var mnr = minRest !== false; // default true
      var sc = [];
      var tot = [fixCal, fixPro, fixFat, fixCarbs];
      for (var i2 = 0; i2 < sorted.length; i2++) {
        var s = sorted[i2];
        var macroVal = macroIdx === 0 ? s.cal : macroIdx === 1 ? s.pro : macroIdx === 2 ? s.fat : s.carbs;
        var sv;
        if (tot[macroIdx] >= targetMacro) {
          sv = mnr ? 0.5 : 3.0;
        } else if (macroVal > 0) {
          var need = targetMacro - tot[macroIdx];
          sv = (macroVal * 3.0 <= need) ? 3.0 : Math.max(0.5, Math.min(3.0, need / macroVal));
        } else {
          sv = mnr ? 0.5 : 3.0;
        }
        tot[0] += s.cal * sv; tot[1] += s.pro * sv; tot[2] += s.fat * sv; tot[3] += s.carbs * sv;
        sc.push(sv);
      }
      return { reached: tot[macroIdx] >= targetMacro * 0.999, cal: tot[0], pro: tot[1], fat: tot[2], carbs: tot[3], scales: sc };
    }

    // ===== CHECK A: PATH TO PROTEIN — cheapest protein, check fat/cal =====
    var byProCal = adj.slice().sort(function(a, b) {
      return (b.pro / Math.max(b.cal, 1)) - (a.pro / Math.max(a.cal, 1));
    });
    var cA = greedyPath(byProCal, proLo, 1);
    if (!cA.reached) return -1;
    if (cA.fat > fatHi) return -1;
    if (cA.cal > calHi * 1.10) return -1;
    // Max fat achievable when protein is fixed at these scales
    var cAFatMax = fixFat;
    for (var l = 0; l < byProCal.length; l++) {
      cAFatMax += byProCal[l].fat * (cA.scales[l] > 0.51 ? cA.scales[l] : 3.0);
    }
    if (cAFatMax < fatLo) return -1;

    // ===== CHECK B: PATH TO FAT FLOOR — fattiest first, check pro/cal =====
    var byFatCal = adj.slice().sort(function(a, b) {
      return (b.fat / Math.max(b.cal, 1)) - (a.fat / Math.max(a.cal, 1));
    });
    var cB = greedyPath(byFatCal, fatLo, 2);
    if (!cB.reached) return -1;
    if (cB.pro > proHi) return -1;
    if (cB.cal > calHi * 1.10) return -1;
    var cBProMax = fixPro;
    for (var lb = 0; lb < byFatCal.length; lb++) {
      cBProMax += byFatCal[lb].pro * (cB.scales[lb] > 0.51 ? cB.scales[lb] : 3.0);
    }
    if (cBProMax < proLo) return -1;

    // ===== CHECK C: PATH TO CALORIE TARGET — min fat check =====
    var byCalFatEff = adj.slice().sort(function(a, b) {
      var ra = a.fat > 0 ? a.cal / a.fat : 9999;
      var rb = b.fat > 0 ? b.cal / b.fat : 9999;
      return rb - ra;
    });
    var cC = greedyPath(byCalFatEff, calLo, 0);
    if (cC.reached && cC.fat > fatHi) return -1;

    // ===== CHECK D: PATH TO CARB TARGET — check calories =====
    var byCarbCal = adj.slice().sort(function(a, b) {
      return (b.carbs / Math.max(b.cal, 1)) - (a.carbs / Math.max(a.cal, 1));
    });
    var cD = greedyPath(byCarbCal, carbsLo, 3);
    if (cD.reached && cD.cal > calHi * 1.10) return -1;

    // ===== CHECK E: PROTEIN:FAT RATIO RANGE =====
    // Compute the achievable protein:fat ratio range for this combo.
    // minRatio: maximize fat, minimize protein → all fatty at 3x, all lean at 0.5x
    // maxRatio: maximize protein, minimize fat → all lean at 3x, all fatty at 0.5x
    // Target ratio must fall within [minRatio, maxRatio].
    if (targetFat > 0) {
      var targetRatio = targetProtein / targetFat;
      // For max ratio: each ingredient at scale that maximizes pro/fat contribution
      // Scale up high pro:fat ingredients (lean), scale down low pro:fat (fatty)
      var maxRPro = fixPro, maxRFat = fixFat, minRPro = fixPro, minRFat = fixFat;
      for (var re = 0; re < adj.length; re++) {
        var ra = adj[re];
        var ingRatio = ra.fat > 0 ? ra.pro / ra.fat : 9999;
        // For max ratio: scale up if ingredient is leaner than target, down if fattier
        maxRPro += ra.pro * (ingRatio >= targetRatio ? 3.0 : 0.5);
        maxRFat += ra.fat * (ingRatio >= targetRatio ? 3.0 : 0.5);
        // For min ratio: opposite
        minRPro += ra.pro * (ingRatio < targetRatio ? 3.0 : 0.5);
        minRFat += ra.fat * (ingRatio < targetRatio ? 3.0 : 0.5);
      }
      var maxRatio = maxRFat > 0 ? maxRPro / maxRFat : 9999;
      var minRatio = minRFat > 0 ? minRPro / minRFat : 0;
      if (targetRatio > maxRatio * (1.0 + rp * 2) || targetRatio < minRatio * (1.0 - rp * 2)) return -1;
    }

    // ===== CHECK G: PROTEIN CEILING FROM BELOW =====
    // If min achievable protein (all protein sources at 0.5x, others at 3.0x for cal) > proHi
    // Sort by pro/cal ascending (least protein per calorie first). Reach calLo.
    var byLeastPro = adj.slice().sort(function(a, b) {
      return (a.pro / Math.max(a.cal, 1)) - (b.pro / Math.max(b.cal, 1));
    });
    var cG = greedyPath(byLeastPro, calLo, 0);
    if (cG.reached && cG.pro > proHi) return -1;

    // Compute tightest margin for FIX C scoring bonus
    var margins = [];
    if (targetCal > 0) { margins.push((maxCal - targetCal) / targetCal); margins.push((targetCal - minCal) / targetCal); }
    if (targetProtein > 0) { margins.push((maxPro - targetProtein) / targetProtein); margins.push((targetProtein - minPro) / targetProtein); }
    if (targetFat > 0) { margins.push((maxFat - targetFat) / targetFat); margins.push((targetFat - minFat) / targetFat); }
    if (targetCarbs > 0) { margins.push((maxCarbs - targetCarbs) / targetCarbs); margins.push((targetCarbs - minCarbs) / targetCarbs); }
    return margins.length > 0 ? Math.min.apply(null, margins) : 0;
  }

  // What makes one on-target, even day better than another:
  //  - the recipes stay close to how they are written (stretch: ln of largest ÷ smallest scale);
  //  - recipes that have come up less often than the others, and not lately;
  //  - in reuse mode, few ingredients that are not on the list yet (fresh food counts most).
  function choiceCost(res) {
    var cost = res.stretch * CHOOSE.STRETCH, n = res.dayPicks.length;
    res.dayPicks.forEach(function(r) {
      cost += Math.min(3, rotationRatio(r)) * CHOOSE.ROTATION / n;
      if (recent[r.name]) cost += CHOOSE.RECENT / n;
    });
    if (opts.reuse) {
      var fresh = {};
      res.allMealData.forEach(function(md) {
        md.ingredients.forEach(function(i) {
          if (i.isSpice || bought[i.name] || fresh[i.name]) return;
          fresh[i.name] = true;
          cost += PERISHABLE[INGREDIENT_CATEGORIES[i.name]] ? CHOOSE.NEW_FRESH : CHOOSE.NEW_PANTRY;
        });
      });
    }
    return cost;
  }

  // Score a combo against daily targets. Returns { weight, macros, rejected }.
  // comboFeasible now returns a margin number (negative = infeasible, positive = margin).
  function scoreCombo(combo, relaxPct) {
    var rp = relaxPct || 0;
    var cal = 0, carbs = 0, pro = 0, fat = 0;
    combo.forEach(function(r) {
      var m = (r.selectedVariant ? r.selectedVariant.totalMacros : r.totalMacros);
      cal += m.calories; carbs += m.carbs; pro += m.protein; fat += m.fat;
    });
    var macros = { calories: cal, carbs: carbs, protein: pro, fat: fat };

    // Dynamic feasibility: negative = infeasible, positive = tightest margin
    var feasMargin = comboFeasible(combo, rp);
    var rejected = feasMargin < 0;

    // Macro deviation scoring (against DAILY targets, not per-meal)
    var devCal = targetCal > 0 ? Math.abs(cal - targetCal) / targetCal : 0;
    var devCarbs = targetCarbs > 0 ? Math.abs(carbs - targetCarbs) / targetCarbs : 0;
    var devPro = targetProtein > 0 ? Math.abs(pro - targetProtein) / targetProtein : 0;
    var devFat = targetFat > 0 ? Math.abs(fat - targetFat) / targetFat : 0;
    var worstDev = Math.max(devCal, devCarbs, devPro, devFat);
    var avgDev = (devCal + devCarbs + devPro + devFat) / 4;
    var macroDevScore = worstDev * 0.6 + avgDev * 0.4;
    var macroFitWeight = Math.max(0.1, Math.min(2.0, 2.0 - macroDevScore * 1.9));

    // FIX C: Solver-friendliness bonus — prefer combos with wide feasibility margins.
    // Wider margins mean the solver has more room to satisfy all 4 constraints simultaneously.
    if (!rejected && feasMargin > 0) {
      var marginBonus = 1.0 + Math.min(feasMargin, 0.5) * 0.3; // up to 15% bonus
      macroFitWeight *= marginBonus;
    }

    // Rotation: average of individual recipe rotation multipliers
    var rotSum = 0;
    combo.forEach(function(r) { rotSum += rotationMultiplier(r); });
    var rotationAvg = rotSum / combo.length;

    return { weight: macroFitWeight * rotationAvg, macros: macros, rejected: rejected, totalDev: devCal + devCarbs + devPro + devFat };
  }

  for (var si = 0; si < slots.length; si++) {
    var slot = slots[si];
    var d = slot[0];
    // Step 1: meals per day — user's explicit choice wins; otherwise the legacy heuristic.
    // A slot is a whole group, so mealCounts[d] (d = the group's first day) sets the group.
    var userCount = mealCounts && mealCounts[d];
    var mealsPerDay = (userCount && userCount >= 1)
      ? Math.min(6, Math.floor(userCount))
      : (targetCal > 2200 ? 3 : (targetCal < 1500 ? 2 : (d % 2 === 0 ? 3 : 2)));
    mealsPerDay = Math.min(mealsPerDay, pool.length); // fewer recipes left than meals asked for

    // Step 2: Generate 100 candidate combos (increased from 50 for better hard-rejection survival)
    var COMBO_COUNT = 100;
    var combos = [];
    for (var ci = 0; ci < COMBO_COUNT; ci++) {
      combos.push(sampleCombo(mealsPerDay));
    }

    // Step 3: Score and hard-reject
    var scored = [];
    var bestFallback = null;
    for (var sci = 0; sci < combos.length; sci++) {
      var result = scoreCombo(combos[sci], 0);
      result.combo = combos[sci];
      if (!bestFallback || result.totalDev < bestFallback.totalDev) bestFallback = result;
      if (!result.rejected) scored.push(result);
    }

    // If all 100 rejected, relax thresholds by 10% and resample another 100
    // Fallback verified to scale correctly with COMBO_COUNT (was hardcoded for 50)
    if (scored.length === 0) {
      var firstRoundLen = combos.length;
      for (var ci2 = 0; ci2 < COMBO_COUNT; ci2++) {
        combos.push(sampleCombo(mealsPerDay));
      }
      for (var sci2 = firstRoundLen; sci2 < combos.length; sci2++) {
        var result2 = scoreCombo(combos[sci2], 0.10);
        result2.combo = combos[sci2];
        if (!bestFallback || result2.totalDev < bestFallback.totalDev) bestFallback = result2;
        if (!result2.rejected) scored.push(result2);
      }
    }

    // FIX 2: Fallback quality floor. If best fallback is below 65% calories or
    // 55% protein, don't use it — force 3-meal retry instead. One retry only.
    // Skipped when the user set the count explicitly: silently returning 3 meals to someone
    // who asked for 2 reads as a bug. Those days surface via the off-target macro warning.
    if (scored.length === 0 && bestFallback) {
      var fbCal = bestFallback.macros.calories;
      var fbPro = bestFallback.macros.protein;
      var belowFloor = (targetCal > 0 && fbCal < targetCal * 0.65) || (targetProtein > 0 && fbPro < targetProtein * 0.55);
      if (belowFloor && mealsPerDay < 3 && !userCount) {
        // Re-run as 3-meal day
        mealsPerDay = 3;
        combos = [];
        for (var ci3 = 0; ci3 < COMBO_COUNT; ci3++) { combos.push(sampleCombo(3)); }
        scored = [];
        bestFallback = null;
        for (var sci3 = 0; sci3 < combos.length; sci3++) {
          var result3 = scoreCombo(combos[sci3], 0);
          result3.combo = combos[sci3];
          if (!bestFallback || result3.totalDev < bestFallback.totalDev) bestFallback = result3;
          if (!result3.rejected) scored.push(result3);
        }
        if (scored.length === 0) {
          for (var ci4 = 0; ci4 < COMBO_COUNT; ci4++) { combos.push(sampleCombo(3)); }
          for (var sci4 = combos.length - COMBO_COUNT; sci4 < combos.length; sci4++) {
            var result4 = scoreCombo(combos[sci4], 0.10);
            result4.combo = combos[sci4];
            if (!bestFallback || result4.totalDev < bestFallback.totalDev) bestFallback = result4;
            if (!result4.rejected) scored.push(result4);
          }
        }
      }
      // Accept best fallback (original or 3-meal retry)
      if (scored.length === 0 && bestFallback) {
        bestFallback.rejected = false;
        scored.push(bestFallback);
      }
    }

    // Step 4: Sort scored combos by weight descending for solver-as-filter.
    scored.sort(function(a, b) { return b.weight - a.weight; });

    // Step 5: SOLVER-AS-FILTER — try top combos, accept first that solves to [95%, 105%].
    // Instead of picking one combo and accepting whatever the solver produces, we try
    // multiple combos and use the solver itself as the definitive filter.
    var MAX_SOLVE_ATTEMPTS = Math.min(opts.reuse ? CHOOSE.TRIES_REUSE : CHOOSE.TRIES, scored.length);
    var bestSolveResult = null; // {allMealData, dayTotals, dayMeals, dayPicks, maxDev}

    // shakeOpt: false = the meals alone, true = one protein shake is part of the day, 'auto' =
    // the solver decides (see solveDay). The shake's macros are counted into the day totals here,
    // so the shake block further down only attaches the object.
    function trySolveCombo(picks, suppress, shakeOpt) {
      var S = PROTEIN_SHAKE;
      var mealData = picks.map(function(recipe) {
        var srcIngs = (recipe.selectedVariant ? recipe.selectedVariant.ingredients : recipe.ingredients);
        var ings = srcIngs.map(function(ing) { return Object.assign({}, ing, { adjustment: null }); });
        applyIngredientOverrides(ings, overrides);
        return { recipe: recipe, ingredients: ings };
      });
      var solved = solveDay(mealData, targetCal, targetCarbs, targetProtein, targetFat, { shake: shakeOpt, suppressDiag: suppress });
      var dt = { calories:0, carbs:0, protein:0, fat:0 };
      var dm = [];
      mealData.forEach(function(md) {
        var mt = md.ingredients.filter(function(i){return !i.isSpice;}).reduce(function(a, i) { return { calories: a.calories+i.calories, carbs: a.carbs+i.carbs, protein: a.protein+i.protein, fat: a.fat+i.fat }; }, { calories:0, carbs:0, protein:0, fat:0 });
        dt.calories += mt.calories; dt.carbs += mt.carbs; dt.protein += mt.protein; dt.fat += mt.fat;
        dm.push({ originalName: md.recipe.name, name: md.recipe.name, cuisine: md.recipe.cuisine, isBreakfast: md.recipe.tags.indexOf("breakfast") !== -1, ingredients: md.ingredients, totalMacros: mt, variantLabel: (md.recipe.selectedVariant ? md.recipe.selectedVariant.label : null) });
      });
      if (solved.planShake) {
        dt.calories += S.calories; dt.carbs += S.carbs; dt.protein += S.protein; dt.fat += S.fat;
      }
      // Worst miss of the four, for ranking the days that are not on target (on target itself is
      // the solver's verdict, the same test the app applies to the stored day).
      var maxDev = 0;
      var targets4 = [targetCal, targetCarbs, targetProtein, targetFat];
      var vals4 = [dt.calories, dt.carbs, dt.protein, dt.fat];
      for (var tk = 0; tk < 4; tk++) {
        if (targets4[tk] > 0) {
          var dv = Math.abs(vals4[tk] - targets4[tk]) / targets4[tk];
          if (dv > maxDev) maxDev = dv;
        }
      }
      // Meal-balance spread: max/min calories across the day's meals (1 = perfectly even).
      var mxC = -Infinity, mnC = Infinity;
      dm.forEach(function(mm) {
        if (mm.totalMacros.calories > mxC) mxC = mm.totalMacros.calories;
        if (mm.totalMacros.calories < mnC) mnC = mm.totalMacros.calories;
      });
      var calSpread = (dm.length >= 2 && mnC > 0) ? mxC / mnC : 1;
      return { allMealData: mealData, dayTotals: dt, dayMeals: dm, dayPicks: picks, maxDev: maxDev, inZone: !!solved.onTarget, calSpread: calSpread, planShake: !!solved.planShake, stretch: solved.stretch || 0 };
    }

    // Which combo wins. Every top combo is solved; those that are on target with meals within
    // BALANCED_SPREAD of each other compete, and the best cook's choice among them is taken
    // (lowest choiceCost). If none is that even, the most even on-target one; if none is on
    // target, the lowest worst miss.
    var BALANCED_SPREAD = 1.10;
    var bestInZoneResult = null; // among shakeless in-zone solves: lowest meal-calorie spread
    var bestChoice = null;       // among the even ones: lowest choiceCost
    var bestShakeResult = null;  // among in-zone-only-with-a-planned-shake solves: lowest spread
    // Shake planning needs every target to be larger than the shake itself.
    var SH = PROTEIN_SHAKE;
    var canPlanShake = targetCal > SH.calories && targetCarbs > SH.carbs &&
                       targetProtein > SH.protein && targetFat > SH.fat;
    for (var attempt = 0; attempt < MAX_SOLVE_ATTEMPTS; attempt++) {
      var solveResult = trySolveCombo(scored[attempt].combo, true, false); // suppress diagnostics
      if (!bestSolveResult || solveResult.maxDev < bestSolveResult.maxDev) {
        bestSolveResult = solveResult;
      }
      if (solveResult.inZone && (!bestInZoneResult || solveResult.calSpread < bestInZoneResult.calSpread)) {
        bestInZoneResult = solveResult;
      }
      if (solveResult.inZone && solveResult.calSpread <= BALANCED_SPREAD) {
        solveResult.cost = choiceCost(solveResult);
        if (!bestChoice || solveResult.cost < bestChoice.cost) bestChoice = solveResult;
      }
      // Shake-aware rescue: solve this combo with one shake in the day, but only while NO
      // shakeless on-target solve exists — a shakeless day always outranks a planned shake, so
      // shakes stay rare. Never an early break: a later combo still deserves its chance to
      // solve shakeless.
      if (!solveResult.inZone && !bestInZoneResult && canPlanShake) {
        var shakeResult = trySolveCombo(scored[attempt].combo, true, true);
        if (shakeResult.inZone && (!bestShakeResult || shakeResult.calSpread < bestShakeResult.calSpread)) {
          bestShakeResult = shakeResult;
        }
      }
    }
    if (bestChoice) bestSolveResult = bestChoice;
    else if (bestInZoneResult) bestSolveResult = bestInZoneResult;
    else if (bestShakeResult) bestSolveResult = bestShakeResult; // on target WITH its shake beats an off-target day

    // Nothing reached the zone: solve the least-bad combo once more, unsuppressed so the reason
    // is logged, and let the solver decide the shake together with the amounts.
    if (!bestSolveResult.inZone) {
      bestSolveResult = trySolveCombo(bestSolveResult.dayPicks, !!opts.quiet, canPlanShake ? 'auto' : false);
    }

    var dayPicks = bestSolveResult.dayPicks;
    var allMealData = bestSolveResult.allMealData;
    var dayTotals = bestSolveResult.dayTotals;
    var dayMeals = bestSolveResult.dayMeals;

    if (opts.reuse) allMealData.forEach(function(md) { buy(md.ingredients); });

    // Update weekly trackers for the selected combo
    dayPicks.forEach(function(r) {
      weekRecipeNames[r.name] = true;
    });
    allMealData.forEach(function(md) {
      state.recipeRotation.counts[md.recipe.name] = (state.recipeRotation.counts[md.recipe.name] || 0) + 1;
      state.recipeRotation.totalSlots++;
    });

    // Display-only sort: breakfast-appropriate recipes appear first in the day's meal list.
    // A recipe is breakfast-appropriate if tagged "breakfast". This does NOT affect macro
    // calculations, grocery list aggregation, or any other logic — purely cosmetic ordering.
    dayMeals.sort(function(a, b) { return (b.isBreakfast ? 1 : 0) - (a.isBreakfast ? 1 : 0); });

    // Protein shake — max one per day, never a meal card. The solver decided it together with
    // the amounts, and dayTotals already include it: just attach the object.
    var proteinShake = bestSolveResult.planShake ? Object.assign({}, PROTEIN_SHAKE) : null;

    var totalsObj = { calories: round1(dayTotals.calories), carbs: round1(dayTotals.carbs), protein: round1(dayTotals.protein), fat: round1(dayTotals.fat) };

    slot.forEach(function(dayIdx) {
      var clonedMeals = dayMeals.map(function(meal) {
        return Object.assign({}, meal, {
          ingredients: meal.ingredients.map(function(ing) { return Object.assign({}, ing); }),
          totalMacros: Object.assign({}, meal.totalMacros)
        });
      });
      days[dayIdx] = { day: dayIdx, meals: clonedMeals, totals: Object.assign({}, totalsObj), proteinShake: proteinShake };
    });
  }
  return days;
}

// ===== UMD EXPORTS =====
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isUnitBased,
    getUnitCount,
    round1,
    _enrichFromRegistry,
    applyIngredientOverrides,
    adjustDayMeals,
    solveDay,
    lpMin,
    DAY_SOLVE,
    CHOOSE,
    mealShape,
    recipeMinutes,
    foodRules,
    recipeFor,
    allowedRecipes,
    generatePlan,
    selectVariant,
    solveDayShakeAware,
    PROTEIN_SHAKE,
    initializeData,
    setRandomSeed,
    state,
    get DEFAULT_MACROS_PER100() { return DEFAULT_MACROS_PER100; },
  };
}
