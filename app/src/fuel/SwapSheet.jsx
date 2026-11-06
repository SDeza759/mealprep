import { useMemo, useState } from 'react';
import { RECIPES, DAYS_NAMES } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import { Sheet, Search, Group, Row, Icon, Empty } from '../ui/index.jsx';
import { useFavorites } from './hooks.js';

// A plain, complete list — favorites first, then A–Z, searchable. No fit ranking (a dry run once
// mislabelled workable recipes); the day re-solves around the pick and a toast says if it lands
// off target.
export default function SwapSheet({ target, onClose, onPick }) {
  const [q, setQ] = useState('');
  const [favorites] = useFavorites();
  const { favs, rest } = useMemo(() => {
    const s = q.trim().toLowerCase();
    const hit = RECIPES.filter((r) => !s || r.name.toLowerCase().includes(s) || r.cuisine.toLowerCase().includes(s) || r.ingredients.some((i) => i.name.toLowerCase().includes(s)));
    const byName = (a, b) => a.name.localeCompare(b.name);
    return { favs: hit.filter((r) => favorites[r.name]).sort(byName), rest: hit.filter((r) => !favorites[r.name]).sort(byName) };
  }, [q, favorites]);
  if (!target) return null;
  const row = (r, fav) => (
    <Row key={r.name} compact onClick={() => onPick(r)} title={r.name}
      sub={`${r.cuisine} · ${Math.round(r.totalMacros.protein)} g protein`}
      leading={fav ? <Icon name="star" size={16} fill style={{ color: 'var(--fat)' }} /> : null}
      trailing={<span className="kcal"><span className="num">{fmtInt(r.totalMacros.calories)}</span><span>kcal</span></span>} />
  );
  return (
    <Sheet open onClose={onClose} title={target.isAdd ? 'Add a meal' : 'Swap recipe'}
      subtitle={`${DAYS_NAMES[target.di]} · amounts re-balance around your pick`}>
      <Search value={q} onChange={setQ} placeholder="Search recipes, cuisines, ingredients" autoFocus />
      {favs.length > 0 && (
        <div className="section">
          <div className="section-head"><span className="eyebrow">Favorites</span></div>
          <Group>{favs.map((r) => row(r, true))}</Group>
        </div>
      )}
      {rest.length > 0 && (
        <div className="section">
          <div className="section-head"><span className="eyebrow">{favs.length ? 'All recipes' : `${rest.length} recipes`}</span></div>
          <Group>{rest.map((r) => row(r, false))}</Group>
        </div>
      )}
      {favs.length + rest.length === 0 && <Empty icon="search" title="No matches">Try a cuisine or an ingredient.</Empty>}
      <div className="note">Kcal shown are the recipe as written — it is scaled to fit the day.</div>
    </Sheet>
  );
}
