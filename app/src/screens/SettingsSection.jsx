import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { RECIPES, INGREDIENT_REGISTRY } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import { Group, Row, Section, Button, IconButton, Seg, Toggle, Sheet, Confirm, PageHead, Icon, MacroDot, cx, useToast, useIsDesktop } from '../ui/index.jsx';
import * as ops from '../core/planOps.js';
import { useSettings, useTargets, usePrefs } from '../fuel/hooks.js';
import { MACROS, plural } from '../fuel/common.js';
import { OldTargetsNote } from '../fuel/PlanNotes.jsx';
import FoodPrefs, { useTrial, TrialNote } from './FoodPrefs.jsx';
import { ACCENTS } from '../store/defaults.js';
import { buildBackup, parseBackup, saveJson, backupFileName } from '../store/backup.js';
import { mergeDocs } from '../store/check.js';
import { replaceAll, clearAll, allDocs } from '../store/store.js';
import { storageMode } from '../store/db.js';
import pkg from '../../package.json';

const TITLES = {
  appearance: 'Appearance', targets: 'Daily targets', food: 'Food preferences', units: 'Units',
  notifications: 'Notifications', backup: 'Backup and restore', about: 'About Dialed',
};

function Appearance() {
  const [settings, patch] = useSettings();
  return (
    <>
      <Section label="Theme">
        <Seg block size="lg" label="Theme" value={settings.theme} onChange={(v) => patch({ theme: v })} options={[
          { value: 'system', label: 'System', icon: 'monitor' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' },
        ]} />
        <div className="note">System follows your phone or computer — dark at night if it switches.</div>
      </Section>
      <Section label="Accent">
        <Group>
          {Object.entries(ACCENTS).map(([key, a]) => (
            <Row key={key} onClick={() => patch({ accent: key })} title={a.label}
              leading={<span className="swatch" style={{ background: `light-dark(${a.light}, ${a.dark})`, width: 24, height: 24 }} />}
              trailing={settings.accent === key ? <Icon name="check" size={20} stroke={2.5} style={{ color: 'var(--accent)' }} /> : null} />
          ))}
        </Group>
        <div className="note">Macro colours never change — carbs blue, protein pink, fat yellow — and always come with a label.</div>
      </Section>
    </>
  );
}

const KCAL = { min: 1000, max: 6000 };
const readNum = (v) => { const n = Number(String(v).replace(',', '.')); return String(v).trim() === '' || !Number.isFinite(n) ? null : n; };

// The fields hold what is being typed; the targets change only once the numbers make sense, so a
// half-typed "3" or a split at 95% never reaches the plan.
function Targets() {
  const [settings, patch] = useSettings();
  const T = useTargets();
  const saved = settings.targets;
  const [draft, setDraft] = useState(() => Object.fromEntries(['calories', 'carbPct', 'proteinPct', 'fatPct'].map((k) => [k, String(saved[k])])));
  const prefs = usePrefs();
  const trial = useTrial(T, prefs);

  const nums = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, readNum(v)]));
  const kcalOk = nums.calories != null && nums.calories >= KCAL.min && nums.calories <= KCAL.max;
  const pcts = [nums.carbPct, nums.proteinPct, nums.fatPct];
  const pctsOk = pcts.every((p) => p != null && p >= 0 && p <= 100);
  const D = ops.targetsFrom({ calories: kcalOk ? nums.calories : saved.calories, carbPct: nums.carbPct, proteinPct: nums.proteinPct, fatPct: nums.fatPct });
  const splitOk = pctsOk && D.pctValid;
  useEffect(() => {
    const next = { ...saved, ...(kcalOk ? { calories: Math.round(nums.calories) } : {}), ...(splitOk ? { carbPct: nums.carbPct, proteinPct: nums.proteinPct, fatPct: nums.fatPct } : {}) };
    if (Object.keys(next).some((k) => next[k] !== saved[k])) patch({ targets: next });
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });
  const gap = Math.round((100 - D.pctSum) * 10) / 10;
  const fields = [['carbPct', MACROS[0], D.carbGrams], ['proteinPct', MACROS[1], D.proteinGrams], ['fatPct', MACROS[2], D.fatGrams]];
  const still = `${fmtInt(T.calories)} kcal at ${saved.carbPct}/${saved.proteinPct}/${saved.fatPct}`;
  return (
    <>
      <Group pad className="stack-lg">
        <label className="field">
          <span>Calories a day</span>
          <div className="hstack-sm"><input className="input num" style={{ maxWidth: 180 }} type="text" inputMode="numeric" autoComplete="off" aria-invalid={!kcalOk} value={draft.calories} onChange={set('calories')} /><span className="muted">kcal</span></div>
        </label>
        <div className="stack-sm">
          <span className="small strong" style={{ color: 'var(--muted)' }}>Split</span>
          <div className="macro-tiles" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            {fields.map(([k, m, grams]) => (
              <label key={k} className="field">
                <span className="hstack-sm" style={{ gap: 6 }}><MacroDot color={m.color} />{m.label}</span>
                <div className="hstack-sm" style={{ gap: 4 }}><input className="input num" type="text" inputMode="decimal" autoComplete="off" aria-invalid={!splitOk} value={draft[k]} onChange={set(k)} /><span className="muted">%</span></div>
                <span className="small muted">{Math.round(grams)} g a day</span>
              </label>
            ))}
          </div>
          <div className="split-bar" style={{ height: 8, marginTop: 6 }}>
            {fields.map(([k, m]) => <i key={k} style={{ width: `${Math.max(0, Math.min(100, nums[k] || 0))}%`, '--c': m.color }} />)}
          </div>
        </div>
        {!kcalOk || !splitOk ? (
          <div className="callout warn" role="status"><Icon name="alert" size={16} style={{ color: 'var(--warn)' }} />
            <span>{!kcalOk ? `Calories need to be between ${fmtInt(KCAL.min)} and ${fmtInt(KCAL.max)}.` : !pctsOk ? 'Each part of the split needs to be between 0 and 100%.' : `The split adds up to ${D.pctSum}%: ${gap > 0 ? `add ${gap}` : `take off ${-gap}`}% to reach 100.`} Your plan still uses {still}.</span>
          </div>
        ) : <TrialNote trial={trial} tail="More meals a day or a split nearer 35/40/25 is easier to meet." />}
      </Group>
      <OldTargetsNote />
      <div className="note">Common starting points: protein around 0.8–1 g per pound of body weight, fat 20–30% of calories, carbs for the rest.</div>
    </>
  );
}

function Units() {
  const [settings, patch] = useSettings();
  return (
    <Section label="Weights">
      <Seg block size="lg" label="Units" value={settings.units} onChange={(v) => patch({ units: v })} options={[{ value: 'imperial', label: 'Pounds · ounces' }, { value: 'metric', label: 'Kilos · grams' }]} />
      <div className="note">Used for the grocery list and Cook day. Recipes always list grams, because that's what gets scaled.</div>
    </Section>
  );
}

function Notifications() {
  const [settings, patch] = useSettings();
  const n = settings.notifications;
  const set = (k, v) => patch({ notifications: { ...n, [k]: v } });
  const sub = [
    ['mealReminders', 'Meal reminders', 'A nudge when a meal is due'],
    ['proteinNudge', 'Protein check', 'At 6 pm, if you are 40 g or more short'],
    ['workoutReminder', 'Training days', 'On days you plan to lift'],
    ['weeklyReview', 'Weekly review', 'Sunday evening'],
  ];
  return (
    <>
      <Group>
        <Row title="Allow notifications" sub="Off silences everything below" trailing={<Toggle on={n.enabled} onChange={(v) => set('enabled', v)} label="Allow notifications" />} />
      </Group>
      <Group style={n.enabled ? undefined : { opacity: 0.55 }}>
        {sub.map(([k, title, val]) => <Row key={k} title={title} sub={val} trailing={<Toggle on={n.enabled && n[k]} disabled={!n.enabled} onChange={(v) => set(k, v)} label={title} />} />)}
      </Group>
      <div className="callout"><Icon name="bell" size={16} />Reminders start working once Dialed is installed as an iPhone app. Your choices are saved until then.</div>
    </>
  );
}

function Backup() {
  const toast = useToast();
  const fileRef = useRef(null);
  const [pending, setPending] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const size = useMemo(() => Math.round(new Blob([JSON.stringify(allDocs())]).size / 1024), [pending]);

  const exportAll = async () => {
    const r = await saveJson(backupFileName(), buildBackup());
    if (r !== 'cancelled') toast(r === 'shared' ? 'Backup handed to the share sheet.' : 'Backup downloaded.', { kind: 'ok' });
  };
  const onFile = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { try { setPending(parseBackup(String(reader.result))); } catch (err) { toast(err.message, { kind: 'warn' }); } };
    reader.readAsText(file);
  };
  const apply = async (mode) => {
    if (!pending) return;
    const current = allDocs();
    if (mode === 'replace') await replaceAll({ ...pending.docs, meta: current.meta });
    else await replaceAll({ ...current, ...mergeDocs(current, pending.docs) });
    toast(`Imported from ${pending.source === 'dialed' ? 'a Dialed backup' : 'the old app'}.`, { kind: 'ok' });
    setPending(null);
  };
  const [kept, setKept] = useState(null);
  useEffect(() => { if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(setKept, () => {}); }, []);
  const wipe = async () => { await clearAll(); window.location.reload(); };

  return (
    <>
      <Group>
        <Row title="Export a backup" sub="Plans, history, favorites and settings in one file" onClick={exportAll} leading={<Icon name="download" size={20} style={{ color: 'var(--accent)' }} />} />
        <Row title="Restore from a file" sub="A Dialed backup, or an export from the old app" onClick={() => fileRef.current && fileRef.current.click()} leading={<Icon name="upload" size={20} style={{ color: 'var(--accent)' }} />} />
      </Group>
      <input ref={fileRef} type="file" accept=".json,application/json" onChange={onFile} style={{ display: 'none' }} />
      <div className="note">Coming from Actual Size Optimizer? In the old app open Stats › Data Management › Export JSON, then restore that file here.</div>
      <Section label="On this device">
        <Group>
          <Row title="Storage used" trailing={<span className="lrow-val">about {size} KB</span>} sub={kept ? 'Protected: the browser won’t clear it to free up space' : storageMode() === 'idb' ? 'The browser may clear it if space runs low. Export a backup now and then.' : 'Saved in browser storage'} />
          <Row title="Erase everything" sub="Start over as a brand-new install" danger onClick={() => setConfirmClear(true)} leading={<Icon name="trash" size={20} style={{ color: 'var(--danger)' }} />} />
        </Group>
      </Section>
      <Sheet open={!!pending} onClose={() => setPending(null)} small title="Restore this file?" subtitle={pending ? (pending.source === 'dialed' ? 'Dialed backup' : 'Old app export') : ''}
        footer={<><Button block onClick={() => apply('merge')}>Add to mine</Button><Button block variant="primary" onClick={() => apply('replace')}>Replace mine</Button></>}>
        <div style={{ fontSize: 15, color: 'var(--fg2)', lineHeight: 1.5 }}>
          <b>Replace mine</b> swaps your data for the file's. <b>Add to mine</b> only fills in what is missing here: days without meals, history, saved plans and favorites. Nothing of yours is changed.
        </div>
        {pending && pending.dropped > 0 && <div className="callout warn"><Icon name="alert" size={16} style={{ color: 'var(--warn)' }} />{plural(pending.dropped, 'part')} of this file can't be read and will be left out.</div>}
      </Sheet>
      <Confirm open={confirmClear} onClose={() => setConfirmClear(false)} title="Erase everything on this device?" confirmLabel="Erase" danger onConfirm={wipe}
        body="Every plan, check-off, favorite and setting is deleted and Dialed restarts as a fresh install. Export a backup first if you might want any of it back." />
    </>
  );
}

function About() {
  const base = import.meta.env.BASE_URL;
  return (
    <>
      <Group>
        <Row title="Version" trailing={<span className="lrow-val">{pkg.version}</span>} />
        <Row title="Recipes" trailing={<span className="lrow-val">{RECIPES.length}</span>} />
        <Row title="Ingredients" sub="USDA values per 100 g, or the label where noted" trailing={<span className="lrow-val">{Object.keys(INGREDIENT_REGISTRY).length}</span>} />
        <Row title="Open the old app" sub="Actual Size Optimizer" onClick={() => window.open(`${base}legacy/`, '_blank', 'noopener')} trailing={<Icon name="external" size={18} />} />
      </Group>
      <div className="note">Dialed works offline. To use it like an app on iPhone, open it in Safari, tap Share, then Add to Home Screen.</div>
    </>
  );
}

const SECTIONS = { appearance: Appearance, targets: Targets, food: FoodPrefs, units: Units, notifications: Notifications, backup: Backup, about: About };

export default function SettingsSection() {
  const { section } = useParams();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const Body = SECTIONS[section];
  if (!Body) { navigate('/more', { replace: true }); return null; }
  return (
    <div className={cx('page', desktop && 'narrow')}>
      <PageHead back={<IconButton icon="chevronLeft" label="Back to settings" onClick={() => navigate('/more')} />} title={TITLES[section]} />
      <Body />
    </div>
  );
}
