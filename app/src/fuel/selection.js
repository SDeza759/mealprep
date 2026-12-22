// The selected date, shared by Home and Fuel for the session (not persisted): pick a day on Home,
// open Fuel, and you are looking at the same day and week. It also knows when the day changes: an
// app left open overnight, or reopened from the home screen, is on the new day and not on "Yesterday".
import { useCallback, useSyncExternalStore } from 'react';
import { todayIso } from './dates.js';

let today = todayIso();
let current = today;
const listeners = new Set();
function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { for (const fn of listeners) fn(); }

// `reopened`: the app comes back to someone on a new day — start at today. While it is in use past
// midnight, only a view of "today" moves along; a day picked for planning stays.
function checkDay(reopened) {
  const now = todayIso();
  if (now === today) return;
  if (reopened || current === today) current = now;
  today = now;
  emit();
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkDay(true); });
  window.addEventListener('pageshow', () => checkDay(true));
  setInterval(() => { if (document.visibilityState === 'visible') checkDay(!document.hasFocus()); }, 20000);
}

export function useToday() { return useSyncExternalStore(subscribe, () => today); }

export function useSelectedDate() {
  const value = useSyncExternalStore(subscribe, () => current);
  const set = useCallback((iso) => {
    if (iso === current) return;
    current = iso;
    emit();
  }, []);
  return [value, set];
}
