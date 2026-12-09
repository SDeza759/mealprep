import { useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { Button, Confirm, Stepper, MenuButton, PageHead, cx, useIsDesktop, useToast } from '../ui/index.jsx';
import PlanView from '../fuel/PlanView.jsx';
import GroceryView from '../fuel/GroceryView.jsx';
import RecipesView from '../fuel/RecipesView.jsx';
import HistoryView from '../fuel/LogView.jsx';
import { SavePlanSheet, LoadPlanSheet } from '../fuel/SavedPlans.jsx';
import { savedDays } from '../fuel/saved.js';
import { useSettings, useRangeActions } from '../fuel/hooks.js';
import { useSelectedDate } from '../fuel/selection.js';
import { parseIso } from '../fuel/dates.js';
import { fmtRange, plural } from '../fuel/common.js';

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
  const { generateRange, plannedCount, filledCount, clearRange, savedLanding, loadSaved } = useRangeActions();
  const toast = useToast();
  const [confirm, setConfirm] = useState(null); // { from, planned }
  const [saveOpen, setSaveOpen] = useState(false);
  const [loadOpen, setLoadOpen] = useState(false);
  const [confirmLoad, setConfirmLoad] = useState(null); // { entry, taken, span, one }
  const [confirmClear, setConfirmClear] = useState(false);
  const current = VIEWS.some((v) => v.value === view) ? view : 'plan';
  const n = settings.planDays || 7;
  // Generate and Clear act on the same dates: n days from the selected day (the band on the calendar).
  const range = fmtRange(date, n);

  // Generate n days from the selected day. Days that already hold meals are replaced only after
  // a confirmation.
  const startGenerate = () => {
    const planned = plannedCount(date, n);
    if (planned > 0) { setConfirm({ from: date, planned }); return; }
    generate(date);
  };
  const generate = (from) => { if (generateRange(from, n)) toast(`Planned ${fmtRange(from, n)}.`, { kind: 'ok' }); };
  // Load a saved plan from the selected day. Days that already hold meals are replaced only after a
  // confirmation, like Generate.
  const spanOf = (isos) => fmtRange(isos[0], Math.round((parseIso(isos[isos.length - 1]) - parseIso(isos[0])) / 86400000) + 1);
  const doLoad = (entry) => {
    const r = loadSaved(entry, date);
    if (r && r.isos.length) toast(`Loaded “${entry.name}” onto ${spanOf(r.isos)}.${r.adjusted ? ' Portions adjusted to your current targets.' : ''}`, { kind: 'ok' });
  };
  const startLoad = (entry) => {
    setLoadOpen(false);
    if (!savedDays(entry).length) { toast('That saved plan has no meals in it.', { kind: 'warn' }); return; }
    const { isos, taken } = savedLanding(entry, date);
    if (!isos.length) { toast('Every day is set as a free day, so there is nowhere to load it.', { kind: 'warn' }); return; }
    if (taken > 0) setConfirmLoad({ entry, taken, span: spanOf(isos), one: isos.length === 1 }); else doLoad(entry);
  };

  const planActions = current === 'plan' && (
    <>
      <Stepper value={n} onChange={(v) => patchSettings({ planDays: v })} min={1} max={28} unit="days" unitOne="day" ariaLabel="Days to plan" />
      <Button variant="primary" size={desktop ? undefined : 'sm'} icon={desktop ? 'refresh' : undefined} onClick={startGenerate}
        title={`Plan ${fmtRange(date, n)}`}>
        {desktop ? `Generate ${fmtRange(date, n)}` : 'Generate'}
      </Button>
      <MenuButton label="More plan actions" title="Plan" items={[
        { label: 'Save plan', icon: 'bookmark', onClick: () => setSaveOpen(true) },
        { label: 'Load plan', icon: 'download', onClick: () => setLoadOpen(true) },
        'sep',
        { label: `Clear ${range}`, icon: 'trash', danger: true, disabled: !filledCount(date, n), onClick: () => setConfirmClear(true) },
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
      {saveOpen && <SavePlanSheet onClose={() => setSaveOpen(false)} from={date} n={n} />}
      {loadOpen && <LoadPlanSheet onClose={() => setLoadOpen(false)} from={date} onLoad={startLoad} />}
      <Confirm open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? `Replace ${plural(confirm.planned, 'planned day')}?` : ''} confirmLabel="Replace"
        onConfirm={() => { if (confirm) generate(confirm.from); }}
        body={confirm ? `${fmtRange(confirm.from, n)} gets a fresh plan; portions and fresh/batch choices on those days reset. Anything already checked off stays in History.` : ''} />
      <Confirm open={!!confirmLoad} onClose={() => setConfirmLoad(null)} title={confirmLoad ? `Replace ${plural(confirmLoad.taken, 'planned day')}?` : ''} confirmLabel="Load plan"
        onConfirm={() => { if (confirmLoad) doLoad(confirmLoad.entry); }}
        body={confirmLoad ? `“${confirmLoad.entry.name}” goes onto ${confirmLoad.span}; portions and fresh/batch choices on ${confirmLoad.one ? 'that day' : 'those days'} reset. Anything already checked off stays in History.` : ''} />
      <Confirm open={confirmClear} onClose={() => setConfirmClear(false)} title={`Clear ${range}?`} confirmLabel={n === 1 ? 'Clear day' : 'Clear days'} danger
        onConfirm={() => clearRange(date, n)} body={`Every meal and portion on ${n === 1 ? 'that day' : 'those days'} comes off the plan. Anything already checked off stays in History, and Generate can fill ${n === 1 ? 'it' : 'them'} again.`} />
    </div>
  );
}
