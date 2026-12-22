import { useMemo } from 'react';
import { Group, Row, Section, Check, Bar, Button, IconButton, Empty, Stepper, cx, useToast, useIsDesktop } from '../ui/index.jsx';
import { usePlansDoc, useDayGroups, useSettings, useRangeActions } from './hooks.js';
import { useSelectedDate } from './selection.js';
import { groceryForWindow } from './grocery.js';
import { groceryParts, groceryText } from './amounts.js';
import { needsFor, lineState, setBought, clearBought, POWDER } from './bought.js';
import { addDaysIso } from './dates.js';
import { fmtRange, plural } from './common.js';

// The shopping list for a rolling window: from the selected day, for the same dates Generate fills
// — the days you set, run on to the end of the last batch, so a cook day is never short.
// A tick covers the days on screen (bought.js): the next shop starts clean, a list that runs further
// asks only for what is still missing.
export default function GroceryView() {
  const [date] = useSelectedDate();
  const [plans, setPlans] = usePlansDoc();
  const [dg] = useDayGroups();
  const [settings, patchSettings] = useSettings();
  const toast = useToast();
  const desktop = useIsDesktop();
  const { rangeFor } = useRangeActions();
  const steps = settings.planDays || 7;
  const n = rangeFor(date, steps).n;

  const { list, scoops, planned } = useMemo(() => groceryForWindow(plans, dg, date, n), [plans, dg, date, n]);
  const to = addDaysIso(date, n - 1);
  const needs = useMemo(() => needsFor(plans, date, n), [plans, date, n]);
  const names = [...list.flatMap((s) => s.items.map((i) => i.name)), ...(scoops ? [POWDER] : [])];
  const lines = Object.fromEntries(names.map((k) => [k, lineState(plans.groceryChecked, k, needs[k], date, to)]));
  const total = names.length;
  const done = names.filter((k) => lines[k].done).length;
  const started = names.some((k) => lines[k].had > 0);
  // What to show for a line: all of it, or only the part not bought yet.
  const toBuy = (it) => (lines[it.name].done || !lines[it.name].had ? it : { ...it, totalGrams: lines[it.name].left });

  const toggle = (name) => setPlans((prev) => ({ ...prev, groceryChecked: setBought(prev.groceryChecked, name, needs[name], !lines[name].done, date, to) }));
  const clearChecks = () => setPlans((prev) => ({ ...prev, groceryChecked: clearBought(prev.groceryChecked, date, to) }));

  const powder = scoops && lines[POWDER].had && !lines[POWDER].done ? lines[POWDER].left : scoops;
  const text = () => {
    const out = [`Groceries · ${fmtRange(date, n)}`, ''];
    list.forEach((section) => {
      out.push(section.category.toUpperCase());
      section.items.forEach((item) => out.push(`${lines[item.name].done ? '✓' : '•'} ${item.name} — ${groceryText(toBuy(item), settings.units)}`));
      out.push('');
    });
    if (scoops > 0) out.push('SUPPLEMENTS', `${lines[POWDER].done ? '✓' : '•'} Protein powder — ${plural(powder, 'scoop')}`, '');
    return out.join('\n').trim();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); toast('List copied.', { kind: 'ok' }); }
    catch { toast('Could not copy — the browser blocked the clipboard.', { kind: 'warn' }); }
  };
  // Share hands the list to the device's share sheet; where there is none, Copy is the only button.
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const share = async () => {
    try { await navigator.share({ title: 'Groceries', text: text() }); }
    catch (err) { if (!err || err.name !== 'AbortError') toast('Sharing failed.', { kind: 'warn' }); }
  };

  const item = (name, label, parts) => {
    const { done: on, had } = lines[name];
    return (
      <Row key={name} nested compact className={cx('gro-row', on && 'on')} onClick={() => toggle(name)}
        leading={<Check on={on} onChange={() => toggle(name)} label={`${label} in the cart`} />}
        title={label} sub={had > 0 && !on ? 'More needed since you bought it' : null}
        trailing={<span className="gro-qty"><span className="num">{parts.main}</span>{parts.alt && <span className="alt">{parts.alt}</span>}</span>} />
    );
  };

  return (
    <>
      <div className="hstack between wrap" style={{ rowGap: 12 }}>
        <div className="stack-xs">
          <div className="strong" style={{ fontSize: 20, fontWeight: 700 }}>{fmtRange(date, n)}</div>
          <div className="small muted">{planned ? `${plural(planned, 'planned day')} · ${plural(total, 'item')}` : 'Nothing planned in these days'}</div>
        </div>
        <Stepper value={steps} onChange={(v) => patchSettings({ planDays: v })} min={1} max={28} unit="days" unitOne="day" ariaLabel="Days to shop for" />
      </div>
      {planned === 0 ? (
        <Group><Empty icon="cart" title="Nothing to buy yet">Plan some days on the Plan tab and the list builds itself, sorted by aisle.</Empty></Group>
      ) : (
        <>
          <div className="hstack">
            <div className="grow stack-sm">
              <div className="small"><span className="strong">{done}</span><span className="muted"> of {total} in the cart</span></div>
              <Bar value={done} target={total} thin color="var(--good)" />
            </div>
            {started && <Button size="sm" variant="quiet" onClick={clearChecks}>Uncheck all</Button>}
            {canShare && <IconButton icon="share" label="Share the list" size="sm" filled onClick={share} />}
            {desktop
              ? <Button size="sm" variant="secondary" icon="copy" onClick={copy}>Copy as text</Button>
              : <IconButton icon="copy" label="Copy as text" size="sm" filled onClick={copy} />}
          </div>
          <div className="gro-cols">
            {list.map((section) => (
              <Section key={section.category} label={section.category}>
                <Group>{section.items.map((it) => item(it.name, it.name, groceryParts(toBuy(it), settings.units)))}</Group>
              </Section>
            ))}
            {scoops > 0 && (
              <Section label="Supplements">
                <Group>{item(POWDER, 'Protein powder', { main: plural(powder, 'scoop'), alt: null })}</Group>
              </Section>
            )}
          </div>
        </>
      )}
    </>
  );
}
