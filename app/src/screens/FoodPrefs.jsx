import { useEffect, useMemo, useState } from 'react';
import { RECIPES, FOOD_GROUPS, allowedRecipes } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { Group, Row, Section, Button, Chip, Seg, Search, Toggle, Icon } from '../ui/index.jsx';
import { useSettings, useTargets, useOverrides, useDayGroups, usePrefs } from '../fuel/hooks.js';
import { UnwantedNote } from '../fuel/PlanNotes.jsx';
import { plural } from '../fuel/common.js';

const TIMES = [{ value: 0, label: 'Any' }, { value: 30, label: '30 min' }, { value: 45, label: '45 min' }, { value: 60, label: '1 hour' }];
const ALL_INGREDIENTS = [...new Set(RECIPES.flatMap((r) => [r, ...(r.variants || [])]).flatMap((x) => x.ingredients.map((i) => i.name)))].sort((a, b) => a.localeCompare(b));

// A trial week with these targets and preferences, a moment after the last change: null while it runs.
export function useTrial(T, prefs) {
  const overrides = useOverrides();
  const [dg] = useDayGroups();
  const [res, setRes] = useState(null);
  useEffect(() => {
    setRes(null);
    if (!T.pctValid) return undefined;
    const t = setTimeout(() => setRes(ops.trialWeek({ T, overrides, prefs, mealCounts: dg.mealCounts, excluded: dg.excluded })), 350);
    return () => clearTimeout(t);
  }, [T, prefs, overrides, dg]);
  return res;
}
// What the trial says, in words.
export function TrialNote({ trial, tail }) {
  if (!trial) return <div className="small muted" role="status">Trying a week with your recipes…</div>;
  if (!trial.days) return null;
  if (trial.on === trial.days) return <div className="status ok long" role="status"><Icon name="checkCircle" size={16} stroke={2.2} />Tried a week: every day lands within 5% of all four numbers.</div>;
  const worst = trial.misses[0];
  return (
    <div className="callout warn" role="status"><Icon name="alert" size={16} style={{ color: 'var(--warn)' }} />
      <span>Tried a week: {trial.on} of {plural(trial.days, 'day')} land within 5% of all four numbers.{worst ? ` Most often ${worst.label.toLowerCase()} ends up ${worst.dir}.` : ''} {tail}</span>
    </div>
  );
}

export default function FoodPrefs() {
  const [settings, patch] = useSettings();
  const food = settings.food;
  const T = useTargets();
  const prefs = usePrefs();
  const trial = useTrial(T, prefs);
  const [q, setQ] = useState('');
  // Every change starts from what is stored now, so two quick taps both count.
  const set = (change) => patch((prev) => { const cur = { groups: [], ingredients: [], recipes: [], maxMinutes: null, ...((prev && prev.food) || {}) }; return { food: { ...cur, ...change(cur) } }; });
  const flip = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const left = useMemo(() => allowedRecipes(food).length, [food]);
  const s = q.trim().toLowerCase();
  const found = s ? ALL_INGREDIENTS.filter((n) => n.toLowerCase().includes(s) && !food.ingredients.includes(n)).slice(0, 6) : [];

  return (
    <>
      <Section label="Leave out">
        <div className="chips wrapped" role="group" aria-label="Foods to leave out">
          {Object.entries(FOOD_GROUPS).map(([k, g]) => <Chip key={k} on={food.groups.includes(k)} onClick={() => set((f) => ({ groups: flip(f.groups, k) }))}>{g.label}</Chip>)}
        </div>
        <div className="note">Covers sauces too: soy sauce counts as gluten, Worcestershire as fish. Brands differ, so check labels if you have an allergy. No recipe here uses nuts.</div>
      </Section>

      <Section label="Ingredients you don't like">
        <Search value={q} onChange={setQ} placeholder="Find an ingredient" />
        {s && (
          <Group>
            {found.map((n) => <Row key={n} compact title={n} onClick={() => { set((f) => ({ ingredients: [...f.ingredients.filter((x) => x !== n), n] })); setQ(''); }} trailing={<Icon name="plus" size={18} />} />)}
            {!found.length && <Row compact title="No ingredient by that name" />}
          </Group>
        )}
        {food.ingredients.length > 0 && (
          <div className="chips wrapped">
            {food.ingredients.map((n) => <Chip key={n} on onClick={() => set((f) => ({ ingredients: flip(f.ingredients, n) }))} aria-label={`Allow ${n} again`}>{n}<Icon name="x" size={13} stroke={2.4} /></Chip>)}
          </div>
        )}
      </Section>

      <Section label="Longest cooking time">
        <Seg block size="lg" label="Longest cooking time" value={food.maxMinutes || 0} onChange={(v) => set(() => ({ maxMinutes: v || null }))} options={TIMES} />
        <div className="note">Preparation and cooking together, as each recipe states them.</div>
      </Section>

      {food.recipes.length > 0 && (
        <Section label="Recipes you left out">
          <Group>{food.recipes.map((n) => <Row key={n} compact title={n} trailing={<Button size="sm" onClick={() => set((f) => ({ recipes: flip(f.recipes, n) }))}>Allow</Button>} />)}</Group>
        </Section>
      )}

      <Section label="Shopping">
        <Group>
          <Row title="Shorter shopping list" sub="Picks recipes that share ingredients. The same recipes come back more often."
            trailing={<Toggle on={!!settings.shortList} onChange={(v) => patch({ shortList: v })} label="Shorter shopping list" />} />
        </Group>
      </Section>

      <Section label="With these choices">
        <Group pad className="stack">
          <div><span className="strong">{left}</span> <span className="muted">of {RECIPES.length} recipes are used in new plans.</span></div>
          {left > 0 && T.pctValid && <TrialNote trial={trial} tail="Allow more recipes or change your targets to get closer." />}
        </Group>
        <UnwantedNote />
      </Section>
    </>
  );
}
