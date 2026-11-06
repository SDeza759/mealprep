import { useEffect, useState } from 'react';
import { DAYS_NAMES } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import { mondayOf, parseIso, todayIso, addDaysIso } from './dates.js';

export { useIsDesktop } from '../ui/index.jsx';

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const SHORT = DAYS_NAMES.map((d) => d.slice(0, 3));

// Macro display order and colours (fixed, always labelled).
export const MACROS = [
  { key: 'carbs', tKey: 'carbGrams', label: 'Carbs', letter: 'C', color: 'var(--carbs)', cls: 'c-carbs' },
  { key: 'protein', tKey: 'proteinGrams', label: 'Protein', letter: 'P', color: 'var(--protein)', cls: 'c-protein' },
  { key: 'fat', tKey: 'fatGrams', label: 'Fat', letter: 'F', color: 'var(--fat)', cls: 'c-fat' },
];

export function weekDates(weekStart) {
  const start = weekStart ? parseIso(weekStart) : mondayOf(new Date());
  if (Number.isNaN(start.getTime())) return weekDates(null);
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
}
const wd = (d) => (d.getDay() + 6) % 7;
const yearSuffix = (d) => (d.getFullYear() !== new Date().getFullYear() ? `, ${d.getFullYear()}` : '');

export function fmtDayDate(d) { return `${MONTHS[d.getMonth()]} ${d.getDate()}`; }
// 'Tuesday, Nov 3'
export function fmtLongDate(d) { return `${DAYS_NAMES[wd(d)]}, ${fmtDayDate(d)}${yearSuffix(d)}`; }
// 'Tue, Nov 3'
export function fmtShortDate(d) { return `${SHORT[wd(d)]}, ${fmtDayDate(d)}${yearSuffix(d)}`; }
// 'Tuesday, November 3'
export function fmtFullDate(d) { return `${DAYS_NAMES[wd(d)]}, ${MONTH_LONG[d.getMonth()]} ${d.getDate()}${yearSuffix(d)}`; }
// 'Tue 3'
export function fmtDayNum(iso) { const d = parseIso(iso); return `${SHORT[wd(d)]} ${d.getDate()}`; }

// Block headings: 'Tue 3', 'Mon 2 – Wed 4'.
export function fmtDaySpan(fromIso, toIso) {
  return fromIso === toIso ? fmtDayNum(fromIso) : `${fmtDayNum(fromIso)} – ${fmtDayNum(toIso)}`;
}

// 'Today', 'Tomorrow', 'Yesterday', else the weekday.
export function relDay(iso) {
  const t = todayIso();
  if (iso === t) return 'Today';
  if (iso === addDaysIso(t, 1)) return 'Tomorrow';
  if (iso === addDaysIso(t, -1)) return 'Yesterday';
  return DAYS_NAMES[wd(parseIso(iso))];
}

// "Nov 3 – Nov 16" for a window of n days from an ISO date; same month → "Nov 3 – 16".
export function fmtRange(fromIso, n) {
  const a = parseIso(fromIso), b = parseIso(fromIso);
  b.setDate(b.getDate() + Math.max(0, n - 1));
  if (n <= 1) return fmtDayDate(a);
  return a.getMonth() === b.getMonth() ? `${fmtDayDate(a)} – ${b.getDate()}` : `${fmtDayDate(a)} – ${fmtDayDate(b)}`;
}

export function macroLine(m, { kcal = true } = {}) {
  return `${kcal ? `${fmtInt(m.calories)} kcal · ` : ''}${Math.round(m.carbs)} C · ${Math.round(m.protein)} P · ${Math.round(m.fat)} F`;
}
export function targetsLine(T) {
  return `${fmtInt(T.calories)} kcal · ${Math.round(T.carbGrams)} C · ${Math.round(T.proteinGrams)} P · ${Math.round(T.fatGrams)} F`;
}
export function plural(n, one, many = `${one}s`) { return `${n} ${n === 1 ? one : many}`; }

export function useNow(intervalMs = 60000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return now;
}
