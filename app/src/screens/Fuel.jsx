import { useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { Button, Confirm, Stepper, MenuButton, PageHead, cx, useIsDesktop, useToast } from '../ui/index.jsx';
import PlanView from '../fuel/PlanView.jsx';
import GroceryView from '../fuel/GroceryView.jsx';
import RecipesView from '../fuel/RecipesView.jsx';
import HistoryView from '../fuel/LogView.jsx';
import { SavePlanSheet, LoadPlanSheet } from '../fuel/SavedPlans.jsx';
import { savedDays } from '../fuel/saved.js';
import { useSettings, useRangeActions, undoAction } from '../fuel/hooks.js';
import { foodRules } from '../core/index.js';
import { useSelectedDate } from '../fuel/selection.js';
import { parseIso } from '../fuel/dates.js';
import { fmtRange, fmtDayNum, plural } from '../fuel/common.js';
import * as ops from '../core/planOps.js';

const VIEWS = [
  { value: 'plan', label: 'Plan', path: '/fuel', end: true },
  { value: 'grocery', label: 'Grocery', path: '/fuel/grocery' },
  { value: 'recipes', label: 'Recipes', path: '/fuel/recipes' },
  { value: 'log', label: 'History', path: '/fuel/log' },
];

export default function Fuel() {
  const { view = 'plan' } = useParams();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const [date, setDate] = useSelectedDate();
  const [settings, patchSettings] = useSettings();
  const { rangeFor, generatePreview, generateRange, filledCount, clearRange, savedLanding, loadSaved } = useRangeActions();
  const toast = useToast();
  const [confirm, setConfirm] = useState(null); // { from, replaced, kept, days }
  const [saveOpen, setSaveOpen] = useState(false);
  const [loadOpen, setLoadOpen] = useState(false);
  const [confirmLoad, setConfirmLoad] = useState(null); // { entry, taken, span, one }
  const [confirmClear, setConfirmClear] = useState(false);
  const current = VIEWS.some((v) => v.value === view) ? view : 'plan';
  const n = settings.planDays || 7;
  // Generate and Clear act on the same dates (the band on the calendar): n days from the selected
  // day, run on to the end of the last batch they cut into — days that share meals stay together.
  const eff = rangeFor(date, n);
  const range = fmtRange(date, eff.n);

  // Generate from the selected day. Days that already hold meals are replaced only after a
  // confirmation; a batch that started before the selected day and is already planned is left alone.
  const startGenerate = () => {
    const p = generatePreview(date, n);
    if (p.replaced > 0) { setConfirm({ from: date, replaced: p.replaced, kept: p.kept, days: p.range.n }); return; }
    generate(date);
  };
  const generate = (from) => {
    const r = generateRange(from, n);
    if (!r) return;
    const extra = r.extra > 0 && r.tail ? ` ${plural(r.extra, 'extra day')} to keep ${r.tail.name} together.` : '';
    const off = r.off ? ` ${plural(r.off, 'day')} could not reach your targets: they are hard to meet with your recipes.` : '';
    toast(`Planned ${fmtRange(from, r.n)}.${extra}${off}`, { kind: off ? 'warn' : 'ok', action: undoAction(r.undo) });
  };
  const keptNote = (kept) => (kept && kept.length ? ` ${ops.listText(kept.map(fmtDayNum))} ${kept.length === 1 ? 'keeps its meals — it shares them' : 'keep their meals — they share them'} with the days before.` : '');
  // Load a saved plan from the selected day. Days that already hold meals are replaced only after a
  // confirmation, like Generate.
  const spanOf = (isos) => fmtRange(isos[0], Math.round((parseIso(isos[isos.length - 1]) - parseIso(isos[0])) / 86400000) + 1);
  const doLoad = (entry) => {
    const r = loadSaved(entry, date);
    if (!r || !r.isos.length) return;
    const rules = foodRules({ ...settings.food, maxMinutes: null });
    const unwanted = [...new Set(savedDays(entry).flatMap(({ day }) => day.meals.flatMap((m) => m.ingredients.filter((i) => rules.names[i.name]).map((i) => i.name))))];
    toast(`Loaded “${entry.name}” onto ${spanOf(r.isos)}.${r.adjusted ? ' Portions adjusted to your current targets.' : ''}${unwanted.length ? ` It has food you leave out: ${ops.listText(unwanted)}.` : ''}`, { kind: unwanted.length ? 'warn' : 'ok', action: undoAction(r.undo) });
  };
  const startLoad = (entry) => {
    setLoadOpen(false);
    if (!savedDays(entry).length) { toast('That saved plan has no meals in it.', { kind: 'warn' }); return; }
    const { isos, taken } = savedLanding(entry, date);
    if (!isos.length) { toast('Every day is set as a day off, so there is nowhere to load it.', { kind: 'warn' }); return; }
    if (taken > 0) setConfirmLoad({ entry, taken, span: spanOf(isos), one: isos.length === 1 }); else doLoad(entry);
  };

  const planActions = current === 'plan' && (
    <>
      <Stepper value={n} onChange={(v) => patchSettings({ planDays: v })} min={1} max={28} unit="days" unitOne="day" ariaLabel="Days to plan" />
      <Button variant="primary" size={desktop ? undefined : 'sm'} icon={desktop ? 'refresh' : undefined} onClick={startGenerate}
        title={`Plan ${range}`}>
        {desktop ? `Generate ${range}` : 'Generate'}
      </Button>
      <MenuButton label="More plan actions" title="Plan" items={[
        { label: 'Save plan', icon: 'bookmark', onClick: () => setSaveOpen(true) },
        { label: 'Load plan', icon: 'download', onClick: () => setLoadOpen(true) },
        'sep',
        { label: `Clear ${range}`, icon: 'trash', danger: true, disabled: !filledCount(date, eff.n), onClick: () => setConfirmClear(true) },
      ]} />
    </>
  );

  return (
    <div className={cx('page', desktop && 'wide')}>
      <PageHead title="Fuel" actions={planActions} />
      <nav className="tabs" aria-label="Fuel">
        {VIEWS.map((v) => <NavLink key={v.value} to={v.path} end={v.end} className={() => (current === v.value ? 'on' : '')}>{v.label}</NavLink>)}
      </nav>
      {current === 'plan' && <PlanView n={n} onLoad={() => setLoadOpen(true)} />}
      {current === 'grocery' && <GroceryView />}
      {current === 'recipes' && <RecipesView />}
      {current === 'log' && <HistoryView onOpenDay={(iso) => { setDate(iso); navigate('/'); }} />}
      {saveOpen && <SavePlanSheet onClose={() => setSaveOpen(false)} from={date} n={Math.min(eff.n, 28)} />}
      {loadOpen && <LoadPlanSheet onClose={() => setLoadOpen(false)} from={date} onLoad={startLoad} />}
      <Confirm open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? `Replace ${plural(confirm.replaced, 'planned day')}?` : ''} confirmLabel="Replace"
        onConfirm={() => { if (confirm) generate(confirm.from); }}
        body={confirm ? `${fmtRange(confirm.from, confirm.days)} gets a fresh plan; portions and fresh/batch choices on those days reset.${keptNote(confirm.kept)} Anything already checked off stays in History.` : ''} />
      <Confirm open={!!confirmLoad} onClose={() => setConfirmLoad(null)} title={confirmLoad ? `Replace ${plural(confirmLoad.taken, 'planned day')}?` : ''} confirmLabel="Load plan"
        onConfirm={() => { if (confirmLoad) doLoad(confirmLoad.entry); }}
        body={confirmLoad ? `“${confirmLoad.entry.name}” goes onto ${confirmLoad.span}; portions and fresh/batch choices on ${confirmLoad.one ? 'that day' : 'those days'} reset. Anything already checked off stays in History.` : ''} />
      <Confirm open={confirmClear} onClose={() => setConfirmClear(false)} title={`Clear ${range}?`} confirmLabel={eff.n === 1 ? 'Clear day' : 'Clear days'} danger
        onConfirm={() => { const undo = clearRange(date, eff.n); toast(`${range} cleared.`, { kind: 'ok', action: undoAction(undo) }); }} body={`Every meal and portion on ${eff.n === 1 ? 'that day' : 'those days'} comes off the plan. Anything already checked off stays in History, and Generate can fill ${eff.n === 1 ? 'it' : 'them'} again.`} />
    </div>
  );
}
