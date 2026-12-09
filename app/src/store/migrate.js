// One-way import of the old Actual Size Optimizer localStorage keys into the document store.
// Runs once per origin (guarded by the `meta` document) and never deletes the old keys, so the
// legacy index.html keeps working on the same origin.
export const LEGACY_KEYS = {
  mealprep_daygroups: 'daygroups',
  mealprep_plans: 'savedPlans',
  mealprep_overrides: 'overrides',
  mealprep_stats: 'stats',
  mealprep_favorites: 'favorites',
};

export function readLegacyLocalStorage() {
  const out = {};
  for (const [lsKey, docKey] of Object.entries(LEGACY_KEYS)) {
    let raw = null;
    try { raw = localStorage.getItem(lsKey); } catch { raw = null; }
    if (!raw) continue;
    try { out[docKey] = JSON.parse(raw); } catch { /* corrupt entry: skip */ }
  }
  return out;
}

// Normalise the legacy `mealprep_daygroups` shape ({groups, excluded, mealCounts}).
export function normalizeDaygroups(v) {
  if (!v || typeof v !== 'object') return null;
  return {
    groups: Array.isArray(v.groups) ? v.groups : [],
    excluded: Array.isArray(v.excluded) ? v.excluded : [],
    mealCounts: v.mealCounts && typeof v.mealCounts === 'object' ? v.mealCounts : {},
    cookDays: v.cookDays && typeof v.cookDays === 'object' ? v.cookDays : {},
    every: Number.isInteger(v.every) || v.every === 'custom' ? v.every : null,
  };
}

export function migrateLegacy(has, set) {
  const found = readLegacyLocalStorage();
  const migrated = [];
  for (const [docKey, value] of Object.entries(found)) {
    if (has(docKey)) continue;
    set(docKey, docKey === 'daygroups' ? normalizeDaygroups(value) : value);
    migrated.push(docKey);
  }
  return migrated;
}

// Ingredient renames in the registry (data.js). Plans generated before a rename carry the old name
// inside every meal, and grocery check-offs / overrides are keyed by it, so normalizeDocs rewrites
// them — otherwise the grocery list keeps showing the old name until those days are regenerated.
export const INGREDIENT_RENAMES = {
  'Ground Beef (lean)': 'Ground Beef (90% lean)',
};

const renamed = (name) => INGREDIENT_RENAMES[name] || name;
const hasOld = (name) => Object.prototype.hasOwnProperty.call(INGREDIENT_RENAMES, name);

function renameDays(days) {
  let changed = false;
  const out = (days || []).map((day) => {
    if (!day || !Array.isArray(day.meals)) return day;
    let dayChanged = false;
    const meals = day.meals.map((meal) => {
      if (!meal || !Array.isArray(meal.ingredients) || !meal.ingredients.some((i) => i && hasOld(i.name))) return meal;
      dayChanged = true;
      return { ...meal, ingredients: meal.ingredients.map((i) => (i && hasOld(i.name) ? { ...i, name: renamed(i.name) } : i)) };
    });
    if (!dayChanged) return day;
    changed = true;
    return { ...day, meals };
  });
  return changed ? out : null;
}

function renameKeys(map) {
  if (!map || typeof map !== 'object' || !Object.keys(map).some(hasOld)) return null;
  const out = {};
  Object.entries(map).forEach(([k, v]) => { out[renamed(k)] = v; });
  return out;
}

// Returns only the documents that changed: { plans?, savedPlans?, overrides?, stats? }.
export function renameIngredientDocs({ plans, savedPlans, overrides, stats }) {
  const out = {};
  if (plans && plans.weeks) {
    let changed = false;
    const weeks = {};
    Object.entries(plans.weeks).forEach(([ws, w]) => {
      const days = w && renameDays(w.days);
      if (days) { changed = true; weeks[ws] = { ...w, days }; } else weeks[ws] = w;
    });
    const checked = renameKeys(plans.groceryChecked);
    if (changed || checked) out.plans = { ...plans, weeks, ...(checked ? { groceryChecked: checked } : {}) };
  }
  if (Array.isArray(savedPlans)) {
    let changed = false;
    const list = savedPlans.map((sp) => { const days = sp && renameDays(sp.plan); if (!days) return sp; changed = true; return { ...sp, plan: days }; });
    if (changed) out.savedPlans = list;
  }
  const ov = renameKeys(overrides);
  if (ov) out.overrides = ov;
  if (stats && Array.isArray(stats.plans)) {
    let changed = false;
    const list = stats.plans.map((p) => { const g = p && renameKeys(p.ingredientGrams); if (!g) return p; changed = true; return { ...p, ingredientGrams: g }; });
    if (changed) out.stats = { ...stats, plans: list };
  }
  return out;
}
