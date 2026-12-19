// React bindings for settings, day groups, the per-week plans and their actions.
import { useCallback, useMemo } from 'react';
import { useDoc, getDoc, setDoc } from '../store/store.js';
import { DEFAULT_SETTINGS, DEFAULT_DAYGROUPS, DEFAULT_MAP, DEFAULT_LIST, DEFAULT_STATS, DEFAULT_PLANS, DEFAULT_LOG } from '../store/defaults.js';
import { useToast } from '../ui/index.jsx';
import * as ops from '../core/planOps.js';
import { todayIso, addDaysIso, weekStartOf, weekdayIndex } from './dates.js';
import { slotEntry, toggleEntry } from './log.js';
import { landing, applySaved } from './saved.js';
import { wholeRange, windowDates, batchDates, planJobs, regenJob, applyJobs } from './batches.js';

export { isoDate, mondayOf, todayIndex } from './dates.js';

export function useSettings() {
  const [doc, set] = useDoc('settings', DEFAULT_SETTINGS);
  const settings = useMemo(() => ({
    ...DEFAULT_SETTINGS, ...doc,
    targets: { ...DEFAULT_SETTINGS.targets, ...(doc.targets || {}) },
    notifications: { ...DEFAULT_SETTINGS.notifications, ...(doc.notifications || {}) },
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
    // `possible` false = proven: no amounts put these meals on target, so say that instead of
    // leaving the user to wonder whether a better split exists.
    const warnZone = (zone, context, possible = true) => {
      if (zone.ok) return;
      if (!possible) toast(`These meals can't hit your targets together — this is as close as they get: ${ops.zoneText(zone)}. Swap one of them or regenerate the day.`, { kind: 'warn' });
      else toast(`${context} the day is off target — ${ops.zoneText(zone)}. Try another swap or regenerate it.`, { kind: 'warn' });
    };

    // New meals for the batch this day belongs to — the days that share its plan, no others.
    const regenerate = (di) => {
      if (!T.pctValid) { toast('Your macro split must add up to 100% — fix it in Settings › Targets.', { kind: 'warn' }); return; }
      edit((weeks) => {
        const job = regenJob(weeks, units, weekStart, di);
        const r = applyJobs(weeks, [job], { T, overrides, mealCounts: dg.mealCounts, emptyWeek, gen: Date.now() });
        if (!r.isos.length) return false;
        Object.keys(r.weeks).forEach((ws) => { weeks[ws] = r.weeks[ws]; });
        return true;
      });
    };

    const swap = (di, mi, recipe, isAdd = false) => {
      let zone = null, possible = true;
      edit((weeks) => {
        const base = weeks[weekStart] || emptyWeek(weekStart, T);
        const others = elsewhere(weeks, di);
        const r = ops.swapMeal({ days: base.days, planGroups: base.groups, di, mi, recipe, T, overrides, isAdd });
        zone = r.zone; possible = r.possible;
        weeks[weekStart] = { ...base, days: r.days };
        mirror(weeks, others, r.days[di]);
      });
      if (zone) warnZone(zone, isAdd ? 'After adding a meal' : 'After the swap', possible);
    };

    const remove = (di, mi) => {
      let result = null;
      edit((weeks) => {
        const prev = weeks[weekStart];
        if (!prev) return false;
        const others = elsewhere(weeks, di);
        const r = ops.removeMeal({ days: prev.days, planGroups: prev.groups, di, mi, T, overrides });
        if (!r) return false;
        result = r;
        weeks[weekStart] = { ...prev, days: r.days, eaten: ops.dropDayKeys(prev.eaten, r.members), servings: ops.dropDayKeys(prev.servings, r.members), tags: ops.dropDayKeys(prev.tags, r.members) };
        mirror(weeks, others, r.days[di], true);
        return true;
      });
      if (result && !result.isEmpty) warnZone(result.zone, 'After removing a meal', result.possible);
    };

    const dropShake = (di) => {
      let result = null;
      edit((weeks) => {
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
      });
      if (result && !result.zone.ok) toast(`Shake removed. The day is now off target — ${ops.zoneText(result.zone)}. Regenerating brings the shake back.`, { kind: 'warn' });
    };

    // Eaten checks go to the log as a snapshot of the meal, keyed by date + recipe — not onto the
    // plan — so editing the plan later never changes what was eaten. Slot meals.length = the shake.
    const toggleEaten = (di, mi) => {
      const week = (getDoc('plans', DEFAULT_PLANS).weeks || {})[weekStart];
      const e = slotEntry(week && week.days && week.days[di], mi);
      if (!e) return;
      setDoc('log', toggleEntry(getDoc('log', DEFAULT_LOG), addDaysIso(weekStart, di), e.key, e.snap));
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
      setWeek((prev) => {
        if (!prev || !prev.days[di]) return prev;
        const days = prev.days.slice();
        days[di] = null;
        const groups = { ...(prev.groups || {}) };
        delete groups[di];
        return { ...prev, days, groups, eaten: ops.dropDayKeys(prev.eaten, [di]), servings: ops.dropDayKeys(prev.servings, [di]), tags: ops.dropDayKeys(prev.tags, [di]) };
      });
    };

    return { regenerate, swap, remove, dropShake, toggleEaten, setServing, toggleTag, clearDay };
  }, [setPlans, T, dg, units, overrides, toast]);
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

  // Fill a list of dates. → the dates filled ([] when there was nothing to do).
  const fillDates = useCallback((dates) => {
    let filled = [];
    setPlans((prev) => {
      const { jobs } = planJobs(prev && prev.weeks, units, dates);
      if (!jobs.length) return prev;
      const r = applyJobs(prev && prev.weeks, jobs, { T, overrides, mealCounts: dg.mealCounts, emptyWeek, gen: Date.now() });
      filled = r.isos;
      return r.isos.length ? { ...prev, weeks: r.weeks } : prev;
    });
    return filled;
  }, [T, dg, units, overrides, setPlans]);

  // Generate from a date. `exact` fills just those n days (a gap in the list) instead of running on
  // to whole batches; `keepDays` leaves the stepper alone. → false, or the range that was planned.
  const generateRange = useCallback((fromIso, n, { keepDays = false, exact = false } = {}) => {
    if (!T.pctValid) { toast('Your macro split must add up to 100% — fix it in Settings › Targets.', { kind: 'warn' }); return false; }
    const range = exact ? { from: fromIso, to: addDaysIso(fromIso, n - 1), n, extra: 0, tail: null } : wholeRange(units, fromIso, n);
    const dates = windowDates(fromIso, range.n);
    const { kept } = planJobs(plans.weeks, units, dates);
    const filled = fillDates(dates);
    if (!filled.length) {
      if (kept.length) toast(`${kept.length === 1 ? 'That day already shares its meals' : 'Those days already share their meals'} with the days before. For new meals, use Regenerate in the ⋯ menu.`, { kind: 'warn' });
      else toast(`${range.n === 1 ? 'That day is' : 'Every day in that range is'} a day off — nothing to plan.`, { kind: 'warn' });
      return false;
    }
    if (!keepDays && n !== settings.planDays) patchSettings({ planDays: n });
    return range;
  }, [T, units, plans, fillDates, settings.planDays, patchSettings, toast]);

  // The rest of one batch, from a date on ("Plan just Tue–Wed").
  const restOfBatch = useCallback((iso) => {
    const unit = ops.unitForDay(units, weekdayIndex(iso));
    return unit ? batchDates(unit, iso).filter((d) => d >= iso) : [];
  }, [units]);
  const planBatch = useCallback((iso) => {
    if (!T.pctValid) { toast('Your macro split must add up to 100% — fix it in Settings › Targets.', { kind: 'warn' }); return []; }
    return fillDates(restOfBatch(iso));
  }, [T, toast, fillDates, restOfBatch]);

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
    setPlans((prev) => { res = applySaved(prev, entry, fromIso, { excluded: dg.excluded, T, overrides, emptyWeek }); return res.plans; });
    return res;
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
    setPlans((prev) => {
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
    });
  }, [setPlans]);

  return useMemo(() => ({ rangeFor, generatePreview, generateRange, restOfBatch, planBatch, filledCount, clearRange, savedLanding, loadSaved }),
    [rangeFor, generatePreview, generateRange, restOfBatch, planBatch, filledCount, clearRange, savedLanding, loadSaved]);
}

export { todayIso };
