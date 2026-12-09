import { useMemo, useRef, useState } from 'react';
import { Sheet, Button, Group, Row, IconButton, Empty, useToast } from '../ui/index.jsx';
import { usePlansDoc, useSavedPlans, useSettings, useTargets, useDayGroups, useLog } from './hooks.js';
import { MonthCells, monthOf } from './MonthGrid.jsx';
import { MONTH_LONG, fmtRange, fmtLongDate, plural } from './common.js';
import { parseIso, addDaysIso } from './dates.js';
import { MAX_SAVE_DAYS, savedDays, savedNames, snapshotRange } from './saved.js';

const daysBetween = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 86400000) + 1;
const nameList = (names, max = 3) => (names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} +${names.length - max}`);

// Save plan: pick the days on a small calendar (first day, then last — one day is fine), name them.
// Opens on the dates Generate would fill. Days without meals are left out; saving under a name that
// exists replaces it.
export function SavePlanSheet({ onClose, from, n }) {
  const [plans] = usePlansDoc();
  const log = useLog();
  const [dg] = useDayGroups();
  const T = useTargets();
  const [saved, setSaved] = useSavedPlans();
  const [settings] = useSettings();
  const toast = useToast();
  const [a, setA] = useState(from);
  const [b, setB] = useState(() => addDaysIso(from, Math.max(1, n) - 1));
  const [pending, setPending] = useState(false);
  const [month, setMonth] = useState(() => monthOf(from));
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const input = useRef(null);

  const len = daysBetween(a, b);
  const snap = useMemo(() => snapshotRange(plans, a, len), [plans, a, len]);
  const count = snap.plan.length;
  const names = savedNames(snap);
  const clean = name.trim();
  const replaces = !!clean && saved.some((p) => p.name === clean);
  const shift = (k) => setMonth((m) => { const d = new Date(m.y, m.m + k, 1); return { y: d.getFullYear(), m: d.getMonth() }; });

  // First pick starts a new range (one day); the next pick on or after it sets the last day.
  const pick = (iso) => {
    setErr('');
    if (!pending || iso < a) { setA(iso); setB(iso); setPending(true); return; }
    const cap = addDaysIso(a, MAX_SAVE_DAYS - 1);
    setB(iso > cap ? cap : iso);
    setPending(false);
  };

  const save = () => {
    if (!count) { setErr('Those days have no meals to save.'); return; }
    if (!clean) { setErr('Give it a name first.'); if (input.current) input.current.focus(); return; }
    const t = settings.targets;
    const entry = {
      name: clean, date: new Date().toLocaleDateString(), from: a,
      calories: t.calories, carbPct: t.carbPct, proteinPct: t.proteinPct, fatPct: t.fatPct,
      ...snap,
    };
    setSaved([entry, ...saved.filter((p) => p.name !== clean)]);
    toast(`Saved “${clean}” — ${plural(count, 'day')}.`, { kind: 'ok' });
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title="Save plan" subtitle="Pick the days to keep, then name them" small
      footer={<><Button block onClick={onClose}>Cancel</Button><Button block variant="primary" onClick={save}>Save plan</Button></>}>
      <div className="dpick save-cal">
        <div className="hstack between">
          <IconButton icon="chevronLeft" size="sm" label="Previous month" onClick={() => shift(-1)} />
          <span className="strong" aria-live="polite">{MONTH_LONG[month.m]} {month.y}</span>
          <IconButton icon="chevronRight" size="sm" label="Next month" onClick={() => shift(1)} />
        </div>
        <MonthCells y={month.y} m={month.m} date={a} onSelect={pick} plans={plans} log={log} excluded={dg.excluded} T={T} compact range={{ from: a, to: b }} ends />
        <div className="tiny muted">{pending ? 'Now pick the last day — or keep just this one.' : 'Pick the first day, then the last. A dot marks a planned day.'}</div>
      </div>
      <div className="save-sum">
        <div className="strong">{fmtRange(a, len)}{count > 0 && <span className="save-sum-n"> · {plural(count, 'day')} with meals</span>}</div>
        <div className="small muted">{count ? nameList(names, 4) : 'No meals on these days yet.'}</div>
      </div>
      <div className="stack-xs">
        <label className="small muted" htmlFor="save-plan-name">Name</label>
        <input id="save-plan-name" ref={input} className="input" placeholder="Cut week 1" value={name} autoComplete="off"
          onChange={(e) => { setName(e.target.value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
        {err ? <div className="small" role="alert" style={{ color: 'var(--warn)' }}>{err}</div>
          : replaces ? <div className="small muted">Replaces the saved plan with this name.</div> : null}
      </div>
    </Sheet>
  );
}

// Load plan: the saved plans, each with how many days it holds. Loading starts on the selected day
// (the caller asks first when days would be replaced). Delete asks in place.
export function LoadPlanSheet({ onClose, from, onLoad }) {
  const [saved, setSaved] = useSavedPlans();
  const [askDel, setAskDel] = useState(null);
  const del = (n) => { setSaved(saved.filter((p) => p.name !== n)); setAskDel(null); };

  return (
    <Sheet open onClose={onClose} title="Load plan" subtitle={`Starts ${fmtLongDate(parseIso(from))} — the day selected on the calendar`}>
      {saved.length ? (
        <>
          <Group>
            {saved.map((sp) => {
              const days = savedDays(sp).length;
              return (
                <Row key={sp.name} title={sp.name} sub={`${plural(days, 'day')} · ${nameList(savedNames(sp))}`}
                  trailing={askDel === sp.name ? (
                    <>
                      <Button size="sm" onClick={() => setAskDel(null)}>Keep</Button>
                      <Button size="sm" variant="danger" onClick={() => del(sp.name)}>Delete</Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" onClick={() => onLoad(sp)} disabled={!days}>Load</Button>
                      <IconButton icon="trash" size="sm" label={`Delete ${sp.name}`} onClick={() => setAskDel(sp.name)} />
                    </>
                  )} />
              );
            })}
          </Group>
          <div className="note">A plan goes onto the calendar one day at a time from the start day, skipping your days off. Portions adjust if your targets have changed since you saved it.</div>
        </>
      ) : <Group><Empty icon="bookmark" title="No saved plans yet">Plan some days you like, then choose Save plan from the ⋯ menu to keep them for later.</Empty></Group>}
    </Sheet>
  );
}
