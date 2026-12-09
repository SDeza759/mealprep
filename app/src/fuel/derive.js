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
  for (let i = 0; i < Math.max(28, n); i++) {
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

// Consecutive rows that share one plan collapse into a block: the same batch (group, generation
// and run — see planOps.sameBatch), the same meals and fresh tags. A batch that runs over the weekend
// sits in two week documents and is still one block. Runs of unplanned days collapse too, and so
// do runs of days off. A day off that already holds meals shows them — a day off only changes what
// gets generated next. kind: 'plan' | 'empty' | 'free'.
export function planBlocks(rows) {
  const blocks = [];
  // Same batch AND the same meals: a block must never show one day's meals for another.
  const sameMeals = (x, y) => x.meals.length === y.meals.length && x.meals.every((m, i) => m.name === y.meals[i].name)
    && Math.round(x.totals.calories) === Math.round(y.totals.calories) && !!x.proteinShake === !!y.proteinShake;
  const sameGroup = (a, b) => {
    if (!a.planned || !b.planned || !a.doc || !b.doc) return false;
    const ea = a.doc.groups && a.doc.groups[a.di], eb = b.doc.groups && b.doc.groups[b.di];
    if (!ops.sameBatch(ea, eb) || (a.ws !== b.ws && !ea.run)) return false;
    const ta = a.doc.tags || {}, tb = b.doc.tags || {};
    const sameTags = a.day.meals.every((_, mi) => (ta[`${a.di}-${mi}`] === 'fresh') === (tb[`${b.di}-${mi}`] === 'fresh'));
    return sameMeals(a.day, b.day) && sameTags;
  };
  rows.forEach((row) => {
    const kind = row.planned ? 'plan' : row.isFree ? 'free' : 'empty';
    const prev = blocks[blocks.length - 1];
    const prevRow = prev && prev.rows[prev.rows.length - 1];
    const joins = prev && prev.kind === kind && (kind !== 'plan' || sameGroup(prevRow, row));
    if (joins) prev.rows.push(row);
    else blocks.push({ kind, rows: [row], key: row.iso });
  });
  blocks.forEach((b) => { b.first = b.rows[0]; b.last = b.rows[b.rows.length - 1]; });
  return blocks;
}
