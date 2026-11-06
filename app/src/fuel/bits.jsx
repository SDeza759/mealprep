// Small shared pieces for showing numbers: kcal, a labelled macro line, the on-target status.
import { fmtInt } from '../core/display.js';
import * as ops from '../core/planOps.js';
import { Icon } from '../ui/index.jsx';
import { MACROS } from './common.js';

export function Kcal({ value, label = 'kcal', style }) {
  return <span className="kcal" style={style}><span className="num">{fmtInt(value)}</span><span>{label}</span></span>;
}

// "2,017 kcal  175C 195P 56F" — numbers in the condensed face, macro letters in their colours.
export function MacroLine({ m, kcal = true }) {
  return (
    <span className="mline">
      {kcal && <span><b>{fmtInt(m.calories)}</b>kcal</span>}
      {MACROS.map((x) => <span key={x.key} title={`${Math.round(m[x.key])} g ${x.label.toLowerCase()}`}><b>{Math.round(m[x.key])}</b><i className={x.cls}>{x.letter}</i></span>)}
    </span>
  );
}

// "On target", or the first macro outside 95–105% ("Carbs low 91% +1").
export function ZoneStatus({ totals, T }) {
  const z = ops.zoneCheck(totals, T);
  if (z.ok) return <span className="status ok"><Icon name="checkCircle" size={15} stroke={2.2} />On target</span>;
  const o = z.off[0];
  return (
    <span className="status off" title={ops.zoneText(z)}>
      <Icon name="alert" size={15} stroke={2.2} />{o.label} {o.dir} {o.pct}%{z.off.length > 1 ? ` +${z.off.length - 1}` : ''}
    </span>
  );
}
