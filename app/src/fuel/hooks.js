// React bindings for settings, day groups, the per-week plans and their actions.
import { useCallback, useMemo } from 'react';
import { useDoc, getDoc, setDoc } from '../store/store.js';
import { DEFAULT_SETTINGS, DEFAULT_DAYGROUPS, DEFAULT_MAP, DEFAULT_LIST, DEFAULT_STATS, DEFAULT_PLANS, DEFAULT_LOG } from '../store/defaults.js';
import { useToast } from '../ui/index.jsx';
import * as ops from '../core/planOps.js';
import { allowedRecipes, foodRules } from '../core/index.js';
import { todayIso, addDaysIso, weekStartOf, weekdayIndex } from './dates.js';
import { slotEntry, toggleEntry, targetsOn } from './log.js';
import { useToday } from './selection.js';
import { fmtDaySpan, fmtDayNum } from './common.js';
import { landing, applySaved } from './saved.js';
import { wholeRange, windowDates, batchDates, planJobs, regenJob, applyJobs, refitDays } from './batches.js';

export { isoDate, mondayOf, todayIndex } from './dates.js';

export function useSettings() {
  const [doc, set] = useDoc('settings', DEFAULT_SETTINGS);
  const settings = useMemo(() => ({
    ...DEFAULT_SETTINGS, ...doc,
    targets: { ...DEFAULT_SETTINGS.targets, ...(doc.targets || {}) },
    notifications: { ...DEFAULT_SETTINGS.notifications, ...(doc.notifications || {}) },
    food: { ...DEFAULT_SETTINGS.food, ...(doc.food || {}) },
  }), [doc]);
  const patch = useCallback((p) => set((prev) => ({ ...DEFAULT_SETTINGS, ...prev, ...(typeof p === 'function' ? p(prev) : p) })), [set]);
  return [settings, patch];
}

export function useTargets() {
  const [settings] = useSettings();
  return useMemo(() => ops.targetsFrom(settings.targets), [settings.targets]);
}

export function useDayGroups() {
  const [doc, set] = useDoc('daygroups', DEFAULT_DAYGROUPS);
  const dg = useMemo(() => ({ ...DEFAULT_DAYGROUPS, ...doc }), [doc]);
  const patch = useCallback((p) => set((prev) => ({ ...DEFAULT_DAYGROUPS, ...prev, ...(typeof p === 'function' ? p({ ...DEFAULT_DAYGROUPS, ...prev }) : p) })), [set]);
  return [dg, patch];
}

export function useUnits() {
  const [dg] = useDayGroups();
  return useMemo(() => ops.planningUnits(dg.groups, dg.excluded, dg.mealCounts), [dg]);
}

export function useOverrides() { return useDoc('overrides', DEFAULT_MAP)[0]; }
export function useSavedPlans() { return useDoc('savedPlans', DEFAULT_LIST); }
export function useStats() { return useDoc('stats', DEFAULT_STATS); }

// The eaten log (see log.js). `uncheck(iso, key)` drops one entry — used for checked meals that are
// no longer in the plan.
export function useLog() { return useDoc('log', DEFAULT_LOG)[0]; }
export function uncheckLogged(iso, key) {
  const log = getDoc('log', DEFAULT_LOG);
  if (!log.days || !log.days[iso] || !log.days[iso][key]) return;
  setDoc('log', toggleEntry(log, iso, key, null));
}

export function useFavorites() {
  const [favs, set] = useDoc('favorites', DEFAULT_MAP);
  const toggle = useCallback((name) => {
    if (!name) return;
    set((prev) => { const next = { ...prev }; if (next[name]) delete next[name]; else next[name] = true; return next; });
  }, [set]);
  return [favs, toggle];
}

// What the generator is asked to respect: foods and recipes left out, the longest cooking time,
// favorites (they come up more often) and whether to reuse ingredients.
export function usePrefs() {
  const [settings] = useSettings();
  const [favorites] = useFavorites();
  return useMemo(() => ({ food: settings.food, favorites, reuse: !!settings.shortList }), [settings.food, settings.shortList, favorites]);
}
// The recipes this person can be offered (a recipe with versions keeps only the ones that fit).
export function useAllowedRecipes() {
  const [settings] = useSettings();
  return useMemo(() => allowedRecipes(settings.food), [settings.food]);
}
const NO_RECIPES = 'No recipe is left with your food preferences. Allow something again in Settings › Food preferences.';

// ---------- undo ----------
// Run a change to the plan and hand back the way to undo it. Undo puts back only the weeks the
// change touched, so a grocery tick or a check-off made in between stays.
function undoable(run) {
  const weeksNow = () => getDoc('plans', DEFAULT_PLANS).weeks || {};
  const before = weeksNow();
  const result = run();
  const after = weeksNow();
  const touched = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((ws) => before[ws] !== after[ws]);
  const undo = touched.length ? () => {
    const doc = getDoc('plans', DEFAULT_PLANS);
    const weeks = { ...(doc.weeks || {}) };
    touched.forEach((ws) => { if (before[ws]) weeks[ws] = before[ws]; else delete weeks[ws]; });
    setDoc('plans', { ...doc, weeks });
  } : null;
  return { result, undo };
}
export const undoAction = (undo) => (undo ? { label: 'Undo', onClick: undo } : null);

// ---------- plans: one document, one entry per week keyed by its Monday ----------
export function usePlansDoc() { return useDoc('plans', DEFAULT_PLANS); }

// The plan for one week (null when that week has no plan) and a setter that takes a value or an
// updater; setting null removes the week.
export function useWeekPlan(weekStart) {
  const [plans, setPlans] = usePlansDoc();
  const week = (plans.weeks && plans.weeks[weekStart]) || null;
  const setWeek = useCallback((next) => setPlans((prev) => {
    const weeks = { ...((prev && prev.weeks) || {}) };
    const cur = weeks[weekStart] || null;
    const val = typeof next === 'function' ? next(cur) : next;
    if (val === cur) return prev;
    if (val == null) delete weeks[weekStart]; else weeks[weekStart] = val;
    return { ...prev, weeks };
  }), [setPlans, weekStart]);
  return [week, setWeek];
}

export function emptyWeek(weekStart, T, extra = {}) {
  return { days: Array(7).fill(null), groups: {}, eaten: {}, servings: {}, tags: {}, createdAt: new Date().toISOString(), weekStart, targets: T, ...extra };
}

// Actions on the plan, bound to one week document: `actionsFor(weekStart)`. Every edit goes
// through planOps, then one write. The list spans week documents, so each block binds its own —
// and an edit to a batch that runs over the weekend reaches its days in the next document too.
export function usePlanActionsFor() {
  const [, setPlans] = usePlansDoc();
  const T = useTargets();
  const [dg] = useDayGroups();
  const units = useUnits();
  const overrides = useOverrides();
  const prefs = usePrefs();
  const toast = useToast();

  return useCallback((weekStart) => {
    // `fn(weeks)` edits a shallow copy of the week documents (replace a week, never mutate one);
    // returning false leaves the plan untouched.
    const edit = (fn) => setPlans((prev) => {
      const weeks = { ...((prev && prev.weeks) || {}) };
      return fn(weeks) === false ? prev : { ...prev, weeks };
    });
    const setWeek = (next) => edit((weeks) => {
      const cur = weeks[weekStart] || null;
      const val = typeof next === 'function' ? next(cur) : next;
      if (val === cur) return false;
      if (val == null) delete weeks[weekStart]; else weeks[weekStart] = val;
      return true;
    });
    // The batch's days in OTHER week documents (worked out before an edit changes the meals).
    const elsewhere = (weeks, di) => ops.batchMembers(weeks, weekStart, di).filter((m) => m.ws !== weekStart);
    // Give them the day the edit produced. `shifted` = meal indexes moved, so marks keyed by them go.
    const mirror = (weeks, others, day, shifted = false) => others.forEach((m) => {
      const w = weeks[m.ws];
      const days = w.days.slice();
      days[m.di] = ops.cloneDayTo(day, m.di);
      weeks[m.ws] = shifted
        ? { ...w, days, eaten: ops.dropDayKeys(w.eaten, [m.di]), servings: ops.dropDayKeys(w.servings, [m.di]), tags: ops.dropDayKeys(w.tags, [m.di]) }
        : { ...w, days };
    });
    // Say what changed, with a way back. `possible` false = proven: no amounts put these meals on
    // target, so say that instead of leaving the user to wonder whether a better split exists.
    const report = (done, undo, zone, possible = true) => {
      const action = undoAction(undo);
      if (!zone || zone.ok) toast(done, { kind: 'ok', action });
      else if (!possible) toast(`${done} These meals can't hit your targets together — this is as close as they get: ${ops.zoneText(zone)}.`, { kind: 'warn', action });
      else toast(`${done} The day is off target — ${ops.zoneText(zone)}.`, { kind: 'warn', action });
    };
    // "Mon 21 – Wed 23": the dates that share (weekStart, di)'s plan.
    const batchText = (di) => {
      const isos = ops.batchMembers(getDoc('plans', DEFAULT_PLANS).weeks || {}, weekStart, di).map((m) => addDaysIso(m.ws, m.di));
      return isos.every((iso, i) => i === 0 || iso === addDaysIso(isos[i - 1], 1)) ? fmtDaySpan(isos[0], isos[isos.length - 1]) : ops.listText(isos.map(fmtDayNum));
    };
    // A new recipe in a slot starts with its own cook-ahead choice (raw fish: cooked fresh).
    const retag = (weeks, ws, dis, mi) => {
      const w = weeks[ws];
      const tags = { ...(w.tags || {}) };
      dis.forEach((d) => { const k = `${d}-${mi}`; if (ops.freshSlots(w.days[d]).includes(mi)) tags[k] = 'fresh'; else delete tags[k]; });
      weeks[ws] = { ...w, tags };
    };

    // New meals for the batch this day belongs to — the days that share its plan, no others.
    const regenerate = (di) => {
      if (!T.pctValid) { toast('Your macro split must add up to 100% — fix it in Settings › Targets.', { kind: 'warn' }); return; }
      if (!allowedRecipes(prefs.food).length) { toast(NO_RECIPES, { kind: 'warn' }); return; }
      const { undo } = undoable(() => edit((weeks) => {
        const job = regenJob(weeks, units, weekStart, di);
        const r = applyJobs(weeks, [job], { T, overrides, mealCounts: dg.mealCounts, emptyWeek, gen: Date.now(), prefs });
        if (!r.isos.length) return false;
        Object.keys(r.weeks).forEach((ws) => { weeks[ws] = r.weeks[ws]; });
        return true;
      }));
      if (!undo) return;
      const day = getDoc('plans', DEFAULT_PLANS).weeks[weekStart].days[di];
      report(`New meals for ${batchText(di)}.`, undo, day ? ops.zoneCheck(day.totals, T) : null);
    };

    const swap = (di, mi, recipe, isAdd = false) => {
      let zone = null, possible = true;
      const { undo } = undoable(() => edit((weeks) => {
        const base = weeks[weekStart] || emptyWeek(weekStart, T);
        const others = elsewhere(weeks, di);
        const r = ops.swapMeal({ days: base.days, planGroups: base.groups, di, mi, recipe, T, overrides, isAdd });
        zone = r.zone; possible = r.possible;
        weeks[weekStart] = { ...base, days: r.days };
        mirror(weeks, others, r.days[di]);
        const slot = isAdd ? r.days[di].meals.length - 1 : mi;
        retag(weeks, weekStart, r.members, slot);
        others.forEach((m) => retag(weeks, m.ws, [m.di], slot));
      }));
      if (zone) report(`${recipe.name} is ${isAdd ? 'added' : 'in'} for ${batchText(di)}.`, undo, zone, possible);
    };

    const remove = (di, mi) => {
      let result = null, name = '';
      const { undo } = undoable(() => edit((weeks) => {
        const prev = weeks[weekStart];
        if (!prev) return false;
        const others = elsewhere(weeks, di);
        const gone = prev.days[di] && prev.days[di].meals[mi];
        name = gone ? gone.name : 'Meal';
        const r = ops.removeMeal({ days: prev.days, planGroups: prev.groups, di, mi, T, overrides });
        if (!r) return false;
        result = r;
        weeks[weekStart] = { ...prev, days: r.days, eaten: ops.dropDayKeys(prev.eaten, r.members), servings: ops.dropDayKeys(prev.servings, r.members), tags: ops.dropDayKeys(prev.tags, r.members) };
        mirror(weeks, others, r.days[di], true);
        // Meal positions moved, so the cook-ahead choices start over — raw fish back on "fresh".
        const slots = r.days[di].meals.map((_, i) => i);
        slots.forEach((s) => { retag(weeks, weekStart, r.members, s); others.forEach((m) => retag(weeks, m.ws, [m.di], s)); });
        return true;
      }));
      if (result) report(`${name} removed.`, undo, result.isEmpty ? null : result.zone, result.possible);
    };

    const dropShake = (di) => {
      let result = null;
      const { undo } = undoable(() => edit((weeks) => {
        const prev = weeks[weekStart];
        if (!prev) return false;
        const others = elsewhere(weeks, di);
        const r = ops.removeShake({ days: prev.days, planGroups: prev.groups, di, T, overrides });
        if (!r) return false;
        result = r;
        const eaten = { ...prev.eaten };
        r.members.forEach((d) => { delete eaten[`${d}-${r.shakeSlot}`]; });
        weeks[weekStart] = { ...prev, days: r.days, eaten };
        mirror(weeks, others, r.days[di]);
        return true;
      }));
      if (result) report('Shake removed.', undo, result.zone);
    };

    // Eaten checks go to the log as a snapshot of the meal, keyed by date + recipe — not onto the
    // plan — so editing the plan later never changes what was eaten. Slot meals.length = the shake.
    const toggleEaten = (di, mi) => {
      const week = (getDoc('plans', DEFAULT_PLANS).weeks || {})[weekStart];
      const e = slotEntry(week && week.days && week.days[di], mi);
      if (!e) return;
      const log = getDoc('log', DEFAULT_LOG);
      const iso = addDaysIso(weekStart, di);
      setDoc('log', toggleEntry(log, iso, e.key, e.snap, ops.slimTargets(targetsOn({ log, week, di, iso, today: todayIso(), T }))));
    };

    // Servings are per day only (not batch-wide): they scale the grocery list, nothing else.
    const setServing = (di, mi, val) => {
      setWeek((prev) => {
        if (!prev) return prev;
        const key = `${di}-${mi}`;
        const servings = { ...prev.servings };
        const v = Math.max(1, val);
        if (v === 1) delete servings[key]; else servings[key] = v;
        return { ...prev, servings };
      });
    };

    // Batch / fresh tag, for every day of the batch. Default is batch; 'fresh' meals are cooked on
    // the day and stay out of Cook Day.
    const toggleTag = (di, mi) => {
      edit((weeks) => {
        const prev = weeks[weekStart];
        if (!prev) return false;
        const toFresh = prev.tags[`${di}-${mi}`] !== 'fresh';
        const byWs = {};
        ops.batchMembers(weeks, weekStart, di).forEach((m) => { (byWs[m.ws] = byWs[m.ws] || []).push(m.di); });
        Object.keys(byWs).forEach((ws) => {
          const w = weeks[ws];
          const tags = { ...(w.tags || {}) };
          byWs[ws].forEach((d) => { const k = `${d}-${mi}`; if (toFresh) tags[k] = 'fresh'; else delete tags[k]; });
          weeks[ws] = { ...w, tags };
        });
        return true;
      });
    };

    // Clear one day (travel, a skipped day): its meals, marks, servings and tags go; the rest of its
    // batch keeps the shared plan. Planning the day again puts it back in that batch.
    const clearDay = (di) => {
      const { undo } = undoable(() => setWeek((prev) => {
        if (!prev || !prev.days[di]) return prev;
        const days = prev.days.slice();
        days[di] = null;
        const groups = { ...(prev.groups || {}) };
        delete groups[di];
        return { ...prev, days, groups, eaten: ops.dropDayKeys(prev.eaten, [di]), servings: ops.dropDayKeys(prev.servings, [di]), tags: ops.dropDayKeys(prev.tags, [di]) };
      }));
      if (undo) toast(`${fmtDayNum(addDaysIso(weekStart, di))} cleared.`, { kind: 'ok', action: undoAction(undo) });
    };

    return { regenerate, swap, remove, dropShake, toggleEaten, setServing, toggleTag, clearDay };
  }, [setPlans, T, dg, units, overrides, prefs, toast]);
}

export function usePlanActions(weekStart) {
  const actionsFor = usePlanActionsFor();
  return useMemo(() => actionsFor(weekStart), [actionsFor, weekStart]);
}

// Generate: a rolling window from any date, mapped onto the week documents it touches — in whole
// batches (fuel/batches.js). `rangeFor(from, n)` is the real window: n days, run on to the end of
// the last batch they cut into; the band, the Generate button, Clear and the grocery list all use it.
export function useRangeActions() {
  const [plans, setPlans] = usePlansDoc();
  const [settings, patchSettings] = useSettings();
  const T = useTargets();
  const [dg] = useDayGroups();
  const units = useUnits();
  const overrides = useOverrides();
  const prefs = usePrefs();
  const toast = useToast();

  const byWeek = (fromIso, n) => {
    const out = {};
    for (let i = 0; i < n; i++) {
      const iso = addDaysIso(fromIso, i);
      const ws = weekStartOf(iso);
      (out[ws] = out[ws] || []).push(weekdayIndex(iso));
    }
    return out;
  };

  const rangeFor = useCallback((fromIso, n) => wholeRange(units, fromIso, n), [units]);

  // What Generate would do from a date: { range, replaced (planned days that get new meals),
  // kept (days it leaves alone — their batch started earlier and is already planned) }.
  const generatePreview = useCallback((fromIso, n) => {
    const range = wholeRange(units, fromIso, n);
    const { jobs, kept, replaced } = planJobs(plans.weeks, units, windowDates(fromIso, range.n));
    return { range, replaced, kept, any: jobs.length > 0 };
  }, [plans, units]);

  // Fill a list of dates. → { filled: the dates filled, off: how many of them miss the targets, undo }.
  const fillDates = useCallback((dates) => {
    let filled = [];
    const { undo } = undoable(() => setPlans((prev) => {
      const { jobs } = planJobs(prev && prev.weeks, units, dates);
      if (!jobs.length) return prev;
      const r = applyJobs(prev && prev.weeks, jobs, { T, overrides, mealCounts: dg.mealCounts, emptyWeek, gen: Date.now(), prefs });
      filled = r.isos;
      return r.isos.length ? { ...prev, weeks: r.weeks } : prev;
    }));
    const weeks = getDoc('plans', DEFAULT_PLANS).weeks || {};
    const off = filled.filter((iso) => { const w = weeks[weekStartOf(iso)]; const d = w && w.days[weekdayIndex(iso)]; return d && !ops.zoneCheck(d.totals, T).ok; }).length;
    return { filled, off, undo };
  }, [T, dg, units, overrides, prefs, setPlans]);

  // Generate from a date. `exact` fills just those n days (a gap in the list) instead of running on
  // to whole batches; `keepDays` leaves the stepper alone. → false, or the range that was planned.
  const generateRange = useCallback((fromIso, n, { keepDays = false, exact = false } = {}) => {
    if (!T.pctValid) { toast('Your macro split must add up to 100% — fix it in Settings › Targets.', { kind: 'warn' }); return false; }
    if (!allowedRecipes(prefs.food).length) { toast(NO_RECIPES, { kind: 'warn' }); return false; }
    const range = exact ? { from: fromIso, to: addDaysIso(fromIso, n - 1), n, extra: 0, tail: null } : wholeRange(units, fromIso, n);
    const dates = windowDates(fromIso, range.n);
    const { kept } = planJobs(plans.weeks, units, dates);
    const { filled, off, undo } = fillDates(dates);
    if (!filled.length) {
      if (kept.length) toast(`${kept.length === 1 ? 'That day already shares its meals' : 'Those days already share their meals'} with the days before. For new meals, use Regenerate in the ⋯ menu.`, { kind: 'warn' });
      else toast(`${range.n === 1 ? 'That day is' : 'Every day in that range is'} a day off — nothing to plan.`, { kind: 'warn' });
      return false;
    }
    if (!keepDays && n !== settings.planDays) patchSettings({ planDays: n });
    return { ...range, off, undo };
  }, [T, units, plans, prefs, fillDates, settings.planDays, patchSettings, toast]);

  // The rest of one batch, from a date on ("Plan just Tue–Wed").
  const restOfBatch = useCallback((iso) => {
    const unit = ops.unitForDay(units, weekdayIndex(iso));
    return unit ? batchDates(unit, iso).filter((d) => d >= iso) : [];
  }, [units]);
  const planBatch = useCallback((iso) => {
    if (!T.pctValid) { toast('Your macro split must add up to 100% — fix it in Settings › Targets.', { kind: 'warn' }); return []; }
    if (!allowedRecipes(prefs.food).length) { toast(NO_RECIPES, { kind: 'warn' }); return []; }
    const { filled, undo } = fillDates(restOfBatch(iso));
    if (filled.length) toast(`Planned ${fmtDaySpan(filled[0], filled[filled.length - 1])}.`, { kind: 'ok', action: undoAction(undo) });
    return filled;
  }, [T, prefs, toast, fillDates, restOfBatch]);

  // Where a saved plan would land from a date (free days skipped), and how many of those days
  // already hold meals.
  const savedLanding = useCallback((entry, fromIso) => {
    const isos = landing(entry, fromIso, dg.excluded).map((x) => x.iso);
    const taken = isos.filter((iso) => { const w = plans.weeks && plans.weeks[weekStartOf(iso)]; const d = w && w.days[weekdayIndex(iso)]; return d && d.meals.length; }).length;
    return { isos, taken };
  }, [plans, dg]);

  // Load a saved plan onto the calendar from a date. Returns { isos, adjusted }.
  const loadSaved = useCallback((entry, fromIso) => {
    let res = null;
    const { undo } = undoable(() => setPlans((prev) => { res = applySaved(prev, entry, fromIso, { excluded: dg.excluded, T, overrides, emptyWeek }); return res.plans; }));
    return res && { ...res, undo };
  }, [T, dg, overrides, setPlans]);

  // Days in the window that hold meals — days off included, since an older plan can sit on one.
  const filledCount = useCallback((fromIso, n) => {
    let count = 0;
    for (let i = 0; i < n; i++) {
      const iso = addDaysIso(fromIso, i);
      const w = plans.weeks && plans.weeks[weekStartOf(iso)];
      const d = w && w.days[weekdayIndex(iso)];
      if (d && d.meals.length) count++;
    }
    return count;
  }, [plans]);

  // Clear the same window Generate fills: every day in it loses its meals, portions and fresh tags
  // (like clearing each day by hand). A week left with no meals at all is dropped.
  const clearRange = useCallback((fromIso, n) => {
    const byWs = byWeek(fromIso, n);
    return undoable(() => setPlans((prev) => {
      const weeks = { ...((prev && prev.weeks) || {}) };
      Object.keys(byWs).forEach((ws) => {
        const cur = weeks[ws];
        if (!cur) return;
        const gone = byWs[ws].filter((di) => cur.days[di]);
        if (!gone.length) return;
        const days = cur.days.slice();
        const groups = { ...(cur.groups || {}) };
        gone.forEach((di) => { days[di] = null; delete groups[di]; });
        if (days.every((d) => !d)) { delete weeks[ws]; return; }
        weeks[ws] = { ...cur, days, groups, eaten: ops.dropDayKeys(cur.eaten, gone), servings: ops.dropDayKeys(cur.servings, gone), tags: ops.dropDayKeys(cur.tags, gone) };
      });
      return { ...prev, weeks };
    })).undo;
  }, [setPlans]);

  return useMemo(() => ({ rangeFor, generatePreview, generateRange, restOfBatch, planBatch, filledCount, clearRange, savedLanding, loadSaved }),
    [rangeFor, generatePreview, generateRange, restOfBatch, planBatch, filledCount, clearRange, savedLanding, loadSaved]);
}

// ---------- planned days that no longer match ----------
// Planned days from today on, except one that has been started (something checked off): what was
// eaten was eaten. → [{ iso, ws, di, day, week }].
const started = (log, iso) => Object.keys((log.days && log.days[iso]) || {}).length > 0;
function aheadDays(plans, log, today) {
  const out = [];
  Object.keys(plans.weeks || {}).sort().forEach((ws) => ((plans.weeks[ws] && plans.weeks[ws].days) || []).forEach((day, di) => {
    const iso = addDaysIso(ws, di);
    if (day && day.meals.length && iso >= today && !started(log, iso)) out.push({ iso, ws, di, day, week: plans.weeks[ws] });
  }));
  return out;
}

// After the targets change: the coming days still sized for the old ones, and `adjust()` — same
// meals, new amounts. A day built for these very targets is never listed: it is as close as it gets.
export function useOldTargets() {
  const [plans] = usePlansDoc();
  const log = useLog();
  const T = useTargets();
  const today = useToday();
  const overrides = useOverrides();
  const toast = useToast();
  const isos = useMemo(() => (T.pctValid ? aheadDays(plans, log, today)
    .filter((x) => !ops.sameTargets(x.day.targets || x.week.targets, T) && !ops.zoneCheck(x.day.totals, T).ok).map((x) => x.iso) : []), [plans, log, T, today]);
  const adjust = () => {
    const { undo } = undoable(() => { const doc = getDoc('plans', DEFAULT_PLANS); setDoc('plans', { ...doc, weeks: refitDays(doc.weeks, isos, { T, overrides }) }); });
    const weeks = getDoc('plans', DEFAULT_PLANS).weeks;
    const off = isos.filter((iso) => !ops.zoneCheck(weeks[weekStartOf(iso)].days[weekdayIndex(iso)].totals, T).ok).length;
    const n = isos.length;
    toast(`${n} ${n === 1 ? 'day' : 'days'} adjusted to your targets.${off ? ` ${off} can't reach them with these meals — swap one or regenerate.` : ''}`, { kind: off ? 'warn' : 'ok', action: undoAction(undo) });
  };
  return { count: isos.length, adjust };
}

// After the food preferences change: the coming days with something now left out, and `replace()`.
export function useUnwanted() {
  const [plans] = usePlansDoc();
  const log = useLog();
  const [settings] = useSettings();
  const T = useTargets();
  const [dg] = useDayGroups();
  const units = useUnits();
  const overrides = useOverrides();
  const prefs = usePrefs();
  const today = useToday();
  const toast = useToast();
  const { days, names } = useMemo(() => {
    const rules = foodRules({ ...settings.food, maxMinutes: null });
    const found = new Set();
    const bad = (m) => {
      const hits = m.ingredients.filter((i) => rules.names[i.name]).map((i) => i.name);
      if (rules.recipes[m.originalName || m.name]) hits.push(m.name);
      hits.forEach((h) => found.add(h));
      return hits.length > 0;
    };
    return { days: aheadDays(plans, log, today).filter((x) => x.day.meals.filter(bad).length > 0), names: [...found] };
  }, [plans, log, settings.food, today]);
  const replace = () => {
    if (!T.pctValid || !allowedRecipes(prefs.food).length) { toast(NO_RECIPES, { kind: 'warn' }); return; }
    const { undo } = undoable(() => {
      const doc = getDoc('plans', DEFAULT_PLANS);
      const done = new Set();
      const jobs = [];
      days.forEach((x) => { if (done.has(x.iso)) return; const j = regenJob(doc.weeks, units, x.ws, x.di); j.dates = j.dates.filter((d) => d >= today && !started(log, d)); j.dates.forEach((d) => done.add(d)); jobs.push(j); });
      setDoc('plans', { ...doc, weeks: applyJobs(doc.weeks, jobs, { T, overrides, mealCounts: dg.mealCounts, emptyWeek, gen: Date.now(), prefs }).weeks });
    });
    toast(`${days.length} ${days.length === 1 ? 'day has' : 'days have'} new meals.`, { kind: 'ok', action: undoAction(undo) });
  };
  return { count: days.length, names, replace };
}

export { todayIso };
