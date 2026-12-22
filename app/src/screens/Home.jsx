import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DAYS_NAMES } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import * as ops from '../core/planOps.js';
import { Group, Section, Row, Ring, Bar, Check, Button, Empty, Icon, MacroDot, PageHead, cx, useIsDesktop } from '../ui/index.jsx';
import { usePlansDoc, useTargets, useDayGroups, useUnits, usePlanActions, useLog, uncheckLogged } from '../fuel/hooks.js';
import { useSelectedDate, useToday } from '../fuel/selection.js';
import { cooksOn } from '../fuel/kitchen.js';
import { targetsOn } from '../fuel/log.js';
import { weekStartOf, weekdayIndex, parseIso } from '../fuel/dates.js';
import { MACROS, MONTH_LONG, relDay, fmtFullDate, plural } from '../fuel/common.js';
import { eatenOn } from '../fuel/derive.js';
import { Kcal } from '../fuel/bits.jsx';
import WeekRow from '../fuel/WeekRow.jsx';
import MealDetailSheet from '../fuel/MealDetailSheet.jsx';

// Home = the day: what's left to eat and every planned meal with an eaten check. Opens on today;
// any day can be selected to catch up on checks. Planning lives on Fuel — one link away.
// Checks are read from the eaten log, so a meal checked off and later swapped out of the plan still
// counts — it is listed under the planned meals as checked.
export default function Home() {
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const [date, setDate] = useSelectedDate();
  const today = useToday();
  const weekStart = weekStartOf(date);
  const sel = weekdayIndex(date);
  const [plans] = usePlansDoc();
  const log = useLog();
  const planDoc = (plans.weeks && plans.weeks[weekStart]) || null;
  const targets = useTargets();
  const [dg] = useDayGroups();
  const units = useUnits();
  const actions = usePlanActions(weekStart);
  const [detail, setDetail] = useState(null);

  const T = targetsOn({ log, week: planDoc, di: sel, iso: date, today, T: targets }); // a past day keeps the targets it had
  const day = (planDoc && planDoc.days[sel]) || ops.EMPTY_DAY;
  const hasMeals = day.meals.length > 0;
  const isFree = dg.excluded.includes(sel);
  const cook = ops.batchCookDay(plans.weeks, units, dg.cookDays, weekStart, sel);
  const cookName = cook != null ? DAYS_NAMES[cook] : null;
  const e = eatenOn(log, date, hasMeals ? day : null);
  const eaten = e.totals;
  const left = T.calories - eaten.calories;
  // Landing within 5% is on target — the same rule the plan is built to — so 23 kcal past the number
  // is a day done, not a warning.
  const pct = T.calories > 0 ? eaten.calories / T.calories : 0;
  const over = pct > 1.05;
  const onTarget = !over && pct >= 0.95 && (left <= 0 || e.count >= e.planned);
  const past = date < today;
  const cooks = cooksOn(plans.weeks, units, dg.cookDays, date);
  const d = parseIso(date);
  const title = relDay(date);
  const sub = title === DAYS_NAMES[sel] ? `${MONTH_LONG[d.getMonth()]} ${d.getDate()}${d.getFullYear() !== new Date().getFullYear() ? `, ${d.getFullYear()}` : ''}` : fmtFullDate(d);

  const subFor = (mi) => {
    const fresh = planDoc && planDoc.tags[`${sel}-${mi}`] === 'fresh';
    const meal = day.meals[mi];
    const how = fresh ? 'Cook fresh' : cookName ? `Cooked ${cookName}` : 'Batch-cooked';
    return meal.variantLabel ? `${meal.variantLabel} · ${how}` : how;
  };

  const hero = (
    <Group pad>
      <div className="hero">
        <Ring size={desktop ? 140 : 124} stroke={11} value={eaten.calories} max={T.calories} color={over ? 'var(--warn)' : onTarget ? 'var(--good)' : 'var(--accent)'}>
          <div className="num" style={{ fontSize: desktop ? 38 : 34 }}>{fmtInt(onTarget ? eaten.calories : Math.abs(left))}</div>
          <div className="hero-ring-label">{onTarget ? 'on target' : over ? 'kcal over' : past ? 'kcal short' : 'kcal left'}</div>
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
        {hasMeals && <span>Plan {fmtInt(day.totals.calories)} kcal</span>}
      </div>
    </Group>
  );

  // Checked meals that are no longer in the plan (swapped out, removed, or the day was cleared).
  const extras = e.extras.map((x) => (
    <Row key={x.key} className="meal-row eaten" leading={<Check on onChange={() => uncheckLogged(date, x.key)} label={`${x.name} eaten`} />}
      title={x.name} sub={x.shake ? 'Checked off' : 'Checked off · no longer in the plan'} trailing={<Kcal value={x.calories} style={{ marginRight: 26 }} />} />
  ));

  // The batches cooked on this day: often a day off, when there is nothing else on this screen.
  const cookRows = cooks.length > 0 && (
    <Section label="Cook">
      <Group>
        {cooks.map((c) => (
          <Row key={`${c.ws}-${c.di}`} onClick={() => navigate(`/fuel/cook/${c.ws}/${c.di}`)} chevron
            leading={<Icon name={c.done ? 'checkCircle' : 'pot'} size={22} style={{ color: c.done ? 'var(--good)' : 'var(--accent)' }} />}
            title={`${c.done ? 'Cooked' : 'Cook'} for ${ops.daysText(c.isos.map(weekdayIndex))}`} sub={`${ops.listText(c.names)} · ${plural(c.portions, 'portion')}`} />
        ))}
      </Group>
    </Section>
  );

  let meals;
  if (!hasMeals && isFree) {
    meals = <Group><Empty icon="sun" title="Day off">No meals are planned on {DAYS_NAMES[sel]}s. Eat as you like.</Empty>{extras}</Group>;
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
      <PageHead title={title} sub={sub} />
      <WeekRow date={date} onSelect={setDate} plans={plans} log={log} excluded={dg.excluded} T={T} />
      <div className="home-cols">
        {hero}
        <div className="stack-lg">
          {cookRows}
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
