import { useMemo, useState } from 'react';
import { fmtInt } from '../core/display.js';
import * as ops from '../core/planOps.js';
import { Group, Row, Section, Empty, Icon, Bar, cx } from '../ui/index.jsx';
import { usePlansDoc, useStats, useTargets, useLog } from './hooks.js';
import { eatenDays, weekOf } from './derive.js';
import { targetsOn } from './log.js';
import { useToday } from './selection.js';
import { addDaysIso, parseIso, weekdayIndex } from './dates.js';
import { SHORT, fmtShortDate, plural } from './common.js';

// History: what you actually ate, from the eaten log (snapshots taken when a meal is checked off, so
// later plan edits never change it). There is no separate "log" step. Old-app logs (stats.plans) are
// listed underneath and count toward recipe totals.
export default function LogView({ onOpenDay }) {
  const [plans] = usePlansDoc();
  const log = useLog();
  const [stats] = useStats();
  const T = useTargets();
  const [showLegacy, setShowLegacy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const days = useMemo(() => eatenDays(log, plans), [log, plans]);
  const legacy = (stats && stats.plans) || [];
  const today = useToday();

  // Each day is judged by the targets it had, not by today's.
  const targetOf = (iso) => targetsOn({ log, week: weekOf(plans, iso), di: weekdayIndex(iso), iso, today, T });
  const okOf = (d) => ops.zoneCheck(d.totals, targetOf(d.iso)).ok;
  // Stats count finished days only — today is still in progress.
  const recent = days.filter((d) => d.iso > addDaysIso(today, -31) && d.iso < today);
  const onTarget = recent.filter(okOf).length;
  const avgKcal = recent.length ? recent.reduce((s, d) => s + d.totals.calories, 0) / recent.length : 0;

  const chart = useMemo(() => {
    const byIso = Object.fromEntries(days.map((d) => [d.iso, d]));
    return Array.from({ length: 14 }, (_, i) => { const iso = addDaysIso(today, i - 13); return { iso, d: byIso[iso] || null }; });
  }, [days, today]);
  const top = Math.max(T.calories * 1.15, ...chart.map((c) => (c.d ? c.d.totals.calories : 0)));

  const recipes = useMemo(() => {
    const counts = {};
    days.forEach((d) => d.names.forEach((nm) => { if (nm !== 'Protein shake') counts[nm] = (counts[nm] || 0) + 1; }));
    legacy.forEach((p) => (p.meals || []).forEach((m) => { counts[m.recipe] = (counts[m.recipe] || 0) + 1; }));
    return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [days, legacy]);

  if (!days.length && !legacy.length) {
    return (
      <Group>
        <Empty icon="chart" title="No history yet">
          Check off meals on Home as you eat them. Your history builds itself from those checks — there's nothing else to log.
        </Empty>
      </Group>
    );
  }

  return (
    <>
      <Group pad>
        <div className="stats" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <div className="stat"><span className="stat-label">Days logged</span><span className="stat-num">{recent.length}</span><span className="tiny muted">last 30 days</span></div>
          <div className="stat"><span className="stat-label">On target</span><span className="stat-num">{onTarget}</span><span className="tiny muted">{recent.length ? `${Math.round((onTarget / recent.length) * 100)}% of days` : '—'}</span></div>
          <div className="stat"><span className="stat-label">Avg eaten</span><span className="stat-num">{recent.length ? fmtInt(avgKcal) : '—'}<span className="unit">kcal</span></span><span className="tiny muted">target {fmtInt(T.calories)}</span></div>
        </div>
      </Group>

      <Section label="Last 14 days" right={(
        <span className="tiny muted hstack-sm" style={{ gap: 12 }}>
          <span className="hstack-sm" style={{ gap: 5 }}><span className="chart-key" style={{ background: 'var(--accent)' }} />On target</span>
          <span className="hstack-sm" style={{ gap: 5 }}><span className="chart-key" style={{ background: 'color-mix(in srgb, var(--accent) 40%, var(--surface3))' }} />Partly</span>
          <span className="hstack-sm" style={{ gap: 5 }}><span style={{ width: 14, borderTop: '1px dashed var(--muted)' }} />Target</span>
        </span>
      )}>
        <Group pad>
          <div className="chart" role="img" aria-label="Calories eaten per day over the last 14 days">
            <div className="chart-plot">
              <div className="chart-target" style={{ bottom: `${(T.calories / top) * 100}%` }} />
              {chart.map(({ iso, d }) => {
                const kcal = d ? d.totals.calories : 0;
                return (
                  <button key={iso} type="button" className="chart-col" onClick={() => d && onOpenDay(iso)} disabled={!d}
                    title={d ? `${fmtShortDate(parseIso(iso))}: ${fmtInt(kcal)} kcal eaten` : `${fmtShortDate(parseIso(iso))}: nothing checked off`}>
                    <span className={cx('chart-bar', d && (okOf(d) ? 'ok' : 'part'))} style={{ height: `${Math.max(2, (kcal / top) * 100)}%` }} />
                  </button>
                );
              })}
            </div>
            <div className="chart-labels">
              {chart.map(({ iso }) => <span key={iso} style={iso === today ? { color: 'var(--accent-text)' } : undefined}>{SHORT[weekdayIndex(iso)].slice(0, 1)}</span>)}
            </div>
          </div>
        </Group>
      </Section>

      {days.length > 0 && (
        <Section label="Days">
          <Group>
            {(showAll ? days : days.slice(0, 7)).map((d) => {
              const ok = okOf(d);
              const pct = Math.round((d.totals.calories / targetOf(d.iso).calories) * 100);
              return (
                <Row key={d.iso} onClick={() => onOpenDay(d.iso)} chevron title={d.iso === today ? 'Today' : fmtShortDate(parseIso(d.iso))}
                  sub={`${d.slots ? `${d.count} of ${d.slots}` : d.eaten} checked off · ${fmtInt(d.totals.calories)} kcal`}
                  trailing={d.iso === today && !ok ? <span className="small muted">In progress</span>
                    : ok ? <span className="status ok"><Icon name="checkCircle" size={15} stroke={2.2} />On target</span> : <span className="small muted">{pct}% of kcal</span>} />
              );
            })}
          </Group>
          {days.length > 7 && <button type="button" className="link quiet" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${days.length} days`}</button>}
        </Section>
      )}

      {recipes.length > 0 && (
        <Section label="Most eaten">
          <Group pad>
            {recipes.slice(0, 8).map(([name, count]) => (
              <div key={name} className="rank">
                <span className="ellipsis">{name}</span>
                <Bar value={count} target={recipes[0][1]} color="var(--fg2)" thin />
                <span className="num" style={{ textAlign: 'right', fontSize: 16 }}>{count}</span>
              </div>
            ))}
          </Group>
        </Section>
      )}

      {legacy.length > 0 && (
        <Section label="From the old app">
          <Group>
            <Row onClick={() => setShowLegacy(!showLegacy)} title={plural(legacy.length, 'log')} sub="Meals logged in Actual Size Optimizer"
              trailing={<Icon name={showLegacy ? 'chevronUp' : 'chevronDown'} size={18} />} />
            {showLegacy && legacy.slice().reverse().map((p) => (
              <Row key={p.id || p.date} compact title={p.date} sub={`${plural(p.totalMeals || (p.meals || []).length, 'meal')} · avg ${fmtInt(p.avgDaily ? p.avgDaily.calories : 0)} kcal a day`} />
            ))}
          </Group>
        </Section>
      )}
    </>
  );
}
