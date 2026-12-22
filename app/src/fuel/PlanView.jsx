import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DAYS_NAMES } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import * as ops from '../core/planOps.js';
import { Button, Row, Tag, Icon, Seg, Confirm, MenuButton, Group, Empty, cx, useIsDesktop, useToast } from '../ui/index.jsx';
import { usePlansDoc, useTargets, useDayGroups, useUnits, usePlanActionsFor, useRangeActions, useSettings, useLog, useSavedPlans, emptyWeek, undoAction } from './hooks.js';
import { useSelectedDate, useToday } from './selection.js';
import { targetsOn } from './log.js';
import { OldTargetsNote, UnwantedNote } from './PlanNotes.jsx';
import { weekStartOf, weekdayIndex, isoDate, parseIso, addDaysIso } from './dates.js';
import { MONTH_LONG, fmtDaySpan, fmtDayNum, fmtLongDate, plural } from './common.js';
import { planRows, planBlocks, dayOf } from './derive.js';
import { Kcal, MacroLine, ZoneStatus } from './bits.jsx';
import DayStrip from './DayStrip.jsx';
import DaysPanel from './DaysPanel.jsx';
import MealDetailSheet from './MealDetailSheet.jsx';
import SwapSheet from './SwapSheet.jsx';
import MonthGrid, { MonthPager, monthOf, monthCells } from './MonthGrid.jsx';

// The daily average in one line: label, kcal + macros, and (optionally) how many days are off target.
function AvgLine({ label, avg, status }) {
  return (
    <div className="plan-avg">
      <div className="plan-avg-main"><span className="tiny muted">{label}</span><MacroLine m={avg} /></div>
      {status}
    </div>
  );
}

// Fuel › Plan. Under the days sits one line: the week setup (left) and the daily average (right on
// laptops, below on phones). Then a rolling list from the selected day: days that share one plan
// collapse into a block (meals listed once), unplanned runs and days off collapse too. Meals open
// the meal sheet; the block menu holds the rarer actions (add, regenerate, clear a day). `n` is the
// stepper's number; the dates Generate really fills (whole batches) come from `rangeFor`.
export default function PlanView({ n, onLoad }) {
  const desktop = useIsDesktop();
  const navigate = useNavigate();
  const [date, setDate] = useSelectedDate();
  const [plans] = usePlansDoc();
  const log = useLog();
  const T = useTargets();
  const [dg] = useDayGroups();
  const units = useUnits();
  const actionsFor = usePlanActionsFor();
  const [settings, patchSettings] = useSettings();
  const { generateRange, rangeFor, restOfBatch, planBatch } = useRangeActions();
  const [savedPlans] = useSavedPlans();
  const toast = useToast();
  const [detail, setDetail] = useState(null); // { ws, di, mi, days }
  const [swapTarget, setSwapTarget] = useState(null); // { ws, di, mi, isAdd }
  const [confirmDay, setConfirmDay] = useState(null); // { iso, ws, di }
  const view = settings.planView === 'month' ? 'month' : 'week';
  const [month, setMonth] = useState(() => monthOf(date));
  useEffect(() => { setMonth((c) => { const m = monthOf(date); return c.y === m.y && c.m === m.m ? c : m; }); }, [date]);

  const docFor = (ws) => (plans.weeks && plans.weeks[ws]) || emptyWeek(ws, T);
  useEffect(() => {
    if (!detail) return;
    const d = docFor(detail.ws);
    if (!(d.days[detail.di] && d.days[detail.di].meals[detail.mi])) setDetail(null);
  }, [plans, detail]); // eslint-disable-line react-hooks/exhaustive-deps

  const openSwap = (ws, di, mi, isAdd = false) => { setDetail(null); setSwapTarget({ ws, di, mi, isAdd }); };
  const pick = (recipe) => { if (!swapTarget) return; actionsFor(swapTarget.ws).swap(swapTarget.di, swapTarget.mi, recipe, swapTarget.isAdd); setSwapTarget(null); };

  const today = useToday();
  const targetsFor = (r) => targetsOn({ week: r.doc, di: r.di, iso: r.iso, today, T });
  // The dates Generate (and Clear) act on — n days, run on to the end of the last batch.
  const eff = rangeFor(date, n);
  const rows = planRows(plans, dg.excluded, date, eff.n);
  const blocks = planBlocks(rows);
  const plannedRows = rows.filter((r) => r.planned);
  const summary = ops.weeklySummary(plannedRows.map((r) => r.day), [], T);
  const offDays = plannedRows.filter((r) => !ops.zoneCheck(r.day.totals, targetsFor(r)).ok).length;
  const listEmpty = plannedRows.length === 0;
  const sel = weekdayIndex(date);
  const selFree = dg.excluded.includes(sel);
  const selRest = restOfBatch(date); // the selected day and what is left of its batch

  // …shown as a band on the strip and the month grids.
  const range = { from: date, to: eff.to };
  const stripInfo = (iso) => { const d = dayOf(plans, iso); const planned = !!(d && d.meals.length); return { planned, free: !planned && dg.excluded.includes(weekdayIndex(iso)) }; };
  const viewSeg = (
    <Seg label="Plan view" value={view} onChange={(v) => patchSettings({ planView: v })}
      options={[{ value: 'week', label: 'Week', icon: desktop ? 'rows' : undefined }, { value: 'month', label: 'Month', icon: desktop ? 'grid' : undefined }]} />
  );

  // ----- block helpers -----
  const blockInfo = (b) => {
    const lead = b.first;
    const doc = lead.doc;
    const day = lead.day;
    // The batch: every day that shares this plan (a block is only its consecutive days).
    const members = ops.batchMembers(plans.weeks, lead.ws, lead.di).map((m) => addDaysIso(m.ws, m.di));
    const cook = ops.batchCookDay(plans.weeks, units, dg.cookDays, lead.ws, lead.di);
    const cookName = cook != null ? DAYS_NAMES[cook] : null;
    const hasBatch = !!doc && day.meals.some((_, mi) => doc.tags[`${lead.di}-${mi}`] !== 'fresh');
    const isToday = b.rows.some((r) => r.iso === today);
    // A day whose batch-mates are not next to it (Mon, Wed and Fri share) says who it shares with.
    const apart = members.filter((iso) => !b.rows.some((r) => r.iso === iso));
    const shares = b.rows.length > 1 ? `Same meals for ${b.rows.length} days` : apart.length ? `Same meals as ${ops.listText(apart.map(fmtDayNum))}` : null;
    const meta = [isToday && 'Today', shares].filter(Boolean).join(' · ');
    const oneRun = members.every((iso, i) => i === 0 || iso === addDaysIso(members[i - 1], 1));
    const batchText = oneRun ? fmtDaySpan(members[0], members[members.length - 1]) : ops.listText(members.map(fmtDayNum));
    return { lead, doc, day, members, batchText, cookName, hasBatch, isToday, meta, span: fmtDaySpan(b.first.iso, b.last.iso) };
  };
  // The Cook button shows where batch cooking is set up (a cook day, or days that share meals); every
  // block with batch meals can still open Cook day from its ⋯ menu.
  const openCook = (bi) => navigate(`/fuel/cook/${bi.lead.ws}/${bi.lead.di}`);
  const cookBtn = (bi) => bi.hasBatch && (bi.cookName || bi.members.length > 1) && (
    <button type="button" className="block-cook" onClick={() => openCook(bi)}
      title={`Cook day${bi.cookName ? ` — ${bi.cookName}` : ''}: batch-cook these meals step by step`}>
      <Icon name="pot" size={16} stroke={2} />{bi.cookName ? `Cook ${bi.cookName.slice(0, 3)}` : 'Cook day'}
    </button>
  );
  const blockMenu = (b, bi) => [
    bi.hasBatch && !cookBtn(bi) && { label: 'Cook these meals step by step', icon: 'pot', onClick: () => openCook(bi) },
    bi.day.meals.length < ops.MAX_MEALS && { label: 'Add a meal', icon: 'plus', onClick: () => openSwap(bi.lead.ws, bi.lead.di, bi.day.meals.length, true) },
    { label: `Regenerate ${bi.batchText}`, icon: 'refresh', onClick: () => actionsFor(bi.lead.ws).regenerate(bi.lead.di) },
    bi.day.proteinShake && { label: 'Remove the protein shake', icon: 'shake', onClick: () => actionsFor(bi.lead.ws).dropShake(bi.lead.di) },
    'sep',
    ...b.rows.map((r) => ({ label: `Clear ${fmtDayNum(r.iso)}`, icon: 'trash', danger: true, onClick: () => setConfirmDay({ iso: r.iso, ws: r.ws, di: r.di }) })),
  ];
  const openMeal = (b, bi, mi) => setDetail({ ws: bi.lead.ws, di: bi.lead.di, mi, days: b.rows.map((r) => ({ ws: r.ws, di: r.di, iso: r.iso })) });
  // A gap takes just its own days; a day inside a batch that is already planned gets that batch's meals.
  const fillGap = (b) => {
    const r = generateRange(b.first.iso, b.rows.length, { keepDays: true, exact: true });
    if (r) toast(`Planned ${fmtDaySpan(b.first.iso, b.last.iso)}.`, { kind: 'ok', action: undoAction(r.undo) });
  };
  const gapLabel = (b) => (b.rows.length === 1 ? 'Plan this day' : `Plan these ${b.rows.length} days`);

  // ----- phone: one card per block -----
  const phoneBlock = (b) => {
    const span = fmtDaySpan(b.first.iso, b.last.iso);
    if (b.kind === 'free') return <div key={b.key} className="free-row"><span className="block-days">{span}</span><span>{b.rows.length > 1 ? 'Days off' : 'Day off'}</span></div>;
    if (b.kind === 'empty') {
      const isToday = b.rows.some((r) => r.iso === today);
      return (
        <div key={b.key} className={cx('block', isToday && 'today')}>
          <div className="block-head"><div className="grow"><div className="block-days">{span}</div><div className="block-meta">{isToday ? 'Today · ' : ''}Nothing planned</div></div></div>
          <div className="block-empty">
            <Button size="sm" icon="refresh" onClick={() => fillGap(b)}>{gapLabel(b)}</Button>
            {b.rows.length === 1 && <Button size="sm" variant="plain" icon="plus" onClick={() => openSwap(b.first.ws, b.first.di, 0, true)}>Add a meal</Button>}
          </div>
        </div>
      );
    }
    const bi = blockInfo(b);
    return (
      <div key={b.key} className={cx('block', bi.isToday && 'today')}>
        <div className="block-head">
          <div className="grow">
            <div className="block-days">{bi.span}</div>
            {bi.meta && <div className="block-meta">{bi.meta}</div>}
          </div>
          {cookBtn(bi)}
          <MenuButton items={blockMenu(b, bi)} label={`More for ${bi.span}`} title={bi.span} />
        </div>
        {bi.day.meals.map((meal, mi) => {
          const fresh = bi.doc.tags[`${bi.lead.di}-${mi}`] === 'fresh';
          return (
            <Row key={mi} className="mealrow" onClick={() => openMeal(b, bi, mi)} chevron
              title={<>{meal.name}{fresh && <Tag kind="fresh">Fresh</Tag>}</>}
              sub={meal.variantLabel || meal.cuisine} trailing={<Kcal value={meal.totalMacros.calories} />} />
          );
        })}
        {bi.day.proteinShake && <Row className="shake-row" compact title="Protein shake" sub="Tops up protein" trailing={<Kcal value={bi.day.proteinShake.calories} style={{ marginRight: 26 }} />} />}
        <div className="block-foot"><MacroLine m={bi.day.totals} /><ZoneStatus totals={bi.day.totals} T={targetsFor(b.last)} /></div>
      </div>
    );
  };

  // ----- laptop: one table row per block -----
  const deskRow = (b) => {
    const span = fmtDaySpan(b.first.iso, b.last.iso);
    const isToday = b.rows.some((r) => r.iso === today);
    if (b.kind === 'free') {
      return (
        <div key={b.key} className="prow free">
          <div className="prow-days"><span className="block-days">{span}</span></div>
          <div className="prow-meals"><span>{b.rows.length > 1 ? 'Days off' : 'Day off'}</span></div><div /><div />
        </div>
      );
    }
    if (b.kind === 'empty') {
      return (
        <div key={b.key} className={cx('prow', isToday && 'today')}>
          <div className="prow-days"><span className="block-days">{span}</span><span className="block-meta">{isToday ? 'Today · ' : ''}Nothing planned</span></div>
          <div className="prow-meals">
            <Button size="sm" icon="refresh" onClick={() => fillGap(b)}>{gapLabel(b)}</Button>
            {b.rows.length === 1 && <Button size="sm" variant="plain" icon="plus" onClick={() => openSwap(b.first.ws, b.first.di, 0, true)}>Add a meal</Button>}
          </div>
          <div /><div />
        </div>
      );
    }
    const bi = blockInfo(b);
    return (
      <div key={b.key} className={cx('prow', bi.isToday && 'today')}>
        <div className="prow-days">
          <span className="block-days">{bi.span}</span>
          {bi.meta && <span className="block-meta">{bi.meta}</span>}
          {cookBtn(bi) && <div style={{ marginTop: 6 }}>{cookBtn(bi)}</div>}
        </div>
        <div className="prow-meals">
          {bi.day.meals.map((meal, mi) => {
            const fresh = bi.doc.tags[`${bi.lead.di}-${mi}`] === 'fresh';
            return (
              <button key={mi} type="button" className="pcell" onClick={() => openMeal(b, bi, mi)}>
                <span className="pcell-name">{meal.name}</span>
                <span className="pcell-sub">{fmtInt(meal.totalMacros.calories)} kcal{meal.variantLabel ? ` · ${meal.variantLabel}` : ''}{fresh && <Tag kind="fresh">Fresh</Tag>}</span>
              </button>
            );
          })}
          {bi.day.proteinShake && (
            <div className="pcell shake"><span className="pcell-name" style={{ fontWeight: 500, color: 'var(--fg2)' }}>Protein shake</span><span className="pcell-sub">{bi.day.proteinShake.calories} kcal</span></div>
          )}
        </div>
        <div className="prow-total">
          <span className="num" style={{ fontSize: 19 }}>{fmtInt(bi.day.totals.calories)}<span className="unit">kcal</span></span>
          <MacroLine m={bi.day.totals} kcal={false} />
          <ZoneStatus totals={bi.day.totals} T={targetsFor(b.last)} />
        </div>
        <div className="prow-act"><MenuButton items={blockMenu(b, bi)} label={`More for ${bi.span}`} /></div>
      </div>
    );
  };

  const emptyState = (
    <Group>
      <Empty icon="calendar" title="Nothing planned yet"
        actions={(
          <>
            {savedPlans.length > 0 && onLoad && <Button size="sm" icon="download" onClick={onLoad}>Load a saved plan</Button>}
            {!selFree && <Button size="sm" icon="plus" onClick={() => openSwap(weekStartOf(date), sel, 0, true)}>Add a meal</Button>}
            {selRest.length > 0 && <Button size="sm" icon="refresh" onClick={() => planBatch(date)}>Plan just {selRest.length > 1 ? ops.daysText(selRest.map(weekdayIndex)) : 'this day'}</Button>}
          </>
        )}>
        Generate fills {plural(eff.n, 'day')} from {fmtLongDate(parseIso(date))}{eff.extra > 0 && eff.tail ? ` (${eff.extra} extra to keep ${eff.tail.name} together)` : ''}, built around your targets and week setup.
        <span className="empty-targets">
          <MacroLine m={{ calories: T.calories, carbs: T.carbGrams, protein: T.proteinGrams, fat: T.fatGrams }} />
          {/* the % split, in the same carbs / protein / fat order as the grams beside it */}
          <span className="mline" title={`${settings.targets.carbPct}% carbs, ${settings.targets.proteinPct}% protein, ${settings.targets.fatPct}% fat`}>
            <span><b>{settings.targets.carbPct}/{settings.targets.proteinPct}/{settings.targets.fatPct}</b>%</span>
          </span>
          <button type="button" className="link" onClick={() => navigate('/more/targets')}>Change targets</button>
        </span>
      </Empty>
    </Group>
  );

  const planBar = (
    <div className="planbar">
      <DaysPanel />
      {!listEmpty && (
        <AvgLine label={`Daily average · ${plural(summary.n, 'day')}`} avg={summary.avg}
          status={offDays ? <span className="status off"><Icon name="alert" size={15} stroke={2.2} />{plural(offDays, 'day')} off target</span>
            : <span className="status ok"><Icon name="checkCircle" size={15} stroke={2.2} />{desktop ? 'Every day on target' : 'All on target'}</span>} />
      )}
    </div>
  );

  const notes = <><OldTargetsNote /><UnwantedNote /></>;
  const sheets = (
    <>
      {detail && (
        <MealDetailSheet mode="plan" planDoc={docFor(detail.ws)} di={detail.di} mi={detail.mi} days={detail.days} docFor={docFor} actionsFor={actionsFor}
          onClose={() => setDetail(null)} actions={actionsFor(detail.ws)} onSwap={(di, mi) => openSwap(detail.ws, di, mi, false)} />
      )}
      {swapTarget && <SwapSheet target={swapTarget} onClose={() => setSwapTarget(null)} onPick={pick} />}
      <Confirm open={!!confirmDay} onClose={() => setConfirmDay(null)} title={confirmDay ? `Clear ${fmtLongDate(parseIso(confirmDay.iso))}?` : ''} confirmLabel="Clear day" danger
        onConfirm={() => { if (confirmDay) actionsFor(confirmDay.ws).clearDay(confirmDay.di); }}
        body="Its meals come off the plan; the other days keep theirs, and the grocery list and Cook day drop it. Anything already checked off stays in History." />
    </>
  );

  // ----- month view -----
  if (view === 'month') {
    const monthDays = monthCells(month.y, month.m)
      .filter((d) => d.getMonth() === month.m)
      .map((d) => dayOf(plans, isoDate(d)))
      .filter((d) => d && d.meals.length > 0);
    const ms = ops.weeklySummary(monthDays, [], T);
    if (desktop) {
      return (
        <>
          <MonthGrid date={date} onSelect={setDate} onOpenWeek={(iso) => { setDate(iso); patchSettings({ planView: 'week' }); }}
            month={month} onMonth={setMonth} plans={plans} log={log} excluded={dg.excluded} T={T} head={viewSeg} range={range} />
          <div className="planbar">
            <DaysPanel />
            {ms.n > 0 && <AvgLine label={`${MONTH_LONG[month.m]} daily average · ${plural(ms.n, 'day')}`} avg={ms.avg} />}
          </div>
          {notes}
          {sheets}
        </>
      );
    }
    return (
      <>
        <MonthPager date={date} onSelect={setDate} month={month} onMonth={setMonth} plans={plans} log={log} excluded={dg.excluded} T={T} head={viewSeg} range={range} />
        {planBar}
        {notes}
        {listEmpty ? emptyState : <div className="blocks">{blocks.map(phoneBlock)}</div>}
        {sheets}
      </>
    );
  }

  // ----- week view -----
  return (
    <>
      <DayStrip date={date} onSelect={setDate} info={stripInfo} right={viewSeg} rangeDays={eff.n} />
      {planBar}
      {notes}
      {listEmpty ? emptyState : desktop ? <div className="ptable">{blocks.map(deskRow)}</div> : <div className="blocks">{blocks.map(phoneBlock)}</div>}
      {sheets}
    </>
  );
}
