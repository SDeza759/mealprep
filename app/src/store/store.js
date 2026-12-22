// In-memory document cache with React bindings. Every document lives here after boot(); writes
// update memory synchronously (so the UI never waits on IndexedDB) and persist in the background.
import { useCallback, useSyncExternalStore } from 'react';
import { readAll, write, remove, wipe } from './db.js';
import { migrateLegacy, renameIngredientDocs } from './migrate.js';
import { isoDate, mondayOf, addDaysIso } from '../fuel/dates.js';
import { migrateEatenMarks } from '../fuel/log.js';
import { datedChecks } from '../fuel/bought.js';
import { todayIso } from '../fuel/dates.js';

const docs = new Map();
const listeners = new Set();
let ready = false;

function emit() { for (const fn of listeners) fn(); }

// ---------- saving, and other windows ----------
// Every write is counted until it is on disk, reported when it fails, and announced to the other
// windows of the app (a laptop tab next to the installed app), which take the new document over.
let pending = 0;
const failed = new Set();
export function onSaveError(fn) { failed.add(fn); return () => failed.delete(fn); }
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('dialed') : null;
const tell = (msg) => { if (channel) { try { channel.postMessage(msg); } catch { /* not worth failing a save */ } } };
function persist(key, value) {
  pending++;
  return write(key, value)
    .then(() => tell({ key, value }))
    .catch((err) => { console.error('[dialed] persist failed for', key, err); failed.forEach((fn) => fn(err)); })
    .finally(() => { pending--; });
}
if (channel) {
  channel.onmessage = ({ data }) => {
    if (!data) return;
    if (data.reload) { window.location.reload(); return; }
    if (!ready || !data.key) return;
    docs.set(data.key, data.value);
    emit();
  };
}
// A window that was asleep may have missed announcements: read again when it comes back.
async function catchUp() {
  if (!ready || pending) return;
  try {
    const stored = await readAll();
    if (pending) return;
    let changed = false;
    for (const [k, v] of stored) if (JSON.stringify(docs.get(k)) !== JSON.stringify(v)) { docs.set(k, v); changed = true; }
    if (changed) emit();
  } catch { /* keep what is on screen */ }
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') catchUp(); });

// Ask the browser not to clear this data when the device runs low on space. Some browsers ask the
// person, so only once there is a plan worth keeping.
export async function protectStorage() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return false;
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch { return false; }
}

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function isReady() { return ready; }
export function hasDoc(key) { return docs.has(key); }
export function getDoc(key, fallback) { return docs.has(key) ? docs.get(key) : fallback; }

export function setDoc(key, value) {
  docs.set(key, value);
  emit();
  persist(key, value);
}

export function deleteDoc(key) {
  docs.delete(key);
  emit();
  remove(key).catch((err) => console.error('[dialed] delete failed for', key, err));
}

export function allDocs() { return Object.fromEntries(docs); }

// Replace every document (backup import). Persists each key; removes keys not in the snapshot.
export async function replaceAll(snapshot) {
  const keys = new Set([...docs.keys(), ...Object.keys(snapshot)]);
  docs.clear();
  for (const [k, v] of Object.entries(snapshot)) docs.set(k, v);
  emit();
  for (const k of keys) {
    if (k in snapshot) await write(k, snapshot[k]); else await remove(k);
  }
  normalizeDocs();
  tell({ reload: true });
}

// Shape upgrades for documents written by older builds. Runs after boot and after any import.
// • `plan` (a single week) → `plans.weeks[<its Monday>]`.
export function normalizeDocs() {
  const legacy = docs.get('plan');
  if (legacy && Array.isArray(legacy.days)) {
    const cur = docs.get('plans');
    const plans = { ...(cur || {}), weeks: { ...((cur && cur.weeks) || {}) } };
    const ws = legacy.weekStart || isoDate(mondayOf(new Date()));
    if (!plans.weeks[ws]) plans.weeks[ws] = { ...legacy, weekStart: ws };
    docs.set('plans', plans);
    docs.delete('plan');
    emit();
    write('plans', plans).catch(() => {});
    remove('plan').catch(() => {});
  }
  // • eaten marks on the week plans (`eaten {"di-mi": true}`) → snapshots in the `log` document, so
  //   history no longer depends on the plan staying unchanged.
  // • ingredient names renamed in the registry (INGREDIENT_RENAMES in migrate.js) → the new names
  //   inside stored plans, saved plans, grocery check-offs and overrides.
  const renamedDocs = renameIngredientDocs({ plans: docs.get('plans'), savedPlans: docs.get('savedPlans'), overrides: docs.get('overrides'), stats: docs.get('stats') });
  Object.entries(renamedDocs).forEach(([k, v]) => { docs.set(k, v); write(k, v).catch(() => {}); });
  if (Object.keys(renamedDocs).length) emit();
  // • grocery ticks without dates ({ name: true }) → ticks for the days around today.
  const dated = datedChecks(docs.get('plans'), todayIso());
  if (dated) { const plans = { ...docs.get('plans'), groceryChecked: dated }; docs.set('plans', plans); emit(); write('plans', plans).catch(() => {}); }
  const moved = migrateEatenMarks(docs.get('plans'), docs.get('log'), addDaysIso);
  if (moved) {
    docs.set('log', moved.log);
    docs.set('plans', moved.plans);
    emit();
    write('log', moved.log).catch(() => {});
    write('plans', moved.plans).catch(() => {});
  }
}

// Erase everything and become a brand-new install: a fresh `meta` is written so the next boot does
// NOT re-import the old app's localStorage (it lives on the same origin and is never deleted), and
// the theme/accent mirrors go so the pre-paint script stops painting the erased choices.
export async function clearAll() {
  docs.clear();
  emit();
  await wipe();
  const meta = { createdAt: new Date().toISOString(), erasedAt: new Date().toISOString() };
  docs.set('meta', meta);
  await write('meta', meta);
  try { localStorage.removeItem('dialed:theme'); localStorage.removeItem('dialed:accent'); localStorage.removeItem('dialed:timers'); } catch { /* private mode */ }
  tell({ reload: true });
}

export async function boot() {
  const stored = await readAll();
  for (const [k, v] of stored) docs.set(k, v);
  // First run on an origin that still holds the old app's localStorage: bring its data across.
  if (!docs.has('meta')) {
    const migrated = migrateLegacy((k) => docs.has(k), (k, v) => { docs.set(k, v); write(k, v).catch(() => {}); });
    const meta = { createdAt: new Date().toISOString(), ...(migrated.length ? { migratedFrom: 'localStorage', migratedKeys: migrated } : {}) };
    docs.set('meta', meta);
    await write('meta', meta);
  }
  normalizeDocs();
  ready = true;
  emit();
  const plans = docs.get('plans');
  if (plans && plans.weeks && Object.keys(plans.weeks).length) protectStorage();
}

// React binding. `fallback` MUST be referentially stable (see defaults.js).
export function useDoc(key, fallback) {
  const value = useSyncExternalStore(subscribe, () => (docs.has(key) ? docs.get(key) : fallback));
  const set = useCallback((next) => {
    const current = docs.has(key) ? docs.get(key) : fallback;
    setDoc(key, typeof next === 'function' ? next(current) : next);
  }, [key, fallback]);
  return [value, set];
}
