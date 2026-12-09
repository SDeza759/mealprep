import { useMemo, useState } from 'react';
import { Group, Row, Section, Check, Bar, Button, IconButton, MenuButton, Empty, Stepper, cx, useToast } from '../ui/index.jsx';
import { usePlansDoc, useDayGroups, useSettings, useRangeActions } from './hooks.js';
import { useSelectedDate } from './selection.js';
import { groceryForWindow } from './grocery.js';
import { groceryParts, groceryText } from './amounts.js';
import { fmtRange, plural } from './common.js';

// The shopping list for a rolling window: from the selected day, for the same dates Generate fills
// — the days you set, run on to the end of the last batch, so a cook day is never short.
// Check-offs live on the plans document so they survive moving between days.
export default function GroceryView() {
  const [date] = useSelectedDate();
  const [plans, setPlans] = usePlansDoc();
  const [dg] = useDayGroups();
  const [settings, patchSettings] = useSettings();
  const toast = useToast();
  const [showUses, setShowUses] = useState(false);
  const { rangeFor } = useRangeActions();
  const steps = settings.planDays || 7;
  const n = rangeFor(date, steps).n;

  const { list, scoops, planned } = useMemo(() => groceryForWindow(plans, dg, date, n), [plans, dg, date, n]);
  const checked = plans.groceryChecked || {};
  const names = [...list.flatMap((s) => s.items.map((i) => i.name)), ...(scoops ? ['Protein Powder'] : [])];
  const total = names.length;
  const done = names.filter((k) => checked[k]).length;

  const toggle = (name) => setPlans((prev) => {
    const next = { ...(prev.groceryChecked || {}) };
    if (next[name]) delete next[name]; else next[name] = true;
    return { ...prev, groceryChecked: next };
  });
  const clearChecks = () => setPlans((prev) => ({ ...prev, groceryChecked: {} }));

  const text = () => {
    const lines = [`Groceries · ${fmtRange(date, n)}`, ''];
    list.forEach((section) => {
      lines.push(section.category.toUpperCase());
      section.items.forEach((item) => lines.push(`${checked[item.name] ? '✓' : '•'} ${item.name} — ${groceryText(item, settings.units)}`));
      lines.push('');
    });
    if (scoops > 0) lines.push('SUPPLEMENTS', `• Protein powder — ${plural(scoops, 'scoop')}`, '');
    return lines.join('\n').trim();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); toast('List copied.', { kind: 'ok' }); }
    catch { toast('Could not copy — the browser blocked the clipboard.', { kind: 'warn' }); }
  };
  const share = async () => {
    try { if (navigator.share) await navigator.share({ title: 'Groceries', text: text() }); else await copy(); }
    catch (err) { if (!err || err.name !== 'AbortError') toast('Sharing failed.', { kind: 'warn' }); }
  };

  const item = (name, label, parts, uses) => {
    const on = !!checked[name];
    return (
      <Row key={name} nested compact className={cx('gro-row', on && 'on')} onClick={() => toggle(name)}
        leading={<Check on={on} onChange={() => toggle(name)} label={`${label} in the cart`} />}
        title={label} sub={showUses ? uses : null}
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
            {done > 0 && <Button size="sm" variant="quiet" onClick={clearChecks}>Uncheck all</Button>}
            <IconButton icon="share" label="Share the list" size="sm" filled onClick={share} />
            <MenuButton label="More list options" title="Grocery list" items={[
              { label: 'Copy as text', icon: 'copy', onClick: copy },
              { label: showUses ? 'Hide recipes' : 'Show which recipes use each item', icon: 'book', onClick: () => setShowUses(!showUses) },
            ]} />
          </div>
          <div className="gro-cols">
            {list.map((section) => (
              <Section key={section.category} label={section.category}>
                <Group>{section.items.map((it) => item(it.name, it.name, groceryParts(it, settings.units), [...new Set(it.appearances)].join(', ')))}</Group>
              </Section>
            ))}
            {scoops > 0 && (
              <Section label="Supplements">
                <Group>{item('Protein Powder', 'Protein powder', { main: plural(scoops, 'scoop'), alt: null }, `Protein shake on ${plural(scoops, 'day')}`)}</Group>
              </Section>
            )}
          </div>
        </>
      )}
    </>
  );
}
