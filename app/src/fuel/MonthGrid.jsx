import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { fmtInt } from '../core/display.js';
import * as ops from '../core/planOps.js';
import { Icon, IconButton, Button, cx } from '../ui/index.jsx';
import { MONTH_LONG, SHORT } from './common.js';
import { isoDate, parseIso, todayIso, weekStartOf, weekdayIndex, mondayOf } from './dates.js';
import { eatenOn, targetsOn } from './log.js';

const MAX_NAMES = 4;

export function monthOf(iso) { const d = parseIso(iso); return { y: d.getFullYear(), m: d.getMonth() }; }
// Six Monday-first rows covering the month (42 dates), so the grid never changes height.
export function monthCells(y, m) {
  const start = mondayOf(new Date(y, m, 1));
  return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
}

// The grid: weekday header plus 42 cells. Read-only on purpose — a click selects the day (the strip,
// Generate and the list follow) and a double-click opens its week. `compact` is the phone form:
// the date plus a dot for planned days, like the iPhone Calendar month. `range` { from, to } tints
// those dates (the days Generate will fill, or the days being saved); `ends` fills the last day's
// circle too, for a range the user picks end to end.
export function MonthCells({ y, m, date, onSelect, onOpenWeek, plans, log, excluded, T, compact = false, range = null, ends = false }) {
  const today = todayIso();
  const cells = useMemo(() => monthCells(y, m), [y, m]);
  const weeks = (plans && plans.weeks) || {};

  const info = (d) => {
    const iso = isoDate(d);
    const di = weekdayIndex(iso);
    const wk = weeks[weekStartOf(iso)];
    const day = wk && wk.days ? wk.days[di] : null;
    const planned = !!(day && day.meals && day.meals.length);
    const e = planned ? eatenOn(log, iso, day) : null;
    return {
      iso, out: d.getMonth() !== m, isFree: excluded.includes(di) && !planned, planned,
      names: planned ? day.meals.map((meal) => meal.name) : [],
      kcal: planned ? day.totals.calories : 0,
      warn: planned && !ops.zoneCheck(day.totals, targetsOn({ week: wk, di, iso, today, T })).ok,
      eaten: e ? e.count : 0, total: e ? e.planned : 0,
    };
  };

  return (
    <div className={cx('month', compact ? 'compact' : 'full')}>
      {SHORT.map((d) => <div key={d} className="month-dow">{compact ? d.slice(0, 1) : d}</div>)}
      {cells.map((d) => {
        const c = info(d);
        return (
          <button key={c.iso} type="button" aria-pressed={c.iso === date} aria-label={`${c.iso}${c.iso === today ? ', today' : ''}${c.isFree ? ', day off' : c.planned ? ', planned' : ''}`}
            className={cx('mcell', compact && 'compact', c.out && 'out', c.iso === date && 'on', c.iso === today && 'today', c.isFree && 'free',
              range && c.iso >= range.from && c.iso <= range.to && 'in', range && c.iso === range.from && 'in-a', range && c.iso === range.to && 'in-z',
              ends && range && c.iso === range.to && 'end')}
            onClick={() => onSelect(c.iso)} onDoubleClick={onOpenWeek ? () => onOpenWeek(c.iso) : undefined}>
            {compact ? (
              <>
                <span className="mcell-num">{d.getDate()}</span>
                <span className="sday-mark" style={{ background: c.planned ? undefined : 'transparent' }} />
              </>
            ) : (
              <>
                <div className="mcell-head">
                  <span className="mcell-num">{d.getDate()}</span>
                  {c.isFree && <span className="tiny dim">Off</span>}
                </div>
                {c.names.slice(0, MAX_NAMES).map((name, i) => <div key={i} className="mcell-meal">{name}</div>)}
                {c.names.length > MAX_NAMES && <div className="mcell-meal muted">+{c.names.length - MAX_NAMES} more</div>}
                {c.planned && (
                  <div className="mcell-foot">
                    <span className="num" style={{ fontSize: 14, color: 'var(--fg2)' }}>{fmtInt(c.kcal)}</span>
                    {c.warn && <Icon name="alert" size={13} style={{ color: 'var(--warn)' }} />}
                    {c.eaten > 0 && (
                      <span className="hstack-sm" style={{ gap: 2, marginLeft: 'auto', color: c.eaten === c.total ? 'var(--good)' : undefined }}>
                        <Icon name="check" size={12} stroke={2.6} />{c.eaten < c.total ? `${c.eaten}/${c.total}` : ''}
                      </span>
                    )}
                  </div>
                )}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

// Laptop month view: arrows and the month name on the left, Today and the Week | Month toggle right.
export default function MonthGrid({ date, onSelect, onOpenWeek, month, onMonth, plans, log, excluded, T, head, range }) {
  const today = todayIso();
  const shift = (k) => { const d = new Date(month.y, month.m + k, 1); onMonth({ y: d.getFullYear(), m: d.getMonth() }); };
  return (
    <div className="stack-sm" style={{ gap: 10 }}>
      <div className="strip-head">
        <div className="hstack-sm" style={{ gap: 2 }}>
          <IconButton icon="chevronLeft" label="Previous month" size="sm" onClick={() => shift(-1)} />
          <span className="strip-title" style={{ minWidth: 150, textAlign: 'center' }}>{MONTH_LONG[month.m]} {month.y}</span>
          <IconButton icon="chevronRight" label="Next month" size="sm" onClick={() => shift(1)} />
        </div>
        <div className="hstack-sm">
          {(date !== today || month.y !== monthOf(today).y || month.m !== monthOf(today).m) && <Button size="sm" variant="quiet" onClick={() => { onSelect(today); onMonth(monthOf(today)); }}>Today</Button>}
          {head}
        </div>
      </div>
      <MonthCells y={month.y} m={month.m} date={date} onSelect={onSelect} onOpenWeek={onOpenWeek} plans={plans} log={log} excluded={excluded} T={T} range={range} />
      <div className="tiny muted" style={{ padding: '0 2px' }}>Click a day to plan from it · double-click to see its week</div>
    </div>
  );
}

// Phone month view: compact grids a year either side of this month, swiped page by page like the
// day strip. Swiping changes the visible month only; the selection stays where it was.
const SPAN = 13;
export function MonthPager({ date, onSelect, month, onMonth, plans, log, excluded, T, head, range }) {
  const today = todayIso();
  const ref = useRef(null);
  const months = useMemo(() => {
    const base = monthOf(todayIso());
    return Array.from({ length: SPAN * 2 + 1 }, (_, i) => { const d = new Date(base.y, base.m + (i - SPAN), 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  }, []);
  const idx = months.findIndex((x) => x.y === month.y && x.m === month.m);
  const pageRef = useRef(idx < 0 ? SPAN : idx);
  const align = useCallback((p) => { const el = ref.current; if (el) el.scrollLeft = p * el.clientWidth; }, []);
  useLayoutEffect(() => { align(pageRef.current); }, [align]);
  useLayoutEffect(() => { if (idx >= 0 && idx !== pageRef.current) { pageRef.current = idx; align(idx); } }, [idx, align]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => align(pageRef.current));
    ro.observe(el);
    return () => ro.disconnect();
  }, [align]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let t;
    const onScroll = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const p = Math.round(el.scrollLeft / el.clientWidth);
        if (p !== pageRef.current && months[p]) { pageRef.current = p; onMonth(months[p]); }
      }, 120);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); clearTimeout(t); };
  }, [months, onMonth]);

  return (
    <div className="stack-sm" style={{ gap: 8 }}>
      <div className="strip-head">
        <span className="strip-title">{MONTH_LONG[month.m]} {month.y}</span>
        <div className="hstack-sm">
          {(date !== today || month.y !== monthOf(today).y || month.m !== monthOf(today).m) && <Button size="sm" variant="quiet" onClick={() => { onSelect(today); onMonth(monthOf(today)); }}>Today</Button>}
          {head}
        </div>
      </div>
      <div className="pager" ref={ref}>
        {months.map((mo) => (
          <div key={`${mo.y}-${mo.m}`} className="pager-page">
            <MonthCells y={mo.y} m={mo.m} date={date} onSelect={onSelect} plans={plans} log={log} excluded={excluded} T={T} compact range={range} />
          </div>
        ))}
      </div>
    </div>
  );
}
