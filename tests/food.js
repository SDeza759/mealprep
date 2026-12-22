// Food groups and preferences: node tests/food.js
// 1. every registry row and seasoning is sorted (FOOD_GROUPS or FOOD_GROUPS_NONE), names are real;
// 2. steps never call for an avoided food the recipe was not filed under;
// 3. plans made with preferences on contain nothing that was left out.
'use strict';
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const D = require(path.join(ROOT, 'data.js'));
const A = require(path.join(ROOT, 'algorithm.js'));
A.initializeData();
let fails = 0;
const check = (ok, label, detail) => { if (!ok) fails++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${ok || !detail ? '' : ': ' + detail}`); };

const spices = new Set();
Object.values(D.RECIPE_SPICE_OVERRIDES).forEach((l) => l.forEach((s) => spices.add(s.name)));
const all = new Set([...Object.keys(D.INGREDIENT_REGISTRY), ...spices]);
const grouped = new Set(Object.values(D.FOOD_GROUPS).flatMap((g) => g.items));
const none = new Set(D.FOOD_GROUPS_NONE);
const recipeNames = new Set(D.RECIPES.map((r) => r.name));
const list = (a) => a.join(', ');
const unsorted = [...all].filter((n) => !grouped.has(n) && !none.has(n));
check(!unsorted.length, 'every ingredient and seasoning is sorted', list(unsorted));
const both = [...grouped].filter((n) => none.has(n));
check(!both.length, 'nothing is both in a group and in "none"', list(both));
const ghost = [...grouped, ...none].filter((n) => !all.has(n));
check(!ghost.length, 'every sorted name exists', list(ghost));
const ghostR = [...Object.values(D.FOOD_GROUPS).flatMap((g) => g.recipes || []), ...Object.keys(D.COOK_FRESH)].filter((n) => !recipeNames.has(n));
check(!ghostR.length, 'every named recipe exists', list(ghostR));

// Words in the steps that mean a food, per group (only words with one meaning).
const WORDS = {
  pork: /\b(pork|bacon|ham|pancetta|lard|prosciutto|chorizo)\b/i, beef: /\bbeef\b/i, lamb: /\blamb\b/i,
  poultry: /\b(chicken|turkey|duck)\b/i, fish: /\b(dashi|bonito|anchov\w+|fish sauce|tuna|salmon|cod)\b/i,
  shellfish: /\b(shrimps?|prawns?|clams?|oyster sauce|crab)\b/i,
  dairy: /\b(butter|ghee|cheese|yogurt|milk|cream)\b/i, eggs: /\b(eggs?|mayonnaise)\b/i,
  gluten: /\b(flour|breadcrumbs|panko|pasta|spaghetti|soy sauce|pita)\b/i, soy: /\b(soy sauce|tofu|miso|edamame)\b/i,
  sesame: /\b(sesame|tahini)\b/i, alcohol: /\b(wine|sherry|sake|mirin|beer)\b/i,
};
// Read and judged harmless: the word is there, the food is not in the dish.
const HARMLESS = {
  dairy: ['coconut milk', 'butter lettuce', 'butterfl', 'no cheese', 'creamy', 'no cream', 'coconut cream', 'without cream', 'thick cream from the top', 'fried in this cream', 'fry it in the cream'],
  alcohol: ['wine vinegar', 'rice wine vinegar'], gluten: ['gram flour', 'cassava flour', 'into a flour', 'into flour', 'oat flour'], eggs: ['eggplant'],
  beef: ['than in beef pho', 'made with beef it is a cottage pie'], poultry: ['in turkey it would be', "turkey's favourite"],
};
const leaks = [];
D.RECIPES.forEach((r) => {
  let text = ((D.RECIPE_COOKING_DATA[r.name] || {}).steps || []).join(' ').toLowerCase();
  Object.entries(WORDS).forEach(([g, re]) => {
    const rules = A.foodRules({ groups: [g] });
    if (!A.recipeFor(r, rules)) return; // already left out
    let t = text;
    (HARMLESS[g] || []).forEach((h) => { t = t.split(h).join(' '); });
    const m = re.exec(t);
    if (m) leaks.push(`${r.name} [${g}] "…${t.slice(Math.max(0, m.index - 40), m.index + 40)}…"`);
  });
});
check(!leaks.length, 'no recipe slips past a group through its steps', '\n       ' + leaks.join('\n       '));

// Plans with preferences on. Rotation is kept across weeks, as in the app.
A.setRandomSeed(5);
const T = [2000, 175, 200, 55.6];
const cases = [
  ['no pork, no shellfish', { groups: ['pork', 'shellfish'] }], ['no dairy', { groups: ['dairy'] }], ['no fish, no shellfish', { groups: ['fish', 'shellfish'] }],
  ['no gluten', { groups: ['gluten'] }], ['no eggs', { groups: ['eggs'] }], ['no cilantro, no eggplant', { ingredients: ['Cilantro', 'Eggplant'] }],
  ['30 minutes at most', { maxMinutes: 30 }], ['45 minutes at most', { maxMinutes: 45 }],
];
cases.forEach(([label, food]) => {
  A.state.recipeRotation = { counts: {}, totalSlots: 0 };
  const rules = A.foodRules(food);
  const ok = new Set(A.allowedRecipes(food).map((r) => r.name));
  let bad = 0, days = 0, on = 0;
  const seen = new Set();
  for (let w = 0; w < 8; w++) {
    A.generatePlan(...T, {}, [], [], null, null, { food, quiet: true }).forEach((d) => {
      if (!d) return;
      days++;
      if (A.PROTEIN_SHAKE && [d.totals.calories / T[0], d.totals.carbs / T[1], d.totals.protein / T[2], d.totals.fat / T[3]].every((x) => x >= 0.95 && x <= 1.05)) on++;
      d.meals.forEach((m) => { seen.add(m.originalName); if (!ok.has(m.originalName) || m.ingredients.some((i) => rules.names[i.name])) bad++; });
    });
  }
  check(!bad, `${label}: ${ok.size} recipes, ${seen.size} used, ${on}/${days} days on target, nothing left out appears`, bad + ' meals');
});
console.log(fails ? `\n${fails} failed` : '\nAll passed');
process.exit(fails ? 1 : 0);
