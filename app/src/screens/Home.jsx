import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DAYS_NAMES } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import * as ops from '../core/planOps.js';
import { Group, Section, Row, Ring, Bar, Check, Button, Empty, Icon, MacroDot, PageHead, cx, useIsDesktop } from '../ui/index.jsx';
import { usePlansDoc, useTargets, useDayGroups, useUnits, usePlanActions, useLog, uncheckLogged } from '../fuel/hooks.js';
import { useSelectedDate } from '../fuel/selection.js';
import { weekStartOf, weekdayIndex, parseIso, todayIso } from '../fuel/dates.js';
import { MACROS, MONTH_LONG, relDay, fmtFullDate } from '../fuel/common.js';
import { eatenOn, dayOf } from '../fuel/derive.js';
import { Kcal } from '../fuel/bits.jsx';
import DayStrip from '../fuel/DayStrip.jsx';
import MealDetailSheet from '../fuel/MealDetailSheet.jsx';

// Home = the day: what's left to eat and every planned meal with an eaten check. Opens on today;
// any day can be selected to catch up on checks. Planning lives on Fuel — one link away.
// Checks are read from the eaten log, so a meal checked off and later swapped out of the plan still
// counts — it is listed under the planned meals as checked.
export default function Home() {
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const [date, setDate] = useSelectedDate();
  const weekStart = weekStartOf(date);
  const sel = weekdayIndex(date);
  const [plans] = usePlansDoc();
  const log = useLog();
  const planDoc = (plans.weeks && plans.weeks[weekStart]) || null;
  const T = useTargets();
  const [dg] = useDayGroups();
  const units = useUnits();
  const actions = usePlanActions(weekStart);
  const [detail, setDetail] = useState(null);
  const [goToday, setGoToday] = useState(null); // set by the strip while today is not in view

  const day = (planDoc && planDoc.days[sel]) || ops.EMPTY_DAY;
  const hasMeals = day.meals.length > 0;
  const isFree = dg.excluded.includes(sel);
  const unit = ops.unitForDay(units, sel);
  const cook = unit ? dg.cookDays[unit.lead] : null;
  const cookName = cook != null && cook !== '' ? DAYS_NAMES[cook] : null;
  const e = eatenOn(log, date, hasMeals ? day : null);
  const eaten = e.totals;
  const left = T.calories - eaten.calories;
  const over = left < 0;
  const past = date < todayIso();
  const d = parseIso(date);
  const title = relDay(date);
  const sub = title === DAYS_NAMES[sel] ? `${MONTH_LONG[d.getMonth()]} ${d.getDate()}${d.getFullYear() !== new Date().getFullYear() ? `, ${d.getFullYear()}` : ''}` : fmtFullDate(d);

  // Strip: a ring per planned day showing how much of its plan is eaten.
  const info = (iso) => {
    const dd = dayOf(plans, iso);
    const planned = !!(dd && dd.meals.length);
    const free = dg.excluded.includes(weekdayIndex(iso));
    if (!planned) return { planned, free, progress: null };
    const x = eatenOn(log, iso, dd);
    return { planned, free, progress: dd.totals.calories > 0 ? x.totals.calories / dd.totals.calories : 0 };
  };

  const subFor = (mi) => {
    const fresh = planDoc && planDoc.tags[`${sel}-${mi}`] === 'fresh';
    const meal = day.meals[mi];
    const how = fresh ? 'Cook fresh' : cookName ? `Cooked ${cookName}` : 'Batch-cooked';
    return meal.variantLabel ? `${meal.variantLabel} · ${how}` : how;
  };

  const hero = (
    <Group pad>
      <div className="hero">
        <Ring size={desktop ? 140 : 124} stroke={11} value={eaten.calories} max={T.calories} color={over ? 'var(--warn)' : 'var(--accent)'}>
          <div className="num" style={{ fontSize: desktop ? 38 : 34 }}>{fmtInt(Math.abs(left))}</div>
          <div className="hero-ring-label">{over ? 'kcal over' : past ? 'kcal short' : 'kcal left'}</div>
        </Ring>
        <div className="macro-rows grow">
          {MACROS.map((m) => (
            <div key={m.key} className="macro-row">
              <span className="macro-name"><MacroDot color={m.color} />{m.label}</span>
              <span className="macro-val"><span className="num">{Math.round(eaten[m.key])}</span> / {Math.round(T[m.tKey])} g</span>
              <Bar value={eaten[m.key]} target={T[m.tKey]} color={m.color} />
            </div>
          ))}
        </div>
      </div>
      <div className="hero-foot">
        <span><span className="strong">{fmtInt(eaten.calories)}</span> of {fmtInt(T.calories)} kcal eaten</span>
        {hasMeals && !isFree && <span>Plan {fmtInt(day.totals.calories)} kcal</span>}
      </div>
    </Group>
  );

  // Checked meals that are no longer in the plan (swapped out, removed, or the day was cleared).
  const extras = e.extras.map((x) => (
    <Row key={x.key} className="meal-row eaten" leading={<Check on onChange={() => uncheckLogged(date, x.key)} label={`${x.name} eaten`} />}
      title={x.name} sub={x.shake ? 'Checked off' : 'Checked off · no longer in the plan'} trailing={<Kcal value={x.calories} style={{ marginRight: 26 }} />} />
  ));

  let meals;
  if (!hasMeals && isFree) {
    meals = <Group><Empty icon="sun" title="Free day">Nothing is planned on {DAYS_NAMES[sel]}s. Eat as you like.</Empty>{extras}</Group>;
  } else if (!hasMeals) {
    meals = (
      <Group>
        <Empty icon="fuel" title={`Nothing planned for ${title === 'Today' ? 'today' : DAYS_NAMES[sel]}`}
          actions={<Button variant="primary" icon="fuel" onClick={() => navigate('/fuel')}>Plan meals</Button>}>
          Plan a few days on Fuel and your meals show up here.
        </Empty>
        {extras}
      </Group>
    );
  } else {
    meals = (
      <Group>
        {day.meals.map((meal, mi) => {
          const on = e.slots[mi];
          return (
            <Row key={`${mi}-${meal.name}`} nested className={cx('meal-row', on && 'eaten')} onClick={() => setDetail({ di: sel, mi })} chevron
              leading={<Check on={on} onChange={() => actions.toggleEaten(sel, mi)} label={`${meal.name} eaten`} />}
              title={meal.name} sub={subFor(mi)} trailing={<Kcal value={meal.totalMacros.calories} />} />
          );
        })}
        {day.proteinShake && (
          <Row className={cx('meal-row', e.shake && 'eaten')}
            leading={<Check on={e.shake} onChange={() => actions.toggleEaten(sel, day.meals.length)} label="Protein shake eaten" />}
            title="Protein shake" sub="1 scoop, any time" trailing={<Kcal value={day.proteinShake.calories} style={{ marginRight: 26 }} />} />
        )}
        {extras}
      </Group>
    );
  }

  return (
    <div className={cx('page', desktop && 'mid')}>
      <PageHead title={title} sub={sub} actions={goToday && <Button size="sm" onClick={goToday}>Today</Button>} />
      <DayStrip date={date} onSelect={setDate} info={info} rings head={false} onTodayAway={(fn) => setGoToday(() => fn)} />
      <div className="home-cols">
        {hero}
        <div className="stack-lg">
          <Section label="Meals" right={hasMeals && <span className="small muted">{e.count} of {e.planned} eaten</span>}>
            {meals}
          </Section>
          {(hasMeals || isFree) && (
            <Group>
              <Row onClick={() => navigate('/fuel')} chevron leading={<Icon name="fuel" size={20} style={{ color: 'var(--accent)' }} />}
                title="Meal plan" sub="Swap meals, groceries, cook day" />
            </Group>
          )}
        </div>
      </div>
      {detail && planDoc && <MealDetailSheet mode="home" planDoc={planDoc} di={detail.di} mi={detail.mi} iso={date} onClose={() => setDetail(null)} actions={actions} />}
    </div>
  );
}
