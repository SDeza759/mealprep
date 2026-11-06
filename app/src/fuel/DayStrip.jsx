import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DAYS_NAMES } from '../core/index.js';
import { IconButton, cx, useIsDesktop } from '../ui/index.jsx';
import { MONTHS, MONTH_LONG, SHORT, fmtDayDate } from './common.js';
import { isoDate, addDays, mondayOf, parseIso, todayIso, weekStartOf, weekdayIndex } from './dates.js';

// One continuous row of days, a year either side of this week, scrolled freely (snaps per day).
// Selecting is a tap. Arrows (laptop) and swipes (phone) only move the strip — never the selection.
// The head row names the month(s) on screen, offers Today when today is off screen or not selected,
// and holds whatever the caller passes as `right`. `head={false}` drops that row; then `onTodayAway(fn|null)`
// hands the caller a "go to today" function whenever today is not selected or is scrolled off screen.
// `info(iso)` → { planned, free, progress } — `progress` (0–1, or null) draws a ring around the date
// (Home: how much of the day's plan is eaten); otherwise planned days get a dot.
const SPAN = 52 * 7;

function MiniRing({ frac }) {
  const r = 18.5, c = 2 * Math.PI * r;
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r={r} fill="none" stroke="var(--track)" strokeWidth="2.5" />
      {frac > 0 && <circle cx="20" cy="20" r={r} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${c * Math.min(1, frac)} ${c}`} transform="rotate(-90 20 20)" />}
    </svg>
  );
}

export default function DayStrip({ date, onSelect, info, right = null, rings = false, head = true, onTodayAway }) {
  const desktop = useIsDesktop();
  const perView = desktop ? 14 : 7;
  const ref = useRef(null);
  const days = useMemo(() => {
    const base = mondayOf(new Date());
    return Array.from({ length: SPAN * 2 + 7 }, (_, i) => isoDate(addDays(base, i - SPAN)));
  }, []);
  const today = todayIso();
  const [cellW, setCellW] = useState(0);
  const [firstVis, setFirstVis] = useState(() => Math.max(0, days.indexOf(weekStartOf(date))));
  const ready = cellW > 0;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setCellW(Math.max(36, el.clientWidth / perView));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [perView]);

  const scrollToIndex = useCallback((i, smooth) => {
    const el = ref.current;
    if (!el || !ready) return;
    const idx = Math.max(0, Math.min(days.length - perView, i));
    el.scrollTo({ left: idx * cellW, behavior: smooth ? 'smooth' : 'auto' });
    setFirstVis(idx);
  }, [ready, cellW, days.length, perView]);

  // First paint and any width change: the selected day's week starts at the left edge.
  useLayoutEffect(() => { if (ready) scrollToIndex(days.indexOf(weekStartOf(date)), false); }, [ready, cellW]); // eslint-disable-line react-hooks/exhaustive-deps
  // A selection made elsewhere (Today, the month grid, History) that is off screen: bring its week in.
  useEffect(() => {
    if (!ready) return;
    const i = days.indexOf(date);
    if (i >= 0 && (i < firstVis || i > firstVis + perView - 1)) scrollToIndex(days.indexOf(weekStartOf(date)), true);
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let t;
    const onScroll = () => { clearTimeout(t); t = setTimeout(() => { if (ready) setFirstVis(Math.round(el.scrollLeft / cellW)); }, 80); };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); clearTimeout(t); };
  }, [ready, cellW]);

  const clamp = (i) => Math.max(0, Math.min(days.length - 1, i));
  const a = parseIso(days[clamp(firstVis)]);
  const b = parseIso(days[clamp(firstVis + perView - 1)]);
  const label = a.getMonth() === b.getMonth() ? `${MONTH_LONG[a.getMonth()]} ${a.getFullYear()}`
    : a.getFullYear() === b.getFullYear() ? `${MONTHS[a.getMonth()]} – ${MONTHS[b.getMonth()]} ${a.getFullYear()}`
      : `${MONTHS[a.getMonth()]} ${a.getFullYear()} – ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  const todayIdx = days.indexOf(today);
  const showToday = date !== today || todayIdx < firstVis || todayIdx > firstVis + perView - 1;
  const goToday = () => { onSelect(today); scrollToIndex(days.indexOf(weekStartOf(today)), true); };
  useEffect(() => { if (onTodayAway) onTodayAway(showToday ? goToday : null); }, [showToday, ready, cellW]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stack-sm" style={{ gap: 8 }}>
      {head && (
        <div className="strip-head">
          <span className="strip-title">{label}</span>
          <div className="hstack-sm">
            {showToday && <button type="button" className="btn btn-sm btn-quiet" onClick={goToday}>Today</button>}
            {right}
          </div>
        </div>
      )}
      <div className="strip-wrap">
        {desktop && <IconButton icon="chevronLeft" label="Earlier days" size="sm" onClick={() => scrollToIndex(firstVis - 7, true)} />}
        <div className="strip grow" ref={ref} style={{ '--dayw': `${cellW}px` }}>
          {days.map((iso) => {
            const d = weekdayIndex(iso);
            const it = info(iso);
            const isToday = iso === today;
            const on = iso === date;
            const showRing = rings && it.planned && !it.free;
            return (
              <button key={iso} type="button" onClick={() => onSelect(iso)} aria-pressed={on}
                className={cx('sday', on && 'on', isToday && 'today', it.free && 'free', !rings && it.planned && 'planned', rings && 'ringed')}
                aria-label={`${DAYS_NAMES[d]} ${fmtDayDate(parseIso(iso))}${isToday ? ', today' : ''}${it.free ? ', free day' : it.planned ? ', planned' : ''}`}>
                <span className="sday-dow">{SHORT[d]}</span>
                <span className="sday-num">
                  {showRing && <MiniRing frac={it.progress || 0} />}
                  <span className="sday-fill">{parseIso(iso).getDate()}</span>
                </span>
                {!rings && <span className="sday-mark" />}
              </button>
            );
          })}
        </div>
        {desktop && <IconButton icon="chevronRight" label="Later days" size="sm" onClick={() => scrollToIndex(firstVis + 7, true)} />}
      </div>
    </div>
  );
}

