import { useState } from 'react';
import { DAYS_NAMES } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { Chip, Stepper, Icon, Button, cx } from '../ui/index.jsx';
import { useDayGroups, useUnits, useTargets } from './hooks.js';
import { SHORT, plural } from './common.js';

// Week setup — the plan's shape, on the plan screen: which days share meals (cook once, eat on
// each), meals a day, the cook day for each group, free days. Closed, it is one line of plain
// words ("2 meals a day · Mon–Wed share meals, Sun free") with an Edit setup link; open, a
// 7-column bar and a day picker with the choices for the picked day underneath. Changes shape what
// gets generated next; days already planned keep their meals.

const listText = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
// Weekdays as runs: [0,1,2] → ["Mon–Wed"], [0,2] → ["Mon", "Wed"].
function dayRuns(days) {
  const runs = [];
  days.slice().sort((a, b) => a - b).forEach((d) => {
    const r = runs[runs.length - 1];
    if (r && d === r[r.length - 1] + 1) r.push(d); else runs.push([d]);
  });
  return runs.map((r) => (r.length === 1 ? SHORT[r[0]] : `${SHORT[r[0]]}–${SHORT[r[r.length - 1]]}`));
}

// The setup in one line: meals a day, then which days share meals and which are free.
export function setupSummary(units, excluded) {
  if (!units.length) return { meals: 'Every day is free', pattern: 'nothing gets planned' };
  const counts = [...new Set(units.map((u) => u.meals))].sort((a, b) => a - b);
  const meals = counts.length === 1 ? `${plural(counts[0], 'meal')} a day` : `${counts[0]}–${counts[counts.length - 1]} meals a day`;
  const shared = units.filter((u) => u.days.length > 1).map((u) => dayRuns(u.days));
  const parts = [];
  if (shared.length === 1) parts.push(`${listText(shared[0])} share meals`);
  else if (shared.length > 1) {
    parts.push(shared.every((runs) => runs.length === 1) ? `${listText(shared.map((runs) => runs[0]))} each share meals` : `${shared.length} groups of days share meals`);
  } else if (units.length > 1) parts.push('different meals each day');
  if (excluded.length) parts.push(`${listText(dayRuns(excluded))} free`);
  return { meals, pattern: parts.join(', ') };
}

// Runs of consecutive weekdays that belong to the same unit (or are free), for the bar.
function segments(units, excluded) {
  const keyOf = (d) => (excluded.includes(d) ? 'free' : (ops.unitForDay(units, d) || { key: `d${d}` }).key);
  const out = [];
  for (let d = 0; d < 7; d++) {
    const k = keyOf(d);
    const last = out[out.length - 1];
    if (last && last.key === k) last.days.push(d); else out.push({ key: k, days: [d] });
  }
  return out.map((s) => ({ ...s, unit: s.key === 'free' ? null : ops.unitForDay(units, s.days[0]) }));
}

function Bar({ units, excluded, cookDays, pick }) {
  const segs = segments(units, excluded);
  return (
    <div className="wk-bar">
      {segs.map((s) => {
        const len = s.days.length;
        const name = len === 1 ? SHORT[s.days[0]] : `${SHORT[s.days[0]]}–${SHORT[s.days[len - 1]]}`;
        const cook = s.unit ? cookDays[s.unit.lead] : null;
        const hasCook = cook != null && cook !== '';
        const sel = pick != null && s.days.includes(pick);
        return (
          <div key={s.days[0]} className={cx('wk-seg', !s.unit && 'free', sel && 'sel')} style={{ gridColumn: `${s.days[0] + 1} / span ${len}`, padding: len === 1 ? '6px 7px' : undefined }}
            title={s.unit ? `${s.unit.days.length > 1 ? `${s.unit.name} share meals` : `${name} has its own plan`} · ${s.unit.meals} meals a day${hasCook ? ` · cooked on ${DAYS_NAMES[cook]}` : ''}` : `${name} free`}>
            <span className="wk-seg-name">{name}</span>
            {s.unit ? (
              <span className="wk-seg-sub" style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                <Icon name="fuel" size={12} stroke={2} /><span className="num" style={{ fontSize: 13, color: 'var(--fg2)' }}>{s.unit.meals}</span>
                {hasCook && len > 1 && <><span style={{ margin: '0 2px' }}>·</span><Icon name="pot" size={12} stroke={2} /><span>{SHORT[cook]}</span></>}
              </span>
            ) : <span className="wk-seg-sub">free</span>}
          </div>
        );
      })}
    </div>
  );
}

export default function DaysPanel() {
  const [dg, patch] = useDayGroups();
  const units = useUnits();
  const T = useTargets();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const byNum = (a, b) => a - b;
  const cookOf = (u) => (dg.cookDays[u.lead] != null && dg.cookDays[u.lead] !== '' ? Number(dg.cookDays[u.lead]) : null);

  const withoutDay = (groups, d) => groups.map((g) => g.filter((x) => x !== d)).filter((g) => g.length > 1);
  const setOwn = (d) => patch({ groups: withoutDay(dg.groups, d), excluded: dg.excluded.filter((x) => x !== d) });
  const setFree = (d) => patch({ groups: withoutDay(dg.groups, d), excluded: [...dg.excluded.filter((x) => x !== d), d].sort(byNum) });
  const join = (d, unit) => {
    let groups = withoutDay(dg.groups, d);
    const gi = groups.findIndex((g) => g.includes(unit.lead));
    groups = gi !== -1 ? groups.map((g, i) => (i === gi ? [...g, d].sort(byNum) : g)) : [...groups, [unit.lead, d].sort(byNum)];
    patch({ groups, excluded: dg.excluded.filter((x) => x !== d), mealCounts: ops.normalizedCounts(groups, dg.mealCounts) });
  };
  const setMeals = (unit, val) => {
    const v = Math.max(ops.MIN_MEALS, Math.min(ops.MAX_MEALS, val));
    const next = { ...dg.mealCounts };
    unit.days.forEach((x) => { next[x] = v; });
    patch({ mealCounts: next });
  };
  const setCook = (unit, v) => {
    const cookDays = { ...dg.cookDays };
    if (v === '') delete cookDays[unit.lead]; else cookDays[unit.lead] = Number(v);
    patch({ cookDays });
  };

  if (!open) {
    const s = setupSummary(units, dg.excluded);
    return (
      <button type="button" className="wk-line" onClick={() => setOpen(true)} title="Week setup: meals a day, days that share meals, free days and cook days">
        <span><b>{s.meals}</b>{s.pattern ? ` · ${s.pattern}` : ''}</span>
        <span className="link">Edit setup</span>
      </button>
    );
  }

  const pickFree = dg.excluded.includes(pick);
  const pickUnit = !pickFree ? ops.unitForDay(units, pick) : null;
  const strained = pickUnit ? ops.strainedUnits([pickUnit], T.calories).length > 0 : false;
  const shared = pickUnit && pickUnit.days.length > 1;

  return (
    <div className="wk wk-open group pad" style={{ gap: 12 }}>
      <div className="section-head" style={{ alignItems: 'center' }}>
        <h2 className="eyebrow" style={{ margin: 0 }}>Week setup</h2>
        <Button size="sm" variant="plain" onClick={() => setOpen(false)}>Done</Button>
      </div>
      <div className="wk-days" role="tablist" aria-label="Pick a day">
        {[0, 1, 2, 3, 4, 5, 6].map((d) => (
          <button key={d} type="button" role="tab" aria-selected={pick === d} className={cx('wk-day', pick === d && 'on')} onClick={() => setPick(d)}>{SHORT[d]}</button>
        ))}
      </div>
      <Bar units={units} excluded={dg.excluded} cookDays={dg.cookDays} pick={pick} />
      <div className="wk-edit">
        <div className="stack-sm">
          <div className="strong" style={{ fontSize: 16 }}>{DAYS_NAMES[pick]}</div>
          <div className="small muted">Shares meals with</div>
          <div className="hstack-sm wrap">
            <Chip on={!pickFree && !shared} onClick={() => setOwn(pick)}>No other day</Chip>
            {units.filter((u) => u.days.length > 1 && u.days.includes(pick)).map((u) => <Chip key={u.key} on>{u.name}</Chip>)}
            {units.filter((u) => !u.days.includes(pick)).map((u) => <Chip key={u.key} onClick={() => join(pick, u)}>{u.name}</Chip>)}
            <Chip on={pickFree} onClick={() => setFree(pick)}>Free day</Chip>
          </div>
        </div>
        {pickUnit && (
          <>
            <div className="wk-opt">
              <div className="stack-xs"><span className="strong">Meals a day</span>{shared && <span className="small muted">For {pickUnit.name}</span>}</div>
              <Stepper value={pickUnit.meals} onChange={(v) => setMeals(pickUnit, v)} min={ops.MIN_MEALS} max={ops.MAX_MEALS} unit="meals" unitOne="meal" ariaLabel="Meals a day" />
            </div>
            <div className="wk-opt">
              <div className="stack-xs"><span className="strong">Cook day</span><span className="small muted">When you batch-cook {shared ? `${pickUnit.name}'s` : `${DAYS_NAMES[pick]}'s`} meals</span></div>
              <select className="input sm" style={{ width: 140 }} value={cookOf(pickUnit) ?? ''} onChange={(e) => setCook(pickUnit, e.target.value)} aria-label={`Cook day for ${pickUnit.name}`}>
                <option value="">None</option>
                {DAYS_NAMES.map((nm, i) => <option key={i} value={i}>{nm}</option>)}
              </select>
            </div>
          </>
        )}
        {strained && <div className="callout warn"><Icon name="alert" size={16} style={{ color: 'var(--warn)' }} />About {Math.round(T.calories / pickUnit.meals)} kcal a meal is a lot for one sitting — these days may land off target.</div>}
        <div className="note" style={{ padding: 0 }}>Days that share meals get the same plan, so you cook once. Changes apply to the next plan you generate.</div>
      </div>
    </div>
  );
}
