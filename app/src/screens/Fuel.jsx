import { useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { Button, Confirm, Stepper, MenuButton, PageHead, cx, useIsDesktop, useToast } from '../ui/index.jsx';
import PlanView from '../fuel/PlanView.jsx';
import GroceryView from '../fuel/GroceryView.jsx';
import RecipesView from '../fuel/RecipesView.jsx';
import HistoryView from '../fuel/LogView.jsx';
import SavedPlans from '../fuel/SavedPlans.jsx';
import { useSettings, useRangeActions, usePlanActions, useWeekPlan } from '../fuel/hooks.js';
import { useSelectedDate } from '../fuel/selection.js';
import { parseIso, weekStartOf, addDaysIso } from '../fuel/dates.js';
import { fmtRange, fmtDayDate, plural } from '../fuel/common.js';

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
  const { generateRange, plannedCount, copyPattern, canCopy } = useRangeActions();
  const toast = useToast();
  const [confirm, setConfirm] = useState(null); // { from, planned }
  const [savedOpen, setSavedOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmRepeat, setConfirmRepeat] = useState(null); // planned-day count
  const current = VIEWS.some((v) => v.value === view) ? view : 'plan';
  const n = settings.planDays || 7;
  const weekStart = weekStartOf(date);
  const [week] = useWeekPlan(weekStart);
  const weekActions = usePlanActions(weekStart);
  const weekName = `${fmtDayDate(parseIso(weekStart))} – ${fmtDayDate(parseIso(addDaysIso(weekStart, 6)))}`;

  // Generate n days from the selected day. Days that already hold meals are replaced only after
  // a confirmation.
  const startGenerate = () => {
    const planned = plannedCount(date, n);
    if (planned > 0) { setConfirm({ from: date, planned }); return; }
    generate(date);
  };
  const generate = (from) => { if (generateRange(from, n)) toast(`Planned ${fmtRange(from, n)}.`, { kind: 'ok' }); };
  // Repeat last plan replaces days too, so it asks first the same way.
  const startRepeat = () => { const planned = plannedCount(date, n); if (planned > 0) setConfirmRepeat(planned); else copyPattern(date, n); };

  const planActions = current === 'plan' && (
    <>
      <Stepper value={n} onChange={(v) => patchSettings({ planDays: v })} min={1} max={28} unit="days" unitOne="day" ariaLabel="Days to plan" />
      <Button variant="primary" size={desktop ? undefined : 'sm'} icon={desktop ? 'refresh' : undefined} onClick={startGenerate}
        title={`Plan ${fmtRange(date, n)}`}>
        {desktop ? `Generate ${fmtRange(date, n)}` : 'Generate'}
      </Button>
      <MenuButton label="More plan actions" title="Plan" items={[
        { label: 'Repeat last plan', icon: 'repeat', disabled: !canCopy(date, n), onClick: startRepeat },
        { label: 'Saved plans', icon: 'bookmark', onClick: () => setSavedOpen(true) },
        'sep',
        { label: `Clear the week of ${weekName}`, icon: 'trash', danger: true, disabled: !week, onClick: () => setConfirmClear(true) },
      ]} />
    </>
  );

  return (
    <div className={cx('page', desktop && 'wide')}>
      <PageHead title="Fuel" actions={planActions} />
      <nav className="tabs" aria-label="Fuel">
        {VIEWS.map((v) => <NavLink key={v.value} to={v.path} end={v.end} className={() => (current === v.value ? 'on' : '')}>{v.label}</NavLink>)}
      </nav>
      {current === 'plan' && <PlanView n={n} />}
      {current === 'grocery' && <GroceryView />}
      {current === 'recipes' && <RecipesView />}
      {current === 'log' && <HistoryView onOpenDay={(iso) => { setDate(iso); navigate('/'); }} />}
      <SavedPlans open={savedOpen} onClose={() => setSavedOpen(false)} weekStart={weekStart} />
      <Confirm open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? `Replace ${plural(confirm.planned, 'planned day')}?` : ''} confirmLabel="Replace"
        onConfirm={() => { if (confirm) generate(confirm.from); }}
        body={confirm ? `${fmtRange(confirm.from, n)} gets a fresh plan; portions and fresh/batch choices on those days reset. Anything already checked off stays in History.` : ''} />
      <Confirm open={!!confirmRepeat} onClose={() => setConfirmRepeat(null)} title={confirmRepeat ? `Replace ${plural(confirmRepeat, 'planned day')}?` : ''} confirmLabel="Repeat last plan"
        onConfirm={() => copyPattern(date, n)}
        body={`Each day in ${fmtRange(date, n)} copies the most recent earlier day with the same weekday. Anything already checked off stays in History.`} />
      <Confirm open={confirmClear} onClose={() => setConfirmClear(false)} title={`Clear the week of ${weekName}?`} confirmLabel="Clear week" danger
        onConfirm={() => weekActions.clearWeek()} body="Every meal and portion in that week comes off the plan. Anything already checked off stays in History, and Generate can fill the week again." />
    </div>
  );
}
