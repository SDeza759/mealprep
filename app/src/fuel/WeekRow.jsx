import { useEffect, useRef, useState } from 'react';
import { DAYS_NAMES } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { Button, Icon, IconButton, Ring, cx, useIsDesktop } from '../ui/index.jsx';
import { SHORT, fmtDayDate, fmtRange, plural } from './common.js';
import { addDaysIso, parseIso, todayIso, weekdayIndex } from './dates.js';
import { dayOf, weekOf } from './derive.js';
import { eatenOn, targetsOn } from './log.js';
import DatePick from './DatePick.jsx';

const MAX_WEEKS = 52; // how far the arrows page, either side of today

// Which 7-day window (counted from today, 0 = today … today+6) holds a date.
const windowOf = (iso, today) => Math.floor(Math.round((parseIso(iso) - parseIso(today)) / 86400000) / 7);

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
    onTarget: ops.zoneCheck(e.totals, targetsOn({ log, week: weekOf(plans, iso), di, iso, today: todayIso(), T })).ok,
  };
}

function statusOf(x, today) {
  if (x.kind === 'free') return 'Off';
  if (x.kind === 'none') return 'No plan';
  if (x.iso > today) return plural(x.meals, 'meal');
  if (x.done) return 'Done';
  if (x.iso === today) return `${x.planned - x.count} left`;
  return `${x.count} of ${x.planned}`;
}

// Home's days: seven tiles that START AT TODAY (today on the left, then the next six days) — not a
// Monday-to-Sunday calendar week. Every day shows a ring that fills as its plan is eaten and a word
// for where it stands (Done · 1 of 2 · 2 left · 3 meals · Off). A tap selects a day; the arrows (and
// a swipe on phones) page by seven days without changing the selection — one step back is the last
// seven days; "Pick a date" jumps anywhere. Planning ahead stays on Fuel and its continuous strip.
export default function WeekRow({ date, onSelect, plans, log, excluded, T }) {
  const desktop = useIsDesktop();
  const today = todayIso();
  const [win, setWin] = useState(() => windowOf(date, today));
  // A selection made elsewhere (Pick a date, History, Today): show the window that holds it.
  useEffect(() => { setWin(windowOf(date, today)); }, [date, today]);
  const touch = useRef(null);
  const start = addDaysIso(today, 7 * win);

  const shift = (k) => setWin((w) => Math.max(-MAX_WEEKS, Math.min(MAX_WEEKS, w + k)));
  const goToday = () => { onSelect(today); setWin(0); };
  const away = date !== today || win !== 0;

  const days = Array.from({ length: 7 }, (_, i) => dayInfo(plans, log, excluded, T, addDaysIso(start, i)));
  const plannedDays = days.filter((x) => x.kind === 'plan');
  const label = win === 0 ? 'Next 7 days' : win === -1 ? 'Last 7 days' : fmtRange(start, 7);
  // Looking ahead it counts what is planned; looking back, how many of those days landed on target.
  const summary = !plannedDays.length ? 'Nothing planned'
    : win >= 0 ? `${plural(plannedDays.length, 'day')} planned`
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
          <IconButton icon="chevronLeft" size="sm" label="Earlier days" onClick={() => shift(-1)} />
          <IconButton icon="chevronRight" size="sm" label="Later days" onClick={() => shift(1)} />
          <DatePick date={date} onSelect={onSelect} plans={plans} log={log} excluded={excluded} T={T} />
        </div>
      </div>
      <div key={start} className="wkrow fade-in"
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
