import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DAYS_NAMES, RECIPE_COOKING_DATA, COOK_FRESH } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { fmtInt, spiceDisplay } from '../core/display.js';
import { Group, Row, Section, Button, IconButton, Check, Empty, PageHead, Icon, cx, useIsDesktop } from '../ui/index.jsx';
import { usePlansDoc, useDayGroups, useUnits, useSettings } from '../fuel/hooks.js';
import { useToday } from '../fuel/selection.js';
import { groceryParts, amountParts } from '../fuel/amounts.js';
import { cookDateOf, keepSplit, potOf, scaleStep, ingredientsIn, FRIDGE_DAYS } from '../fuel/kitchen.js';
import { useTimers, startTimer, stopTimer } from '../fuel/timers.js';
import { addDaysIso, weekdayIndex } from '../fuel/dates.js';
import { SHORT, plural } from '../fuel/common.js';

// "8 min", "5-7 minutes", "about an hour" → minutes (the longest figure mentioned), or null.
export function stepMinutes(text) {
  let best = null;
  const re = /(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*(min|minute|hour|hr)/gi;
  let m;
  while ((m = re.exec(text))) {
    const n = Math.max(Number(m[1]), Number(m[2] || 0));
    const mins = /h/i.test(m[3]) ? n * 60 : n;
    if (best === null || mins > best) best = mins;
  }
  if (best === null && /\ban hour\b/i.test(text)) best = 60;
  return best;
}

function clock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(mm).padStart(2, '0')}` : mm}:${String(s % 60).padStart(2, '0')}`;
}

// Keep the screen on while there is cooking left to do. The lock is lost when the app goes to the
// background, so it is asked for again on return. → whether it is on.
function useScreenOn(active) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return undefined;
    let lock = null, gone = false;
    const ask = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        const l = await navigator.wakeLock.request('screen');
        if (gone) { l.release(); return; }
        lock = l; setOn(true);
        l.addEventListener('release', () => { if (!gone) setOn(false); });
      } catch { setOn(false); }
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); if (lock) lock.release().catch(() => {}); setOn(false); };
  }, [active]);
  return on;
}

// The timers that are running, whichever step started them.
function Timers() {
  const timers = useTimers();
  if (!timers.length) return null;
  return (
    <Group className="timers">
      {timers.slice().sort((a, b) => a.endAt - b.endAt).map((t) => {
        const left = (t.endAt - Date.now()) / 1000;
        const over = left <= 0;
        return (
          <Row key={t.id} compact title={t.label} sub={over ? 'Time is up' : `of ${t.total} min`}
            leading={<span className={cx('cook-timer', over && 'good')}>{over ? 'Done' : clock(left)}</span>}
            trailing={<Button size="sm" onClick={() => stopTimer(t.id)}>{over ? 'Clear' : 'Stop'}</Button>} />
        );
      })}
    </Group>
  );
}

// Cook Day: a batch's cook-ahead meals as one prep session — what to get out (merged across recipes,
// with each recipe's share), every recipe's steps in order with the amounts that step needs, timers
// that keep running, then how to portion and store it. Fresh meals stay out.
export default function CookDay() {
  const { week: weekStart, day: param } = useParams();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const units = useUnits();
  const [plans, setPlans] = usePlansDoc();
  const planDoc = (plans.weeks && plans.weeks[weekStart]) || null;
  const [dg] = useDayGroups();
  const [settings] = useSettings();
  const today = useToday();
  const timers = useTimers();
  const [allAmounts, setAllAmounts] = useState(false);

  // The route names a day; the batch is every day that really shares its meals — the same batch,
  // which can run over the weekend into the next week document. Older links named a settings unit
  // ("g0", "d3"). Progress is kept with the batch's first day.
  const leadDi = /^\d$/.test(param || '') ? Number(param) : ((units.find((u) => u.key === param) || {}).lead ?? -1);
  const leadDay = planDoc && leadDi >= 0 ? planDoc.days[leadDi] : null;
  const members = useMemo(() => (leadDay ? ops.batchMembers(plans.weeks, weekStart, leadDi) : []), [plans, weekStart, leadDay, leadDi]);
  const home = members[0] || { ws: weekStart, di: leadDi };
  const homeDoc = (plans.weeks && plans.weeks[home.ws]) || null;
  const progressKey = members.length ? `day${home.di}` : 'none';

  const batch = useMemo(() => {
    if (!leadDay) return [];
    const out = [];
    leadDay.meals.forEach((meal, mi) => {
      if (planDoc.tags[`${leadDi}-${mi}`] === 'fresh') return;
      const days = [];
      members.forEach((m) => {
        const w = plans.weeks[m.ws];
        const dd = w && w.days[m.di];
        if (dd && dd.meals[mi] && dd.meals[mi].name === meal.name) days.push({ iso: addDaysIso(m.ws, m.di), meal: dd.meals[mi], servings: (w.servings && w.servings[`${m.di}-${mi}`]) || 1 });
      });
      const pot = potOf(days);
      out.push({ meal, mi, pot, portions: pot.portions, isos: days.map((d) => d.iso), cook: RECIPE_COOKING_DATA[meal.originalName] });
    });
    return out;
  }, [leadDay, members, plans, planDoc, leadDi]);

  const merged = useMemo(() => {
    const map = {};
    batch.forEach(({ meal, pot }) => pot.ingredients.forEach((ing) => {
      const it = map[ing.name] || (map[ing.name] = { name: ing.name, totalGrams: 0, isSpice: !!ing.isSpice, uses: [] });
      it.totalGrams += ing.grams;
      it.uses.push({ name: meal.name, ing });
    }));
    const items = Object.values(map);
    return { main: items.filter((i) => !i.isSpice).sort((a, b) => b.totalGrams - a.totalGrams), spices: items.filter((i) => i.isSpice).sort((a, b) => a.name.localeCompare(b.name)) };
  }, [batch]);

  // Each step with the amounts for this pot, and the cooking liquid it names scaled the same way.
  const steps = useMemo(() => batch.flatMap(({ meal, mi, pot, portions, cook }) => {
    const { ingredients: all, factor } = pot;
    const texts = cook && cook.steps ? cook.steps : ['No written steps for this recipe — cook it the way you know.'];
    return texts.map((text, i) => ({
      id: `${home.ws}-${home.di}-${mi}-${i}`, recipe: meal.name, mi, portions, text: scaleStep(text, factor), minutes: stepMinutes(text),
      n: i + 1, of: texts.length, all, uses: ingredientsIn(text, all),
    }));
  }), [batch, home.ws, home.di]);

  const progress = (homeDoc && homeDoc.cook && homeDoc.cook[progressKey]) || { step: 0, checked: {} };
  const stepIdx = Math.min(progress.step, steps.length);
  const allDone = stepIdx >= steps.length;
  const screenOn = useScreenOn(batch.length > 0 && (!allDone || timers.length > 0));

  const back = () => navigate('/fuel');
  const backBtn = <IconButton icon="chevronLeft" label="Back to the plan" onClick={back} />;
  if (!planDoc || !leadDay || batch.length === 0) {
    return (
      <div className="page">
        <PageHead back={backBtn} title="Cook day" />
        <Group>
          <Empty icon="pot" title="Nothing to batch-cook">
            {!planDoc || !leadDay ? 'There is no plan for that day any more.' : 'Every meal here is cooked fresh on the day. Turn on “Cook ahead” for a meal in the plan to prep it in advance.'}
          </Empty>
        </Group>
      </div>
    );
  }

  const setProgress = (fn) => setPlans((prev) => {
    const w = prev && prev.weeks && prev.weeks[home.ws];
    if (!w) return prev;
    const cur = (w.cook && w.cook[progressKey]) || { step: 0, checked: {} };
    return { ...prev, weeks: { ...prev.weeks, [home.ws]: { ...w, cook: { ...(w.cook || {}), [progressKey]: fn(cur) } } } };
  });
  const current = steps[stepIdx];
  const next = steps[stepIdx + 1];
  const running = current && timers.find((t) => t.id === current.id);
  const minutesLeft = steps.slice(stepIdx).reduce((s, st) => s + (st.minutes || 0), 0);
  const cookOn = ops.batchCookDay(plans.weeks, units, dg.cookDays, weekStart, leadDi);
  const totalPortions = batch.reduce((s, b) => s + b.portions, 0);
  const checkedCount = merged.main.filter((it) => progress.checked[it.name]).length;
  // Storage counts from the day it is cooked: the cook day, or today when cooking later than that.
  const planned = cookDateOf(plans.weeks, units, dg.cookDays, weekStart, leadDi);
  const firstIso = addDaysIso(home.ws, home.di);
  const cookIso = planned && (today <= planned || today > firstIso) ? planned : today < firstIso ? today : firstIso;
  const freshMeals = leadDay.meals.filter((_, mi) => planDoc.tags[`${leadDi}-${mi}`] === 'fresh');

  const toggleChecked = (name) => setProgress((p) => { const checked = { ...p.checked }; if (checked[name]) delete checked[name]; else checked[name] = true; return { ...p, checked }; });
  const move = (k) => { setAllAmounts(false); setProgress((p) => ({ ...p, step: Math.max(0, Math.min(p.step + k, steps.length)) })); };
  const reset = () => setProgress(() => ({ step: 0, checked: {} }));

  const shownAmounts = current && (allAmounts ? current.all : current.uses);
  const stepCard = !allDone ? (
    <Group className="cook-step">
      <div className="hstack between">
        <span className="eyebrow accent">{current.recipe} · {plural(current.portions, 'portion')}</span>
        <span className="tiny muted nowrap">step {current.n} of {current.of}</span>
      </div>
      <div className="cook-text">{current.text}</div>
      <div className="stack-sm">
        {shownAmounts.length > 0 && (
          <div className="ing-list">
            {shownAmounts.map((ing) => {
              const a = amountParts(ing, settings.units);
              return <div key={ing.name} className="ing"><span>{ing.name}</span><span className="ing-amt">{a.main}{a.alt && <span className="muted" style={{ fontWeight: 500, fontSize: 13, marginLeft: 6 }}>{a.alt}</span>}</span></div>;
            })}
          </div>
        )}
        <button type="button" className="disclose" aria-expanded={allAmounts} onClick={() => setAllAmounts(!allAmounts)}>
          <Icon name={allAmounts ? 'chevronDown' : 'chevronRight'} size={16} stroke={2.25} />{allAmounts ? 'Only this step' : `All amounts for ${current.recipe}`}
        </button>
      </div>
      <div className="hstack-sm">
        {current.minutes && !running && <Button icon="timer" onClick={() => startTimer({ id: current.id, label: `${current.recipe}, step ${current.n}`, minutes: current.minutes })}>{current.minutes} min timer</Button>}
        <Button variant="primary" block icon="check" onClick={() => move(1)}>{stepIdx === steps.length - 1 ? 'Finish' : 'Next step'}</Button>
      </div>
      {(stepIdx > 0 || next) && (
        <div className="hstack between" style={{ paddingTop: 12, borderTop: '1px solid var(--hair)' }}>
          {next ? <span className="small muted grow ellipsis"><span className="strong" style={{ fontWeight: 600 }}>Next </span>{next.text}</span> : <span className="small muted">Last step</span>}
          {stepIdx > 0 && <Button size="sm" variant="quiet" icon="undo" onClick={() => move(-1)}>Back</Button>}
        </div>
      )}
    </Group>
  ) : (
    <Group className="cook-step">
      <div className="hstack" style={{ gap: 10 }}><Icon name="checkCircle" size={24} style={{ color: 'var(--good)' }} /><span className="strong" style={{ fontSize: 18 }}>All cooked</span></div>
      <div className="small muted" style={{ lineHeight: 1.5 }}>Split it into shallow containers and get them into the fridge or freezer within two hours. The list below says which days go where.</div>
      <div><Button size="sm" icon="undo" onClick={reset}>Start over</Button></div>
    </Group>
  );

  const getOut = (
    <Section label="Get out" right={<span className="small muted">{checkedCount} of {merged.main.length}</span>}>
      <Group>
        {merged.main.map((it) => {
          const on = !!progress.checked[it.name];
          const p = groceryParts(it, settings.units);
          return (
            <Row key={it.name} nested compact className={cx('gro-row', on && 'on')} onClick={() => toggleChecked(it.name)}
              leading={<Check on={on} onChange={() => toggleChecked(it.name)} label={`${it.name} out`} />} title={it.name}
              sub={it.uses.length > 1 ? it.uses.map((u) => `${amountParts(u.ing, 'metric').main} ${u.name}`).join(', ') : null}
              trailing={<span className="gro-qty"><span className="num">{p.main}</span>{p.alt && <span className="alt">{p.alt}</span>}</span>} />
          );
        })}
      </Group>
      {merged.spices.length > 0 && <div className="note">Seasoning: {merged.spices.map((s) => `${s.name} (${spiceDisplay(s.totalGrams)})`).join(', ')}</div>}
    </Section>
  );

  const names = (isos) => ops.daysText(isos.map(weekdayIndex));
  const anyFrozen = batch.some((b) => keepSplit(b.isos, cookIso).freeze.length > 0);
  const portion = (
    <Section label="Portion it out">
      <Group>
        {batch.map((b) => {
          const { fridge, freeze } = keepSplit(b.isos, cookIso);
          const where = !freeze.length ? `Fridge for ${names(fridge)}` : !fridge.length ? `Freeze for ${names(freeze)}` : `Fridge for ${names(fridge)}, freeze ${names(freeze)}`;
          return (
            <Row key={b.mi} title={b.meal.name} sub={`${plural(b.portions, 'container')} · ${where}`}
              trailing={b.pot.sizes.length === 1
                ? <span className="kcal"><span className="num">{fmtInt(b.pot.sizes[0].kcal)}</span><span>kcal each</span></span>
                : <span className="small muted" style={{ textAlign: 'right' }}>{b.pot.sizes.map((s) => <span key={s.isos[0]} style={{ display: 'block' }}>{names(s.isos)} {fmtInt(s.kcal)} kcal</span>)}</span>} />
          );
        })}
      </Group>
      <div className="note">Cooked food keeps 3 to {FRIDGE_DAYS} days in the fridge.{anyFrozen ? ' Move a frozen portion to the fridge the night before, and reheat it until it steams.' : ''}</div>
    </Section>
  );
  const freshNote = freshMeals.length > 0 && (
    <div className="note">Not part of this batch, cooked on the day: {freshMeals.map((m) => `${m.name}${/fish/.test(COOK_FRESH[m.originalName] || '') ? ` (${COOK_FRESH[m.originalName]})` : ''}`).join(', ')}.</div>
  );

  return (
    <div className={cx('page', desktop && 'mid')}>
      <PageHead back={backBtn} title={`${ops.daysText(members.map((m) => m.di))} batch`}
        sub={`Cook day${cookOn != null ? ` · ${DAYS_NAMES[cookOn]}` : ''} · ${plural(batch.length, 'recipe')} · ${plural(totalPortions, 'portion')}`} />
      <div className="stack-sm">
        <div className="hstack between small">
          <span className="strong">{allDone ? 'All steps done' : `Step ${stepIdx + 1} of ${steps.length}`}</span>
          <span className="muted">{allDone ? '' : [minutesLeft ? `about ${minutesLeft} min of timers left` : '', screenOn ? 'screen stays on' : ''].filter(Boolean).join(' · ')}</span>
        </div>
        <div className="progress"><i style={{ width: `${(stepIdx / Math.max(1, steps.length)) * 100}%` }} /></div>
      </div>
      <Timers />
      {desktop ? (
        <div className="home-cols" style={{ gridTemplateColumns: 'minmax(0, 1fr) 360px' }}>
          <div className="stack-lg">{stepCard}{portion}{freshNote}</div>
          {getOut}
        </div>
      ) : (
        <>{stepCard}{getOut}{portion}{freshNote}</>
      )}
    </div>
  );
}
