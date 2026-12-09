import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DAYS_NAMES, RECIPE_COOKING_DATA } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { fmtInt, spiceDisplay } from '../core/display.js';
import { Group, Row, Section, Button, IconButton, Check, Empty, PageHead, Icon, cx, useIsDesktop } from '../ui/index.jsx';
import { usePlansDoc, useDayGroups, useUnits, useSettings } from '../fuel/hooks.js';
import { groceryParts } from '../fuel/amounts.js';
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

function mmss(sec) { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

// Cook Day: a unit's batch meals as one prep session — what to get out (merged across portions),
// every recipe's steps in order with timers, then how to portion. Fresh meals stay out.
export default function CookDay() {
  const { week: weekStart, day: param } = useParams();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const units = useUnits();
  const [plans, setPlans] = usePlansDoc();
  const planDoc = (plans.weeks && plans.weeks[weekStart]) || null;
  const [dg] = useDayGroups();
  const [settings] = useSettings();
  const [timer, setTimer] = useState(null); // { endAt, total }
  const [, setTick] = useState(0);
  useEffect(() => { if (!timer) return undefined; const t = setInterval(() => setTick((x) => x + 1), 500); return () => clearInterval(t); }, [timer]);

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
      let portions = 0;
      const days = [];
      members.forEach((m) => {
        const w = plans.weeks[m.ws];
        const dd = w && w.days[m.di];
        if (dd && dd.meals[mi] && dd.meals[mi].name === meal.name) { portions += (w.servings && w.servings[`${m.di}-${mi}`]) || 1; days.push(m.di); }
      });
      out.push({ meal, mi, portions, days, cook: RECIPE_COOKING_DATA[meal.originalName] });
    });
    return out;
  }, [leadDay, members, plans, planDoc, leadDi]);

  const merged = useMemo(() => {
    const map = {};
    batch.forEach(({ meal, portions }) => meal.ingredients.forEach((ing) => {
      if (!map[ing.name]) map[ing.name] = { name: ing.name, totalGrams: 0, isSpice: !!ing.isSpice };
      map[ing.name].totalGrams += ing.grams * portions;
    }));
    const items = Object.values(map);
    return { main: items.filter((i) => !i.isSpice).sort((a, b) => b.totalGrams - a.totalGrams), spices: items.filter((i) => i.isSpice).sort((a, b) => a.name.localeCompare(b.name)) };
  }, [batch]);

  const steps = useMemo(() => batch.flatMap(({ meal, mi, portions, cook }) => (cook && cook.steps ? cook.steps : ['No written steps for this recipe — cook it the way you know.'])
    .map((text, i) => ({ recipe: meal.name, mi, portions, text, minutes: stepMinutes(text), n: i + 1, of: cook && cook.steps ? cook.steps.length : 1 }))), [batch]);

  const progress = (homeDoc && homeDoc.cook && homeDoc.cook[progressKey]) || { step: 0, checked: {} };
  const remaining = timer ? Math.max(0, (timer.endAt - Date.now()) / 1000) : null;
  const timerDone = !!timer && remaining <= 0;
  useEffect(() => { if (timerDone && navigator.vibrate) navigator.vibrate([200, 100, 200]); }, [timerDone]);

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
  const stepIdx = Math.min(progress.step, steps.length);
  const current = steps[stepIdx];
  const next = steps[stepIdx + 1];
  const allDone = stepIdx >= steps.length;
  const minutesLeft = steps.slice(stepIdx).reduce((s, st) => s + (st.minutes || 0), 0);
  const cookOn = ops.batchCookDay(plans.weeks, units, dg.cookDays, weekStart, leadDi);
  const totalPortions = batch.reduce((s, b) => s + b.portions, 0);
  const checkedCount = merged.main.filter((it) => progress.checked[it.name]).length;

  const toggleChecked = (name) => setProgress((p) => { const checked = { ...p.checked }; if (checked[name]) delete checked[name]; else checked[name] = true; return { ...p, checked }; });
  const done = () => { setTimer(null); setProgress((p) => ({ ...p, step: Math.min(p.step + 1, steps.length) })); };
  const backStep = () => { setTimer(null); setProgress((p) => ({ ...p, step: Math.max(0, p.step - 1) })); };
  const reset = () => { setTimer(null); setProgress(() => ({ step: 0, checked: {} })); };

  const stepCard = !allDone ? (
    <Group className="cook-step">
      <div className="hstack between">
        <span className="eyebrow accent">{current.recipe} · {plural(current.portions, 'portion')}</span>
        <span className="tiny muted nowrap">step {current.n} of {current.of}</span>
      </div>
      <div className="cook-text">{current.text}</div>
      {timer && (
        <div className="hstack" style={{ gap: 14 }}>
          <span className="cook-timer" style={{ color: timerDone ? 'var(--good)' : undefined }}>{timerDone ? 'Done' : mmss(remaining)}</span>
          <span className="small muted">{timerDone ? 'Timer finished' : `of ${timer.total}:00`}</span>
        </div>
      )}
      <div className="hstack-sm">
        {current.minutes && !timer && <Button icon="timer" onClick={() => setTimer({ endAt: Date.now() + current.minutes * 60000, total: current.minutes })}>{current.minutes} min timer</Button>}
        {timer && <Button onClick={() => setTimer(null)}>{timerDone ? 'Clear' : 'Stop timer'}</Button>}
        <Button variant="primary" block icon="check" onClick={done}>{stepIdx === steps.length - 1 ? 'Finish' : 'Next step'}</Button>
      </div>
      {(stepIdx > 0 || next) && (
        <div className="hstack between" style={{ paddingTop: 12, borderTop: '1px solid var(--hair)' }}>
          {next ? <span className="small muted grow ellipsis"><span className="strong" style={{ fontWeight: 600 }}>Next </span>{next.text}</span> : <span className="small muted">Last step</span>}
          {stepIdx > 0 && <Button size="sm" variant="quiet" icon="undo" onClick={backStep}>Back</Button>}
        </div>
      )}
    </Group>
  ) : (
    <Group className="cook-step">
      <div className="hstack" style={{ gap: 10 }}><Icon name="checkCircle" size={24} style={{ color: 'var(--good)' }} /><span className="strong" style={{ fontSize: 18 }}>All cooked</span></div>
      <div className="small muted" style={{ lineHeight: 1.5 }}>Let it cool a little, then split it into containers as below. Keeps in the fridge for up to 4 days.</div>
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
              trailing={<span className="gro-qty"><span className="num">{p.main}</span>{p.alt && <span className="alt">{p.alt}</span>}</span>} />
          );
        })}
      </Group>
      {merged.spices.length > 0 && <div className="note">Seasoning: {merged.spices.map((s) => `${s.name} (${spiceDisplay(s.totalGrams)})`).join(', ')}</div>}
    </Section>
  );

  const portion = (
    <Section label="Portion it out">
      <Group>
        {batch.map((b) => (
          <Row key={b.mi} title={b.meal.name} sub={`${plural(b.portions, 'container')} · ${b.days.map((d) => SHORT[d]).join(', ')}`}
            trailing={<span className="kcal"><span className="num">{fmtInt(b.meal.totalMacros.calories)}</span><span>kcal each</span></span>} />
        ))}
      </Group>
    </Section>
  );

  return (
    <div className={cx('page', desktop && 'mid')}>
      <PageHead back={backBtn} title={`${ops.daysText(members.map((m) => m.di))} batch`}
        sub={`Cook day${cookOn != null ? ` · ${DAYS_NAMES[cookOn]}` : ''} · ${plural(batch.length, 'recipe')} · ${plural(totalPortions, 'portion')}`} />
      <div className="stack-sm">
        <div className="hstack between small">
          <span className="strong">{allDone ? 'All steps done' : `Step ${stepIdx + 1} of ${steps.length}`}</span>
          <span className="muted">{allDone ? '' : minutesLeft ? `about ${minutesLeft} min of timers left` : ''}</span>
        </div>
        <div className="progress"><i style={{ width: `${(stepIdx / Math.max(1, steps.length)) * 100}%` }} /></div>
      </div>
      {desktop ? (
        <div className="home-cols" style={{ gridTemplateColumns: 'minmax(0, 1fr) 360px' }}>
          <div className="stack-lg">{stepCard}{portion}</div>
          {getOut}
        </div>
      ) : (
        <>{stepCard}{getOut}{portion}</>
      )}
      <div className="note">Fresh meals aren't part of the batch — they're cooked on their own day.</div>
    </div>
  );
}
