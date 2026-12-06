import { useEffect, useRef, useState } from 'react';
import { DAYS_NAMES } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { Button, Icon, IconButton, Ring, cx, useIsDesktop } from '../ui/index.jsx';
import { SHORT, fmtDayDate, fmtRange, plural } from './common.js';
import { addDaysIso, parseIso, todayIso, weekStartOf, weekdayIndex } from './dates.js';
import { dayOf } from './derive.js';
import { eatenOn } from './log.js';
import DatePick from './DatePick.jsx';

const MAX_WEEKS = 52; // how far the arrows page, either side of this week

// One day of the row: what it holds and how much of it was eaten.
function dayInfo(plans, log, excluded, T, iso) {
  const di = weekdayIndex(iso);
  const day = dayOf(plans, iso);
  if (!(day && day.meals.length)) return { iso, di, kind: excluded.includes(di) ? 'free' : 'none' };
  const e = eatenOn(log, iso, day);
  return {
    iso, di, kind: 'plan', meals: day.meals.length, count: e.count, planned: e.planned,
    frac: day.totals.calories > 0 ? Math.min(1, e.totals.calories / day.totals.calories) : 0,
    done: e.planned > 0 && e.count >= e.planned,
    onTarget: ops.zoneCheck(e.totals, T).ok,
  };
}

function statusOf(x, today) {
  if (x.kind === 'free') return 'Free';
  if (x.kind === 'none') return 'No plan';
  if (x.iso > today) return plural(x.meals, 'meal');
  if (x.done) return 'Done';
  if (x.iso === today) return `${x.planned - x.count} left`;
  return `${x.count} of ${x.planned}`;
}

// Home's days: one calendar week, Monday to Sunday. Every day shows a ring that fills as its plan is
// eaten and a word for where it stands (Done · 1 of 2 · 2 left · 3 meals · Free). A tap selects a day;
// the arrows (and a swipe on phones) page by week without changing the selection; "Pick a date" jumps
// anywhere. Planning ahead stays on Fuel, which keeps its continuous strip.
export default function WeekRow({ date, onSelect, plans, log, excluded, T }) {
  const desktop = useIsDesktop();
  const today = todayIso();
  const cur = weekStartOf(today);
  const [ws, setWs] = useState(() => weekStartOf(date));
  // A selection made elsewhere (Pick a date, History, Today): show its week.
  useEffect(() => { setWs(weekStartOf(date)); }, [date]);
  const touch = useRef(null);

  const shift = (k) => setWs((w) => {
    const next = addDaysIso(w, 7 * k);
    return next < addDaysIso(cur, -7 * MAX_WEEKS) || next > addDaysIso(cur, 7 * MAX_WEEKS) ? w : next;
  });
  const goToday = () => { onSelect(today); setWs(cur); };
  const away = date !== today || ws !== cur;

  const days = Array.from({ length: 7 }, (_, i) => dayInfo(plans, log, excluded, T, addDaysIso(ws, i)));
  const plannedDays = days.filter((x) => x.kind === 'plan');
  const label = ws === cur ? 'This week' : ws === addDaysIso(cur, -7) ? 'Last week' : ws === addDaysIso(cur, 7) ? 'Next week' : fmtRange(ws, 7);
  const summary = !plannedDays.length ? 'Nothing planned'
    : ws > cur ? `${plural(plannedDays.length, 'day')} planned`
      : `${plannedDays.filter((x) => x.onTarget).length} of ${plural(plannedDays.length, 'day')} on target`;
  const ring = desktop ? 46 : 36;

  return (
    <div className="stack-sm" style={{ gap: 10 }}>
      <div className="wkrow-head">
        <div className="stack-xs">
          <span className="wkrow-title">{label}</span>
          <span className="small muted">{summary}</span>
        </div>
        <div className="hstack-sm" style={{ gap: 4 }}>
          {away && <Button size="sm" variant="quiet" onClick={goToday}>Today</Button>}
          <IconButton icon="chevronLeft" size="sm" label="Previous week" onClick={() => shift(-1)} />
          <IconButton icon="chevronRight" size="sm" label="Next week" onClick={() => shift(1)} />
          <DatePick date={date} onSelect={onSelect} plans={plans} log={log} excluded={excluded} T={T} />
        </div>
      </div>
      <div key={ws} className="wkrow fade-in"
        onTouchStart={(e) => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; }}
        onTouchEnd={(e) => {
          const s = touch.current; touch.current = null;
          if (!s) return;
          const t = e.changedTouches[0]; const dx = t.clientX - s.x; const dy = t.clientY - s.y;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) shift(dx < 0 ? 1 : -1);
        }}>
        {days.map((x) => {
          const on = x.iso === date;
          const isToday = x.iso === today;
          const status = statusOf(x, today);
          const num = <span className="wkcell-num">{parseIso(x.iso).getDate()}</span>;
          return (
            <button key={x.iso} type="button" aria-pressed={on} onClick={() => onSelect(x.iso)}
              className={cx('wkcell', x.kind, on && 'on', isToday && 'today', x.done && 'done')}
              aria-label={`${DAYS_NAMES[x.di]} ${fmtDayDate(parseIso(x.iso))}${isToday ? ', today' : ''}: ${status}`}>
              <span className="wkcell-dow">{isToday ? 'Today' : SHORT[x.di]}</span>
              {x.kind === 'plan'
                ? <Ring size={ring} stroke={desktop ? 3.5 : 3} value={x.frac} max={1}>{num}</Ring>
                : <span className="wkcell-blank" style={{ width: ring, height: ring }}>{num}</span>}
              <span className="wkcell-status">{x.done && <Icon name="check" size={12} stroke={3} />}{status}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
