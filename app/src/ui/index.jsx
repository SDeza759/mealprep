import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';

export { Icon };

export function cx(...parts) { return parts.filter(Boolean).join(' '); }

// The 900px breakpoint as state. Listens to the media query AND to resize: the CSS switches layout
// by itself, and a missed change event would leave the page in phone markup inside a laptop layout.
export function useIsDesktop() {
  const get = () => window.matchMedia('(min-width: 900px)').matches;
  const [is, setIs] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 900px)');
    const on = () => setIs(mq.matches);
    mq.addEventListener('change', on);
    window.addEventListener('resize', on);
    on();
    return () => { mq.removeEventListener('change', on); window.removeEventListener('resize', on); };
  }, []);
  return is;
}

// ---------- buttons ----------
export function Button({ variant = 'secondary', size, icon, iconRight, block, className, children, ...rest }) {
  const iconSize = size === 'sm' ? 16 : 18;
  return (
    <button type="button" className={cx('btn', `btn-${variant}`, size && `btn-${size}`, !children && icon && 'btn-icon', block && 'btn-block', className)} {...rest}>
      {icon && <Icon name={icon} size={iconSize} stroke={2.1} />}
      {children}
      {iconRight && <Icon name={iconRight} size={iconSize} stroke={2.1} />}
    </button>
  );
}

export function IconButton({ icon, label, size, filled, on, className, iconSize, stroke = 2, ...rest }) {
  return (
    <button type="button" aria-label={label} title={label} className={cx('icon-btn', size === 'sm' && 'sm', filled && 'filled', on && 'on', className)} {...rest}>
      <Icon name={icon} size={iconSize || (size === 'sm' ? 18 : 20)} stroke={stroke} fill={on && icon === 'star'} />
    </button>
  );
}

// ---------- choice controls ----------
export function Seg({ value, onChange, options, block, size, className, label }) {
  return (
    <div className={cx('seg', block && 'block', size && size, className)} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} title={o.title}>
          {o.icon && <Icon name={o.icon} size={15} stroke={2} />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ on = false, icon, children, onClick, className, ...rest }) {
  return (
    <button type="button" className={cx('chip', on && 'on', className)} aria-pressed={on} onClick={onClick} {...rest}>
      {icon && <Icon name={icon} size={14} stroke={2.1} fill={on && icon === 'star'} />}{children}
    </button>
  );
}

export function Tag({ kind, children, style }) { return <span className={cx('tag', kind)} style={style}>{children}</span>; }

export function Stepper({ value, onChange, min = 1, max = 99, unit, unitOne, ariaLabel }) {
  const u = value === 1 && unitOne ? unitOne : unit;
  return (
    <div className="stepper" role="group" aria-label={ariaLabel}>
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Fewer${unit ? ` ${unit}` : ''}`}><Icon name="minus" size={15} stroke={2.4} /></button>
      <span className="stepper-val" aria-live="polite"><span className="num">{value}</span>{u && <span className="unit">{u}</span>}</span>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`More${unit ? ` ${unit}` : ''}`}><Icon name="plus" size={15} stroke={2.4} /></button>
    </div>
  );
}

export function Toggle({ on, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} disabled={disabled} className={cx('toggle', on && 'on')} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

// Round check with a 44px hit area. Used for "eaten" and grocery check-offs.
export function Check({ on, onChange, label }) {
  return (
    <button type="button" className="check-hit" role="checkbox" aria-checked={!!on} aria-label={label} onClick={(e) => { e.stopPropagation(); onChange(!on); }}>
      <span className={cx('check', on && 'on')}><Icon name="check" size={15} stroke={3} /></span>
    </button>
  );
}

// ---------- data ----------
export function Bar({ value, target, color = 'var(--accent)', thin = false }) {
  const pct = target > 0 ? Math.max(0, Math.min(100, (value / target) * 100)) : 0;
  return <div className={cx('bar', thin && 'thin')}><i style={{ width: `${pct}%`, '--c': color }} /></div>;
}

export function Ring({ size = 120, stroke = 10, value, max, color = 'var(--accent)', track = 'var(--track)', children }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        {frac > 0 && (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
            strokeDasharray={`${c * frac} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dasharray 0.4s ease' }} />
        )}
      </svg>
      <div className="ring-center">{children}</div>
    </div>
  );
}

export function MacroDot({ color }) { return <span className="mdot" style={{ '--c': color }} />; }

// ---------- layout ----------
export function Section({ label, right, children, className, style }) {
  return (
    <section className={cx('section', className)} style={style}>
      {(label || right) && (
        <div className="section-head">
          {label ? <h2 className="eyebrow" style={{ margin: 0 }}>{label}</h2> : <span />}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Group({ pad, className, children, ...rest }) {
  return <div className={cx('group', pad && 'pad', className)} {...rest}>{children}</div>;
}

// A list row: leading slot, title + sub, trailing slot, optional chevron. A button when onClick is set;
// `nested` makes it a div with role=button instead, for rows that hold their own buttons (a check).
export function Row({ title, sub, leading, trailing, onClick, chevron, danger, compact, nested, className, children, ...rest }) {
  const body = (
    <>
      {leading}
      <div className="lrow-main">
        {title != null && <div className="lrow-title">{title}</div>}
        {sub != null && sub !== '' && <div className="lrow-sub">{sub}</div>}
        {children}
      </div>
      {(trailing || chevron) && (
        <div className="lrow-trail">
          {trailing}
          {chevron && <Icon name="chevronRight" size={18} className="chev" />}
        </div>
      )}
    </>
  );
  const cls = cx('lrow', compact && 'compact', danger && 'danger', className);
  if (onClick && nested) {
    return (
      <div role="button" tabIndex={0} className={cx(cls, 'tap')} onClick={onClick} {...rest}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onClick(e); } }}>
        {body}
      </div>
    );
  }
  if (onClick) return <button type="button" className={cls} onClick={onClick} {...rest}>{body}</button>;
  return <div className={cls} {...rest}>{body}</div>;
}

export function PageHead({ title, sub, actions, back }) {
  return (
    <header className="page-head">
      <div className={cx('page-head-main', back && 'page-back')}>
        {back}
        <div className="page-head-l">
          <h1 className="page-title" style={{ margin: 0 }}>{title}</h1>
          {sub && <div className="page-sub">{sub}</div>}
        </div>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Search({ value, onChange, placeholder = 'Search', autoFocus }) {
  return (
    <div className="search">
      <Icon name="search" size={18} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} type="search" enterKeyHint="search" aria-label={placeholder} />
      {value && <button type="button" onClick={() => onChange('')} aria-label="Clear search"><Icon name="xCircle" size={18} /></button>}
    </div>
  );
}

export function Empty({ icon, title, children, actions }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon"><Icon name={icon} size={24} /></div>}
      {title && <div className="empty-title">{title}</div>}
      {children && <div className="empty-body">{children}</div>}
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  );
}

// ---------- sheet ----------
// Bottom sheet on phones, centred modal on desktop. Closes on backdrop tap and Escape.
export function Sheet({ open, onClose, title, subtitle, children, footer, headRight, small, className }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet-root" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={cx('sheet', small && 'small', className)} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="sheet-grip" />
        <div className="sheet-head">
          <div className="grow">
            {title && <div className="sheet-title">{title}</div>}
            {subtitle && <div className="sheet-sub">{subtitle}</div>}
          </div>
          {headRight}
          <IconButton icon="x" label="Close" size="sm" filled onClick={onClose} />
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- menu ----------
// An overflow menu behind a "⋯" button: a popover on desktop, an action sheet on phones.
// items: { label, icon, onClick, danger, disabled } | 'sep' | { heading }. Falsy items are skipped.
export function MenuButton({ items, label = 'More actions', icon = 'more', size = 'sm', title, className, children }) {
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const list = items.filter(Boolean);
  const run = (it) => { setOpen(false); if (it.onClick) it.onClick(); };
  return (
    <>
      {children ? (
        <button type="button" ref={btn} className={className} onClick={() => setOpen(true)} aria-haspopup="menu" aria-expanded={open}>{children}</button>
      ) : (
        <button type="button" ref={btn} className={cx('icon-btn', size === 'sm' && 'sm', className)} aria-label={label} title={label} onClick={() => setOpen(true)} aria-haspopup="menu" aria-expanded={open}>
          <Icon name={icon} size={20} stroke={2} />
        </button>
      )}
      {open && (desktop
        ? (
          <Popover anchor={btn.current} onClose={() => setOpen(false)} role="menu">
            {list.map((it, i) => {
              if (it === 'sep') return <div key={i} className="menu-sep" />;
              if (it.heading) return <div key={i} className="menu-label">{it.heading}</div>;
              return (
                <button key={i} type="button" role="menuitem" className={cx('menu-item', it.danger && 'danger')} disabled={it.disabled} onClick={() => run(it)}>
                  {it.icon && <Icon name={it.icon} size={18} />}{it.label}
                </button>
              );
            })}
          </Popover>
        )
        : (
          <Sheet open onClose={() => setOpen(false)} title={title} small className="asheet">
            <Group>
              {list.filter((it) => it !== 'sep' && !it.heading).map((it, i) => (
                <Row key={i} compact title={it.label} danger={it.danger} onClick={it.disabled ? undefined : () => run(it)}
                  leading={it.icon ? <Icon name={it.icon} size={20} /> : null} style={it.disabled ? { opacity: 0.4 } : undefined} />
              ))}
            </Group>
          </Sheet>
        ))}
    </>
  );
}

// A floating panel anchored under (or above) a button, right-aligned to it. Closes on outside
// click, Escape and resize. Used for ⋯ menus and the date picker on laptops.
export function Popover({ anchor, onClose, children, className, role }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const a = anchor.getBoundingClientRect();
    // offset sizes, not the bounding box: the opening animation scales the panel.
    const m = { width: ref.current.offsetWidth, height: ref.current.offsetHeight };
    const below = window.innerHeight - a.bottom;
    const top = below < m.height + 16 ? Math.max(8, a.top - m.height - 6) : a.bottom + 6;
    const left = Math.min(window.innerWidth - m.width - 8, Math.max(8, a.right - m.width));
    setPos({ top, left });
  }, [anchor]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const onResize = () => onClose();
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); };
  }, [onClose]);
  return (
    <div className="menu-root" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={cx('menu', className)} role={role} style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden', top: 0, left: 0 }}>
        {children}
      </div>
    </div>
  );
}

// ---------- toast ----------
const ToastCtx = createContext(() => {});
export function useToast() { return useContext(ToastCtx); }

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  const show = useCallback((message, opts = {}) => {
    clearTimeout(timer.current);
    // `action` { label, onClick } is the way back ("Undo"): it needs time to be read and reached.
    setToast({ message, kind: opts.kind || 'info', action: opts.action || null, id: Date.now() });
    timer.current = setTimeout(() => setToast(null), opts.duration || (opts.action ? 8000 : opts.kind === 'warn' ? 6000 : 2600));
  }, []);
  const value = useMemo(() => show, [show]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      {toast && (
        <div key={toast.id} className={cx('toast', toast.kind)} role="status">
          {toast.kind === 'warn' && <Icon name="alert" size={18} />}
          {toast.kind === 'ok' && <Icon name="checkCircle" size={18} />}
          <span>{toast.message}</span>
          {toast.action && <button type="button" className="toast-act" onClick={() => { setToast(null); toast.action.onClick(); }}>{toast.action.label}</button>}
          <button type="button" className="toast-x" onClick={() => setToast(null)} aria-label="Dismiss"><Icon name="x" size={16} /></button>
        </div>
      )}
    </ToastCtx.Provider>
  );
}

// ---------- confirm ----------
export function Confirm({ open, onClose, title, body, confirmLabel = 'Confirm', danger = false, onConfirm }) {
  return (
    <Sheet open={open} onClose={onClose} title={title} small footer={
      <>
        <Button block onClick={onClose}>Cancel</Button>
        <Button block variant={danger ? 'danger' : 'primary'} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</Button>
      </>
    }>
      {body && <div style={{ fontSize: 15, color: 'var(--fg2)', lineHeight: 1.5 }}>{body}</div>}
    </Sheet>
  );
}
