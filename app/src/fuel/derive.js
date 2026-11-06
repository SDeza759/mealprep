// Read-only views over the plans and log documents: what a day holds, what was eaten, how the rolling
// plan list groups into blocks. Pure functions — no React, no writes.
import * as ops from '../core/planOps.js';
import { addDaysIso, weekStartOf, weekdayIndex } from './dates.js';
import { eatenOn } from './log.js';

export { eatenOn };

export function weekOf(plans, iso) { return (plans && plans.weeks && plans.weeks[weekStartOf(iso)]) || null; }
export function dayOf(plans, iso) { const w = weekOf(plans, iso); return (w && w.days && w.days[weekdayIndex(iso)]) || null; }

// Every date with something checked off, newest first, from the eaten log: { iso, totals, count,
// planned (checked planned slots / planned slots), names }. The log holds snapshots, so this is what
// was eaten even if the plan changed afterwards.
export function eatenDays(log, plans) {
  return Object.keys((log && log.days) || {})
    .map((iso) => {
      const e = eatenOn(log, iso, dayOf(plans, iso));
      return { iso, totals: e.totals, count: e.count, slots: e.planned, eaten: Object.keys(e.entries).length, names: Object.values(e.entries).map((x) => x.name), extras: e.extras.length };
    })
    .filter((d) => d.eaten > 0)
    .sort((a, b) => (a.iso < b.iso ? 1 : -1));
}

// The rolling list from a date: at least n days, extended to the last planned day within four weeks.
export function planRows(plans, excluded, fromIso, n) {
  const rows = [];
  let lastPlanned = -1;
  for (let i = 0; i < 28; i++) {
    const iso = addDaysIso(fromIso, i);
    const ws = weekStartOf(iso);
    const di = weekdayIndex(iso);
    const doc = (plans.weeks && plans.weeks[ws]) || null;
    const day = (doc && doc.days && doc.days[di]) || ops.EMPTY_DAY;
    if (day.meals.length) lastPlanned = i;
    rows.push({ iso, ws, di, doc, day, isFree: excluded.includes(di), planned: day.meals.length > 0 });
  }
  rows.splice(Math.max(n, lastPlanned + 1));
  return rows;
}

// Consecutive rows that share one plan collapse into a block: same week document, same plan-time
// group (groupIndex + generation batch), both planned. Runs of unplanned days collapse too, and so
// do runs of free days. kind: 'plan' | 'empty' | 'free'.
export function planBlocks(rows) {
  const blocks = [];
  // Same plan group AND the same meals: a day copied by "Repeat last plan" can carry the group tag
  // with different meals, and a block must never show one day's meals for another.
  const sameMeals = (x, y) => x.meals.length === y.meals.length && x.meals.every((m, i) => m.name === y.meals[i].name)
    && Math.round(x.totals.calories) === Math.round(y.totals.calories) && !!x.proteinShake === !!y.proteinShake;
  const sameGroup = (a, b) => {
    if (a.ws !== b.ws || !a.planned || !b.planned || !a.doc || !a.doc.groups) return false;
    const ea = a.doc.groups[a.di], eb = a.doc.groups[b.di];
    const tags = a.doc.tags || {};
    const sameTags = a.day.meals.every((_, mi) => (tags[`${a.di}-${mi}`] === 'fresh') === (tags[`${b.di}-${mi}`] === 'fresh'));
    return !!ea && !!eb && ea.groupIndex === eb.groupIndex && (ea.gen || null) === (eb.gen || null) && sameMeals(a.day, b.day) && sameTags;
  };
  rows.forEach((row) => {
    const kind = row.isFree ? 'free' : row.planned ? 'plan' : 'empty';
    const prev = blocks[blocks.length - 1];
    const prevRow = prev && prev.rows[prev.rows.length - 1];
    const joins = prev && prev.kind === kind && (kind !== 'plan' || sameGroup(prevRow, row));
    if (joins) prev.rows.push(row);
    else blocks.push({ kind, rows: [row], key: row.iso });
  });
  blocks.forEach((b) => { b.first = b.rows[0]; b.last = b.rows[b.rows.length - 1]; });
  return blocks;
}
