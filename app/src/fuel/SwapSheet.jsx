import { useEffect, useMemo, useState } from 'react';
import { RECIPES, DAYS_NAMES, recipeMinutes } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import * as ops from '../core/planOps.js';
import { Sheet, Search, Group, Row, Icon, Empty } from '../ui/index.jsx';
import { useFavorites, useAllowedRecipes, useOverrides, useTargets, usePlansDoc } from './hooks.js';
import { plural } from './common.js';

const byName = (a, b) => a.name.localeCompare(b.name);

// Every recipe tried in this day, a few at a time so typing stays smooth: { name: { zone, kcal } },
// or null until all are done. It is the swap's own calculation (ops.tryRecipe), not an estimate.
function useFits(list, { day, mi, isAdd, T, overrides }) {
  const [fits, setFits] = useState(null);
  useEffect(() => {
    if (!T.pctValid) { setFits({}); return undefined; }
    setFits(null);
    const out = {};
    let i = 0, timer = null;
    const work = () => {
      const until = performance.now() + 24;
      while (i < list.length && performance.now() < until) { const recipe = list[i++]; out[recipe.name] = ops.tryRecipe({ day, mi, recipe, T, overrides, isAdd }); }
      if (i < list.length) timer = setTimeout(work, 0); else setFits(out);
    };
    work();
    return () => clearTimeout(timer);
  }, [list, day, mi, isAdd, T, overrides]);
  return fits;
}

// Two plain lists: the recipes that keep the day on target, then the ones that don't, with the number
// that misses. Favorites first, then A–Z, searchable. Recipes ruled out by the food preferences are
// not offered; one line says how many.
export default function SwapSheet({ target, onClose, onPick }) {
  const [q, setQ] = useState('');
  const [favorites] = useFavorites();
  const allowed = useAllowedRecipes();
  const [plans] = usePlansDoc();
  const T = useTargets();
  const overrides = useOverrides();
  const { ws, di, mi, isAdd } = target;
  const week = plans.weeks && plans.weeks[ws];
  const day = (week && week.days[di]) || ops.EMPTY_DAY;
  const list = useMemo(() => {
    const here = new Set(day.meals.map((m) => m.originalName || m.name));
    return allowed.filter((r) => !here.has(r.name));
  }, [allowed, day]);
  const fits = useFits(list, { day, mi, isAdd: !!isAdd, T, overrides });

  const { good, rest } = useMemo(() => {
    const s = q.trim().toLowerCase();
    const hit = list.filter((r) => !s || r.name.toLowerCase().includes(s) || r.cuisine.toLowerCase().includes(s) || r.ingredients.some((i) => i.name.toLowerCase().includes(s)));
    hit.sort((a, b) => (favorites[b.name] ? 1 : 0) - (favorites[a.name] ? 1 : 0) || byName(a, b));
    const ok = (r) => !!(fits && fits[r.name] && fits[r.name].zone.ok);
    return { good: hit.filter(ok), rest: hit.filter((r) => !ok(r)) };
  }, [q, list, favorites, fits]);

  const row = (r) => {
    const f = fits && fits[r.name];
    const miss = f && !f.zone.ok ? f.zone.off[0] : null;
    return (
      <Row key={r.name} compact onClick={() => onPick(r)} title={r.name}
        sub={miss ? `${miss.label} would be ${miss.dir} (${miss.pct}%)` : `${r.cuisine} · ${recipeMinutes(r.name)} min`}
        leading={favorites[r.name] ? <Icon name="star" size={16} fill style={{ color: 'var(--fat)' }} /> : null}
        trailing={<span className="kcal"><span className="num">{fmtInt(f ? f.kcal : r.totalMacros.calories)}</span><span>kcal</span></span>} />
    );
  };
  const section = (label, rows) => rows.length > 0 && (
    <div className="section">
      <div className="section-head"><h2 className="eyebrow" style={{ margin: 0 }}>{label}</h2><span className="small muted">{rows.length}</span></div>
      <Group>{rows.map(row)}</Group>
    </div>
  );
  const hidden = RECIPES.length - allowed.length;
  const checked = T.pctValid;
  return (
    <Sheet open onClose={onClose} title={isAdd ? 'Add a meal' : 'Swap recipe'}
      subtitle={`${DAYS_NAMES[di]} · amounts re-balance around your pick`}>
      <Search value={q} onChange={setQ} placeholder="Search recipes, cuisines, ingredients" autoFocus />
      {!fits ? <div className="small muted" role="status">Checking which recipes fit this day…</div> : (
        <>
          {section('Keeps the day on target', good)}
          {section(checked ? 'Takes the day off target' : 'All recipes', rest)}
          {good.length + rest.length === 0 && <Empty icon="search" title="No matches">Try a cuisine or an ingredient.</Empty>}
        </>
      )}
      <div className="note">Kcal is the portion this day would get.{hidden > 0 ? ` ${plural(hidden, 'recipe')} left out by your food preferences.` : ''}</div>
    </Sheet>
  );
}
