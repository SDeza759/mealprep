import { useState } from 'react';
import { Sheet, Button, Group, Row, IconButton, Empty, useToast } from '../ui/index.jsx';
import { useWeekPlan, useSavedPlans, useSettings, useTargets, emptyWeek } from './hooks.js';
import { densify } from '../core/planOps.js';
import { fmtDayDate } from './common.js';
import { parseIso, addDaysIso } from './dates.js';

// Saved plans: snapshot a calendar week under a name, load one back into a week later. Loading
// restores the plan's targets too, so the week re-solves against what it was built for.
export default function SavedPlans({ open, onClose, weekStart }) {
  const [planDoc, setPlanDoc] = useWeekPlan(weekStart);
  const [saved, setSaved] = useSavedPlans();
  const [settings, patch] = useSettings();
  const T = useTargets();
  const toast = useToast();
  const [name, setName] = useState('');
  const weekName = `${fmtDayDate(parseIso(weekStart))} – ${fmtDayDate(parseIso(addDaysIso(weekStart, 6)))}`;
  const hasMeals = !!planDoc && planDoc.days.some((d) => d && d.meals.length);

  const save = () => {
    const n = name.trim();
    if (!hasMeals || !n) return;
    const entry = {
      name: n, date: new Date().toLocaleDateString(),
      calories: settings.targets.calories, carbPct: settings.targets.carbPct, proteinPct: settings.targets.proteinPct, fatPct: settings.targets.fatPct,
      plan: planDoc.days, planGroups: planDoc.groups, tags: planDoc.tags, weekStart: planDoc.weekStart,
    };
    setSaved([entry, ...saved.filter((p) => p.name !== n)]);
    setName('');
    toast(`Saved “${n}”.`, { kind: 'ok' });
  };
  const load = (entry) => {
    patch({ targets: { calories: entry.calories, carbPct: entry.carbPct, proteinPct: entry.proteinPct, fatPct: entry.fatPct } });
    setPlanDoc(emptyWeek(weekStart, T, { days: densify(entry.plan || []), groups: entry.planGroups || {}, tags: entry.tags || {} }));
    toast(`Loaded “${entry.name}” into ${weekName}.`, { kind: 'ok' });
    onClose();
  };
  const del = (n) => setSaved(saved.filter((p) => p.name !== n));

  return (
    <Sheet open={open} onClose={onClose} title="Saved plans" subtitle={`Save the week of ${weekName}, or load a saved one into it`}>
      <div className="section">
        <div className="section-head"><span className="eyebrow">Save this week</span></div>
        {hasMeals ? (
          <div className="hstack-sm">
            <input className="input" placeholder="Name it — e.g. “Cut week 1”" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
            <Button variant="primary" onClick={save} disabled={!name.trim()}>Save</Button>
          </div>
        ) : <div className="small muted">Nothing planned in {weekName} yet.</div>}
      </div>
      <div className="section">
        <div className="section-head"><span className="eyebrow">Saved</span></div>
        {saved.length ? (
          <Group>
            {saved.map((sp) => (
              <Row key={sp.name} title={sp.name} sub={`${sp.calories} kcal · ${sp.carbPct}/${sp.proteinPct}/${sp.fatPct} C/P/F · saved ${sp.date}`}
                trailing={(
                  <>
                    <Button size="sm" onClick={() => load(sp)}>Load</Button>
                    <IconButton icon="trash" size="sm" label={`Delete ${sp.name}`} onClick={() => del(sp.name)} />
                  </>
                )} />
            ))}
          </Group>
        ) : <Group><Empty icon="bookmark" title="No saved plans">Save a week you liked to reuse it later. Loading one replaces the week it goes into.</Empty></Group>}
      </div>
    </Sheet>
  );
}
