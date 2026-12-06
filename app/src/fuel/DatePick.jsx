import { useRef, useState } from 'react';
import { Button, Icon, IconButton, Popover, Sheet, useIsDesktop } from '../ui/index.jsx';
import { MonthCells, monthOf } from './MonthGrid.jsx';
import { MONTH_LONG } from './common.js';
import { todayIso } from './dates.js';

// "Pick a date": a calendar button that opens one month at a time — a popover on laptops, a sheet on
// phones. Picking a day selects it and closes. Dots mark planned days.
export default function DatePick({ date, onSelect, plans, log, excluded, T }) {
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => monthOf(date));
  const btn = useRef(null);
  const show = () => { setMonth(monthOf(date)); setOpen(true); };
  const close = () => setOpen(false);
  const shift = (k) => setMonth((m) => { const d = new Date(m.y, m.m + k, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const pick = (iso) => { onSelect(iso); close(); };

  const body = (
    <div className="dpick">
      <div className="hstack between">
        <IconButton icon="chevronLeft" size="sm" label="Previous month" onClick={() => shift(-1)} />
        <span className="strong" aria-live="polite">{MONTH_LONG[month.m]} {month.y}</span>
        <IconButton icon="chevronRight" size="sm" label="Next month" onClick={() => shift(1)} />
      </div>
      <MonthCells y={month.y} m={month.m} date={date} onSelect={pick} plans={plans} log={log} excluded={excluded} T={T} compact />
      <div className="hstack between">
        <span className="tiny muted">A dot marks a planned day</span>
        <Button size="sm" variant="quiet" onClick={() => pick(todayIso())}>Today</Button>
      </div>
    </div>
  );

  return (
    <>
      <button ref={btn} type="button" className={desktop ? 'btn btn-sm btn-secondary' : 'icon-btn sm filled'} onClick={show}
        aria-haspopup="dialog" aria-expanded={open} aria-label="Pick a date" title="Pick a date">
        <Icon name="calendar" size={desktop ? 16 : 18} stroke={2} />{desktop && 'Pick a date'}
      </button>
      {open && (desktop
        ? <Popover anchor={btn.current} onClose={close} className="dpick-pop" role="dialog">{body}</Popover>
        : <Sheet open onClose={close} title="Pick a date" small>{body}</Sheet>)}
    </>
  );
}
