import { useState } from 'react';
import { DAYS_NAMES } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { Seg, Stepper, Icon, Button, IconButton, cx, useIsDesktop } from '../ui/index.jsx';
import { useDayGroups, useUnits, useTargets } from './hooks.js';
import { SHORT, plural } from './common.js';

// Week setup — the plan's shape, on the plan screen. Closed, it is one line of plain words
// ("2 meals a day · Mon–Wed share meals, Sun free") with an Edit setup link. Open, it asks three
// things about the whole week — meals a day, how often the meals change, which days are free — and
// draws the week those answers give. Tapping a stretch of that week opens its own days, meals a day
// and cook day — that is how an uneven week is built (Mon–Tue, then Wed–Fri), and "Custom" in the
// second question leads straight to it. A stretch may run over the weekend (Sun–Tue): it is one
// stretch, drawn as one tile. Changes shape what gets generated next; days already planned keep
// their meals.

const { listText, dayRuns, daysText } = ops;

// The setup in one line: meals a day, then which days share meals and which are off.
export function setupSummary(units, excluded) {
  if (!units.length) return { meals: 'Every day is a day off', pattern: 'nothing gets planned' };
  const counts = [...new Set(units.map((u) => u.meals))].sort((a, b) => a - b);
  const meals = counts.length === 1 ? `${plural(counts[0], 'meal')} a day` : `${counts[0]}–${counts[counts.length - 1]} meals a day`;
  const shared = units.filter((u) => u.days.length > 1).map((u) => dayRuns(u.order));
  const parts = [];
  if (shared.length === 1) parts.push(`${listText(shared[0])} share meals`);
  else if (shared.length > 1) {
    parts.push(shared.every((runs) => runs.length === 1) ? `${listText(shared.map((runs) => runs[0]))} each share meals` : `${shared.length} groups of days share meals`);
  } else if (units.length > 1) parts.push('different meals each day');
  if (excluded.length) parts.push(`${listText(dayRuns(excluded))} off`);
  return { meals, pattern: parts.join(', ') };
}

// The bar: runs of neighbouring weekdays that belong to the same stretch (or are off), each with
// the column it starts in. It runs Monday to Sunday — unless a stretch runs over the weekend
// (Sun–Tue): then the bar starts where that stretch starts, so no stretch is drawn in two halves.
function segments(units, excluded) {
  const over = units.find((u) => u.start !== u.lead);
  const first = over ? over.start : 0;
  const keyOf = (d) => (excluded.includes(d) ? 'free' : (ops.unitForDay(units, d) || { key: `d${d}` }).key);
  const out = [];
  for (let k = 0; k < 7; k++) {
    const d = (first + k) % 7;
    const key = keyOf(d);
    const last = out[out.length - 1];
    if (last && last.key === key) last.days.push(d); else out.push({ key, days: [d], col: k + 1 });
  }
  return out.map((s) => ({ ...s, unit: s.key === 'free' ? null : ops.unitForDay(units, s.days[0]) }));
}

const EVERY_LABELS = { 1: 'Day', 2: '2 days', 3: '3 days', 4: '4 days', 7: 'Week' };

// Seven weekday toggles in a row.
function DayToggles({ label, isOn, onToggle }) {
  return (
    <div className="wk-dots" role="group" aria-label={label}>
      {SHORT.map((nm, d) => (
        <button key={d} type="button" className={cx('wk-dot', isOn(d) && 'on')} aria-pressed={isOn(d)} aria-label={DAYS_NAMES[d]} onClick={() => onToggle(d)}>{nm}</button>
      ))}
    </div>
  );
}

// The week the answers give: one tile per stretch of days that share meals (or are free). A planned
// tile opens that stretch's own settings.
function WeekBar({ units, excluded, cookDays, selUnit, onPick, wide }) {
  const mixed = new Set(units.map((u) => u.meals)).size > 1; // then every tile names its number
  return (
    <div className="wk-bar">
      {segments(units, excluded).map((s) => {
        const len = s.days.length;
        const name = len === 1 ? SHORT[s.days[0]] : `${SHORT[s.days[0]]}–${SHORT[s.days[len - 1]]}`;
        const style = { gridColumn: `${s.col} / span ${len}`, padding: len === 1 ? '6px 7px' : undefined };
        if (!s.unit) {
          return <div key={s.days[0]} className="wk-seg free" style={style}><span className="wk-seg-name">{name}</span><span className="wk-seg-sub">Off</span></div>;
        }
        const u = s.unit;
        const shared = u.days.length > 1;
        const cook = ops.cookDayFor(u, cookDays);
        const elsewhere = u.order.filter((d) => !s.days.includes(d)); // the same meals, drawn in another tile
        const what = mixed ? plural(u.meals, 'meal') : shared ? 'Same meals' : 'Own meals';
        let sub;
        if (!wide) sub = len === 1 ? null : mixed ? what : cook != null ? `Cook ${SHORT[cook]}` : what;
        else if (elsewhere.length) sub = `Same as ${daysText(elsewhere)}`;
        else if (len > 1) sub = cook != null ? `${what} · cook ${SHORT[cook]}` : what;
        else sub = mixed ? what : cook != null ? `Cook ${SHORT[cook]}` : what;
        const on = !!selUnit && selUnit.key === u.key;
        const tip = `${shared ? `${daysText(u.order)} share meals` : `${DAYS_NAMES[s.days[0]]} has its own meals`}, ${plural(u.meals, 'meal')} a day${cook != null ? `, cooked on ${DAYS_NAMES[cook]}` : ''}`;
        return (
          <button key={s.days[0]} type="button" className={cx('wk-seg', on && 'sel')} style={style} aria-pressed={on} aria-label={tip} title={tip} onClick={() => onPick(s.days[0])}>
            <span className="wk-seg-name">{name}</span>
            {sub && <span className="wk-seg-sub">{sub}</span>}
          </button>
        );
      })}
    </div>
  );
}

export default function DaysPanel() {
  const [dg, patch] = useDayGroups();
  const units = useUnits();
  const T = useTargets();
  const wide = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(null); // a weekday of the stretch being fine-tuned

  if (!open) {
    const s = setupSummary(units, dg.excluded);
    return (
      <button type="button" className="wk-line" onClick={() => setOpen(true)} title="Week setup: meals a day, days that share meals, days off and cook days">
        <span><b>{s.meals}</b>{s.pattern ? ` · ${s.pattern}` : ''}</span>
        <span className="link">Edit setup</span>
      </button>
    );
  }

  const byNum = (a, b) => a - b;
  const isFree = (d) => dg.excluded.includes(d);
  const clamp = (v) => Math.max(ops.MIN_MEALS, Math.min(ops.MAX_MEALS, v));
  const every = ops.everyOf(dg);
  const selUnit = sel != null && !isFree(sel) ? ops.unitForDay(units, sel) : null;

  // The week's number is the one most days have; a stretch can have its own.
  const tally = {};
  units.forEach((u) => { tally[u.meals] = (tally[u.meals] || 0) + u.days.length; });
  const weekMeals = Object.keys(tally).map(Number).sort((a, b) => tally[b] - tally[a] || a - b)[0] || ops.mealCountFor(dg.mealCounts, 0);

  const others = units.filter((u) => u.meals !== weekMeals); // stretches with their own number

  const withoutDay = (groups, d) => groups.map((g) => g.filter((x) => x !== d)).filter((g) => g.length > 1);
  const allDays = (n) => { const out = {}; for (let d = 0; d < 7; d++) out[d] = n; return out; };
  // Every change of shape goes through here: one meal count per shared stretch, and a picked cook day
  // stays only where the days did not change (`keep` carries the edited stretch's own pick along).
  const reshape = (groups, excluded, extra = {}, keep = null) => {
    const mealCounts = ops.normalizedCounts(groups, extra.mealCounts || dg.mealCounts);
    const after = ops.planningUnits(groups, excluded, mealCounts);
    const cookDays = ops.carryCookDays(dg.cookDays, units, after);
    if (keep && keep.value != null && keep.value !== '') {
      const u = ops.unitForDay(after, keep.day);
      if (u) cookDays[u.lead] = keep.value;
    }
    patch({ ...extra, groups, excluded, mealCounts, cookDays });
  };

  // The three answers.
  const setWeekMeals = (v) => patch({ mealCounts: allDays(clamp(v)) });
  const setEvery = (n) => { setSel(null); reshape(ops.patternGroups(n, dg.excluded), dg.excluded, { every: n, mealCounts: allDays(weekMeals) }); };
  const toggleFree = (d) => {
    const excluded = isFree(d) ? dg.excluded.filter((x) => x !== d) : [...dg.excluded, d].sort(byNum);
    if (sel === d) setSel(null);
    // While the week follows one rhythm it keeps following it; a mixed week only loses or gains the day.
    if (every != null) reshape(ops.patternGroups(every, excluded), excluded, { every });
    else reshape(withoutDay(dg.groups, d), excluded);
  };

  // One stretch's own settings.
  const setStretchMeals = (unit, v) => {
    const mealCounts = { ...dg.mealCounts };
    unit.days.forEach((x) => { mealCounts[x] = clamp(v); });
    patch({ mealCounts });
  };
  const setCook = (unit, v) => {
    const cookDays = { ...dg.cookDays };
    const pick = v === '' ? null : Number(v);
    if (pick === ops.autoCookDay(unit)) delete cookDays[unit.lead]; // back to the suggestion
    else cookDays[unit.lead] = pick == null ? ops.NO_COOK_DAY : pick;
    patch({ cookDays });
  };
  const toggleInStretch = (unit, d) => {
    const inIt = unit.days.includes(d);
    if (inIt && unit.days.length === 1) return; // a stretch keeps at least one day
    const stay = inIt ? unit.days.filter((x) => x !== d) : unit.days;
    let groups = withoutDay(dg.groups, d);
    const mealCounts = { ...dg.mealCounts };
    if (!inIt) {
      const gi = groups.findIndex((g) => g.includes(unit.lead));
      groups = gi !== -1 ? groups.map((g, i) => (i === gi ? [...g, d].sort(byNum) : g)) : [...groups, [unit.lead, d].sort(byNum)];
      [...unit.days, d].forEach((x) => { mealCounts[x] = unit.meals; }); // the newcomer takes the stretch's number
    }
    if (inIt && sel === d) setSel(stay[0]);
    reshape(groups, dg.excluded.filter((x) => x !== d), { mealCounts }, { day: stay[0], value: dg.cookDays[unit.lead] });
  };

  const strained = ops.strainedUnits(units, T.calories);
  let strainText = null;
  if (strained.length) {
    const per = Math.round(T.calories / strained[0].meals);
    const tail = `${per > ops.DAY_STRAIN.high ? 'is a lot for one sitting' : 'is very little'} — these days may land off target.`;
    strainText = strained.length === units.length ? `About ${per} kcal a meal ${tail}` : `${daysText(strained.flatMap((u) => u.days).sort(byNum))}: about ${per} kcal a meal ${tail}`;
  }

  const everyOptions = [...ops.EVERY_CHOICES.map((n) => ({ value: n, label: EVERY_LABELS[n] })), { value: 'custom', label: 'Custom', title: 'Combine the days yourself' }];
  // Custom keeps the week as it is and opens the first stretch, so the days to combine are on screen.
  const goCustom = () => {
    if (dg.every !== 'custom') patch({ every: 'custom' });
    if (!selUnit && units.length) setSel(units[0].lead);
  };
  const cookNow = selUnit ? ops.cookDayFor(selUnit, dg.cookDays) : null;

  return (
    <div className="wk wk-open group pad">
      <div className="section-head" style={{ alignItems: 'center' }}>
        <h2 className="eyebrow" style={{ margin: 0 }}>Week setup</h2>
        <Button size="sm" variant="plain" onClick={() => { setOpen(false); setSel(null); }}>Done</Button>
      </div>

      <div className="wk-fields">
        <div className="wk-field inline">
          <span className="wk-label">Meals a day</span>
          <Stepper value={weekMeals} onChange={setWeekMeals} min={ops.MIN_MEALS} max={ops.MAX_MEALS} unit="meals" unitOne="meal" ariaLabel="Meals a day" />
        </div>
        <div className="wk-field">
          <span className="wk-label">New meals every</span>
          <Seg className="wk-every" block={!wide} label="New meals every" value={every == null ? 'custom' : every} onChange={(v) => (v === 'custom' ? goCustom() : setEvery(v))} options={everyOptions} />
        </div>
        <div className="wk-field">
          <span className="wk-label">Days off</span>
          <DayToggles label="Days off" isOn={isFree} onToggle={toggleFree} />
        </div>
      </div>

      {every === 7 && <div className="note">Cooked food keeps 3 to 4 days in the fridge. Cook day tells you which portions to freeze.</div>}
      {strainText && <div className="callout warn"><Icon name="alert" size={16} style={{ color: 'var(--warn)' }} />{strainText}</div>}

      <div className="wk-field">
        <span className="wk-label">Your week{!selUnit && units.length > 0 && <span className="wk-hint">Tap a day to combine it with others</span>}</span>
        <WeekBar units={units} excluded={dg.excluded} cookDays={dg.cookDays} selUnit={selUnit} wide={wide}
          onPick={(d) => setSel(selUnit && selUnit.days.includes(d) ? null : d)} />
        {others.length > 0 && <span className="small muted">{others.map((u, i) => `${i ? u.meals : plural(u.meals, 'meal')}${i ? '' : ' a day'} on ${daysText(u.order)}`).join(', ')}.</span>}
      </div>

      {selUnit && (
        <div className="wk-more" role="group" aria-label={`${daysText(selUnit.order)} only`}>
          <div className="hstack between" style={{ gap: 12 }}>
            <div className="stack-xs">
              <span className="strong">{selUnit.days.length > 1 ? daysText(selUnit.order) : DAYS_NAMES[selUnit.days[0]]}</span>
              <span className="small muted">{selUnit.days.length > 1 ? 'These days share the same meals' : 'Has its own meals — pick the days to share them with'}</span>
            </div>
            <IconButton icon="x" size="sm" label="Close" onClick={() => setSel(null)} />
          </div>
          <div className="wk-fields">
            <div className="wk-field">
              <span className="wk-label">Days that share these meals</span>
              <DayToggles label="Days that share these meals" isOn={(d) => selUnit.days.includes(d)} onToggle={(d) => toggleInStretch(selUnit, d)} />
            </div>
            <div className="wk-field inline">
              <span className="wk-label">Meals a day</span>
              <Stepper value={selUnit.meals} onChange={(v) => setStretchMeals(selUnit, v)} min={ops.MIN_MEALS} max={ops.MAX_MEALS} unit="meals" unitOne="meal" ariaLabel={`Meals a day, ${daysText(selUnit.order)}`} />
            </div>
            <div className="wk-field inline">
              <span className="wk-label">Cook day</span>
              <select className="input sm" style={{ width: 150 }} value={cookNow == null ? '' : String(cookNow)} onChange={(e) => setCook(selUnit, e.target.value)} aria-label={`Cook day for ${daysText(selUnit.order)}`}>
                <option value="">No cook day</option>
                {DAYS_NAMES.map((nm, i) => <option key={i} value={i}>{nm}</option>)}
              </select>
            </div>
          </div>
        </div>
      )}

      <div className="note" style={{ padding: 0 }}>Changes apply to the next plan you generate.</div>
    </div>
  );
}
