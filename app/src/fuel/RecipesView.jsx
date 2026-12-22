import { useMemo, useState } from 'react';
import { RECIPES, RECIPE_COOKING_DATA, recipeFor, foodRules, DEFAULT_MACROS_PER100, getCategory } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import { Search, Sheet, Chip, Button, IconButton, Group, Row, Section, Empty, Icon, useIsDesktop } from '../ui/index.jsx';
import { useFavorites, useSettings } from './hooks.js';
import { MacroTiles, Ingredients, Steps } from './MealDetailSheet.jsx';
import { plural } from './common.js';
import { MacroLine, Kcal } from './bits.jsx';

const CUISINES = [...new Set(RECIPES.map((r) => r.cuisine))].sort((a, b) => a.localeCompare(b));

function RecipeSheet({ recipe, onClose, favorites, toggleFav }) {
  const [settings, patch] = useSettings();
  if (!recipe) return null;
  const out = settings.food.recipes.includes(recipe.name);
  const toggleOut = () => patch({ food: { ...settings.food, recipes: out ? settings.food.recipes.filter((n) => n !== recipe.name) : [...settings.food.recipes, recipe.name] } });
  const cook = RECIPE_COOKING_DATA[recipe.name];
  const isFav = !!favorites[recipe.name];
  return (
    <Sheet open onClose={onClose} title={recipe.name} subtitle={[recipe.cuisine, recipe.servingSize, cook && `${cook.prepTime} prep · ${cook.cookTime} cook`].filter(Boolean).join(' · ')}
      headRight={<IconButton icon="star" size="sm" filled on={isFav} label={isFav ? 'Remove from favorites' : 'Add to favorites'} onClick={() => toggleFav(recipe.name)} />}
      footer={<Button block onClick={toggleOut}>{out ? 'Use it in plans again' : 'Leave it out of plans'}</Button>}>
      <div className="stack-sm">
        <MacroTiles m={recipe.totalMacros} />
        <div className="note" style={{ padding: 0 }}>As written. In a plan, amounts are scaled to fit the day's targets.</div>
      </div>
      {recipe.variants && <div className="small"><span className="muted">Comes in </span>{recipe.variants.map((v) => v.label).join(', ')}</div>}
      <Section label="Ingredients"><Ingredients ingredients={recipe.ingredients} units={settings.units} /></Section>
      <Section label="Steps"><Steps cook={cook} /></Section>
    </Sheet>
  );
}

function IngredientsSheet({ onClose }) {
  const [q, setQ] = useState('');
  const names = useMemo(() => Object.keys(DEFAULT_MACROS_PER100).sort(), []);
  const s = q.trim().toLowerCase();
  const filtered = names.filter((n) => !s || n.toLowerCase().includes(s) || getCategory(n).toLowerCase().includes(s));
  return (
    <Sheet open onClose={onClose} title="Ingredients" subtitle={`Nutrition per 100 g · ${plural(names.length, 'ingredient')}`}>
      <Search value={q} onChange={setQ} placeholder="Search ingredients or aisles" />
      <table className="ing-table">
        <thead><tr><th>Ingredient</th><th>kcal</th><th>C</th><th>P</th><th>F</th></tr></thead>
        <tbody>
          {filtered.map((n) => { const d = DEFAULT_MACROS_PER100[n]; return <tr key={n}><td>{n}<div className="tiny muted">{getCategory(n)}</div></td><td>{d.calories}</td><td>{d.carbs}</td><td>{d.protein}</td><td>{d.fat}</td></tr>; })}
        </tbody>
      </table>
      {filtered.length === 0 && <Empty icon="search" title="No matches" />}
    </Sheet>
  );
}

export default function RecipesView() {
  const desktop = useIsDesktop();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'fav' | a cuisine
  const [open, setOpen] = useState(null);
  const [ingOpen, setIngOpen] = useState(false);
  const [favorites, toggleFav] = useFavorites();
  const [settings] = useSettings();
  const rules = useMemo(() => foodRules(settings.food), [settings.food]);
  const favCount = Object.keys(favorites).filter((k) => favorites[k]).length;

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return RECIPES.filter((r) => {
      const ms = !s || r.name.toLowerCase().includes(s) || r.cuisine.toLowerCase().includes(s) || r.ingredients.some((i) => i.name.toLowerCase().includes(s));
      const mf = filter === 'all' || (filter === 'fav' ? !!favorites[r.name] : r.cuisine === filter);
      return ms && mf;
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [q, filter, favorites]);

  const star = (r) => {
    const isFav = !!favorites[r.name];
    return <IconButton icon="star" size="sm" on={isFav} label={isFav ? `Remove ${r.name} from favorites` : `Add ${r.name} to favorites`} onClick={(e) => { e.stopPropagation(); toggleFav(r.name); }} />;
  };
  const meta = (r, protein = true) => {
    const cook = RECIPE_COOKING_DATA[r.name];
    if (!recipeFor(r, rules)) return `${r.cuisine} · left out of plans`;
    return [r.cuisine, protein && `${Math.round(r.totalMacros.protein)} g protein`, cook && cook.cookTime].filter(Boolean).join(' · ');
  };

  return (
    <>
      <Search value={q} onChange={setQ} placeholder="Search recipes, cuisines, ingredients" />
      <div className="chips" role="toolbar" aria-label="Filter recipes">
        <Chip on={filter === 'all'} onClick={() => setFilter('all')}>All</Chip>
        <Chip on={filter === 'fav'} icon="star" onClick={() => setFilter(filter === 'fav' ? 'all' : 'fav')}>Favorites{favCount ? ` ${favCount}` : ''}</Chip>
        {CUISINES.map((c) => <Chip key={c} on={filter === c} onClick={() => setFilter(filter === c ? 'all' : c)}>{c}</Chip>)}
      </div>
      <div className="section-head"><span className="small muted">{plural(filtered.length, 'recipe')}</span><button type="button" className="link quiet" onClick={() => setIngOpen(true)}><Icon name="list" size={15} />Ingredient data</button></div>
      {filtered.length === 0 ? (
        <Group><Empty icon={filter === 'fav' ? 'star' : 'search'} title={filter === 'fav' && !q ? 'No favorites yet' : 'No matches'}>
          {filter === 'fav' && !q ? 'Tap the star on a recipe you like. Favorites come up more often in new plans, and first when you swap a meal.' : 'Try another word or filter.'}
        </Empty></Group>
      ) : desktop ? (
        <div className="rgrid">
          {filtered.map((r) => (
            <div key={r.name} role="button" tabIndex={0} className="rcard" onClick={() => setOpen(r)}
              onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); setOpen(r); } }}>
              <div className="hstack top" style={{ gap: 8 }}><div className="rcard-name grow">{r.name}</div>{star(r)}</div>
              <div className="rcard-meta">{meta(r, false)}</div>
              <div className="rcard-foot">
                <span className="num" style={{ fontSize: 18 }}>{fmtInt(r.totalMacros.calories)}<span className="unit">kcal</span></span>
                <MacroLine m={r.totalMacros} kcal={false} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Group>
          {filtered.map((r) => (
            <Row key={r.name} nested onClick={() => setOpen(r)} title={r.name} sub={meta(r)}
              trailing={<><span className="kcal"><span className="num">{fmtInt(r.totalMacros.calories)}</span><span>kcal</span></span>{star(r)}</>} />
          ))}
        </Group>
      )}
      {open && <RecipeSheet recipe={open} onClose={() => setOpen(null)} favorites={favorites} toggleFav={toggleFav} />}
      {ingOpen && <IngredientsSheet onClose={() => setIngOpen(false)} />}
    </>
  );
}
