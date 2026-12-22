import { useState } from 'react';
import { DAYS_NAMES, RECIPE_COOKING_DATA, COOK_FRESH, round1 } from '../core/index.js';
import { mealScale, scaleStep } from './kitchen.js';
import { fmtInt } from '../core/display.js';
import { Sheet, Button, IconButton, Stepper, Toggle, Check, Section, Group, Row, Icon } from '../ui/index.jsx';
import { MACROS, fmtShortDate, fmtDaySpan } from './common.js';
import { parseIso, weekStartOf } from './dates.js';
import { useFavorites, useSettings, useDayGroups, useUnits, useLog, usePlansDoc } from './hooks.js';
import { eatenOn } from './log.js';
import { addDaysIso } from './dates.js';
import { batchCookDay } from '../core/planOps.js';
import { amountParts } from './amounts.js';

export function MacroTiles({ m }) {
  return (
    <div className="macro-tiles">
      <div className="mtile"><span className="num">{fmtInt(m.calories)}</span><span className="mtile-label">kcal</span></div>
      {MACROS.map((x) => (
        <div key={x.key} className="mtile">
          <span className="num">{Math.round(m[x.key])}<span className="unit">g</span></span>
          <span className="mtile-label"><span className="mdot" style={{ '--c': x.color }} />{x.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Ingredients({ ingredients, units, scaledNote = false }) {
  const [open, setOpen] = useState(false);
  const main = ingredients.filter((x) => !x.isSpice);
  const spices = ingredients.filter((x) => x.isSpice);
  return (
    <>
      <div className="ing-list">
        {main.map((ing, i) => {
          const a = amountParts(ing, units);
          return (
            <div key={i} className="ing">
              <span>{ing.name}</span>
              <span className="ing-amt">{a.main}{a.alt && <span className="muted" style={{ fontWeight: 500, fontSize: 13, marginLeft: 6 }}>{a.alt}</span>}</span>
            </div>
          );
        })}
      </div>
      {spices.length > 0 && (
        <div className="small muted" style={{ lineHeight: 1.5 }}>
          <span className="strong" style={{ fontWeight: 600 }}>Seasoning </span>
          {spices.map((s) => `${s.name} (${amountParts(s, units).main})`).join(', ')}
        </div>
      )}
      <button type="button" className="disclose" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} stroke={2.25} />Nutrition per ingredient
      </button>
      {open && (
        <table className="ing-table">
          <thead><tr><th>Ingredient</th><th>g</th><th>kcal</th><th>C</th><th>P</th><th>F</th></tr></thead>
          <tbody>
            {main.map((ing, i) => (
              <tr key={i}>
                <td>{ing.name}{scaledNote && ing.adjustment && <div className="tiny muted">{ing.adjustment.replace(/ for macro balance$/, '')}</div>}</td>
                <td>{Math.round(ing.grams)}</td><td>{round1(ing.calories)}</td><td>{round1(ing.carbs)}</td><td>{round1(ing.protein)}</td><td>{round1(ing.fat)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// `factor` scales the cooking liquid a step names to the meal's real size (1 = as written).
export function Steps({ cook, factor = 1 }) {
  if (!cook || !cook.steps || !cook.steps.length) return <div className="small muted">No written steps for this recipe.</div>;
  return <ol className="steps">{cook.steps.map((s, i) => <li key={i}>{scaleStep(s, factor)}</li>)}</ol>;
}

// One planned meal. mode 'home' logs (eaten); mode 'plan' edits — cook ahead or fresh, per-day eaten
// and portions, swap, remove. `days` lists the block's days ({ ws, di, iso }) for the per-day rows; a
// block can run over the weekend into the next week document, so each row reads its own through
// `docFor(ws)` and writes through `actionsFor(ws)`.
export default function MealDetailSheet({ mode = 'plan', planDoc, di, mi, iso, days, onClose, actions, onSwap, docFor, actionsFor }) {
  const [favorites, toggleFav] = useFavorites();
  const [settings] = useSettings();
  const [dg] = useDayGroups();
  const units = useUnits();
  const log = useLog();
  const [plans] = usePlansDoc();
  const day = planDoc && planDoc.days[di];
  const meal = day && day.meals[mi];
  if (!meal) return null;
  const key = `${di}-${mi}`;
  const isFresh = planDoc.tags[key] === 'fresh';
  const cook = RECIPE_COOKING_DATA[meal.originalName];
  const isFav = !!favorites[meal.originalName];
  const cookDay = batchCookDay(plans.weeks, units, dg.cookDays, planDoc.weekStart || (iso ? weekStartOf(iso) : null), di);
  const cookName = cookDay != null ? DAYS_NAMES[cookDay] : null;
  const list = days && days.length ? days : [{ di, iso }];
  const when = list.length > 1 && list[0].iso ? fmtDaySpan(list[0].iso, list[list.length - 1].iso) : list[0].iso ? fmtShortDate(parseIso(list[0].iso)) : DAYS_NAMES[di];
  const rowDoc = (x) => (x.ws && docFor ? docFor(x.ws) : planDoc);
  const rowActions = (x) => (x.ws && actionsFor ? actionsFor(x.ws) : actions);
  const eatenAt = (x) => {
    const doc = rowDoc(x);
    const when = x.iso || (doc.weekStart ? addDaysIso(doc.weekStart, x.di) : null);
    return !!when && !!eatenOn(log, when, doc.days[x.di]).slots[mi];
  };
  const isEaten = eatenAt({ di, iso });

  const footer = mode === 'home'
    ? <Button block variant={isEaten ? 'secondary' : 'primary'} icon={isEaten ? 'checkCircle' : 'check'} onClick={() => actions.toggleEaten(di, mi)}>{isEaten ? 'Eaten' : 'Mark eaten'}</Button>
    : (
      <>
        <Button icon="trash" variant="danger" onClick={() => { actions.remove(di, mi); onClose(); }}>Remove</Button>
        <Button block icon="swap" onClick={() => onSwap(di, mi)}>Swap recipe</Button>
      </>
    );

  return (
    <Sheet open onClose={onClose} title={meal.name} subtitle={[meal.variantLabel, meal.cuisine, when].filter(Boolean).join(' · ')}
      headRight={<IconButton icon="star" label={isFav ? 'Remove from favorites' : 'Add to favorites'} size="sm" filled on={isFav} onClick={() => toggleFav(meal.originalName)} />}
      footer={footer}>
      <MacroTiles m={meal.totalMacros} />

      {mode === 'plan' && (
        <>
          <Group>
            <Row title="Cook ahead" sub={/fish/.test(COOK_FRESH[meal.originalName] || '') ? `${COOK_FRESH[meal.originalName] === 'raw fish' ? 'Raw' : 'Rare'} fish: make it the day you eat it` : isFresh ? 'Off — cooked fresh on the day, not part of Cook day' : cookName ? `Batch-cooked ${cookName} with the rest` : 'Batch-cooked with the rest'}
              trailing={<Toggle on={!isFresh} onChange={() => actions.toggleTag(di, mi)} label="Cook ahead" />} />
          </Group>
          <Section label={list.length > 1 ? 'Days' : 'Day'} right={<span className="tiny muted">Eaten · portions</span>}>
            <Group>
              {list.map((x) => {
                const doc = rowDoc(x);
                const act = rowActions(x);
                const portions = (doc.servings && doc.servings[`${x.di}-${mi}`]) || 1;
                const eaten = eatenAt(x);
                return (
                  <Row key={x.iso || x.di} compact leading={<Check on={eaten} onChange={() => act.toggleEaten(x.di, mi)} label={`Eaten on ${DAYS_NAMES[x.di]}`} />}
                    title={x.iso ? fmtShortDate(parseIso(x.iso)) : DAYS_NAMES[x.di]} sub={eaten ? 'Eaten' : null}
                    trailing={<Stepper value={portions} onChange={(v) => act.setServing(x.di, mi, v)} min={1} max={12} unit="portions" unitOne="portion" ariaLabel={`Portions on ${DAYS_NAMES[x.di]}`} />} />
                );
              })}
            </Group>
            <div className="note">Extra portions add to the grocery list and Cook day — handy when you cook for two.</div>
          </Section>
        </>
      )}

      <Section label="Ingredients" right={cook && <span className="small muted">Prep {cook.prepTime} · Cook {cook.cookTime}</span>}>
        <Ingredients ingredients={meal.ingredients} units={settings.units} scaledNote />
      </Section>

      <Section label="Steps">
        <Steps cook={cook} factor={mealScale(meal)} />
      </Section>
    </Sheet>
  );
}

