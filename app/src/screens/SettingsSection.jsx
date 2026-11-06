import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { RECIPES, INGREDIENT_REGISTRY } from '../core/index.js';
import { fmtInt } from '../core/display.js';
import { Group, Row, Section, Button, IconButton, Seg, Toggle, Sheet, Confirm, PageHead, Icon, MacroDot, cx, useToast, useIsDesktop } from '../ui/index.jsx';
import { useSettings, useTargets } from '../fuel/hooks.js';
import { MACROS } from '../fuel/common.js';
import { ACCENTS } from '../store/defaults.js';
import { buildBackup, parseBackup, saveJson, backupFileName } from '../store/backup.js';
import { replaceAll, clearAll, allDocs, setDoc, normalizeDocs } from '../store/store.js';
import { storageMode } from '../store/db.js';
import pkg from '../../package.json';

const TITLES = {
  appearance: 'Appearance', targets: 'Daily targets', units: 'Units',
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

function Targets() {
  const [settings, patch] = useSettings();
  const T = useTargets();
  const t = settings.targets;
  const set = (k, v) => patch({ targets: { ...t, [k]: v === '' ? '' : Number(v) } });
  const num = (v) => (v === '' ? '' : v);
  const fields = [['carbPct', MACROS[0], T.carbGrams], ['proteinPct', MACROS[1], T.proteinGrams], ['fatPct', MACROS[2], T.fatGrams]];
  return (
    <>
      <Group pad className="stack-lg">
        <label className="field">
          <span>Calories a day</span>
          <div className="hstack-sm"><input className="input num" style={{ maxWidth: 180 }} type="number" inputMode="numeric" min={1000} max={6000} step={10} value={num(t.calories)} onChange={(e) => set('calories', e.target.value)} /><span className="muted">kcal</span></div>
        </label>
        <div className="stack-sm">
          <span className="small strong" style={{ color: 'var(--muted)' }}>Split</span>
          <div className="macro-tiles" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            {fields.map(([k, m, grams]) => (
              <label key={k} className="field">
                <span className="hstack-sm" style={{ gap: 6 }}><MacroDot color={m.color} />{m.label}</span>
                <div className="hstack-sm" style={{ gap: 4 }}><input className="input num" type="number" inputMode="numeric" min={0} max={100} value={num(t[k])} onChange={(e) => set(k, e.target.value)} /><span className="muted">%</span></div>
                <span className="small muted">{Math.round(grams)} g a day</span>
              </label>
            ))}
          </div>
          <div className="split-bar" style={{ height: 8, marginTop: 6 }}>
            {fields.map(([k, m]) => <i key={k} style={{ width: `${Math.max(0, Number(t[k]) || 0)}%`, '--c': m.color }} />)}
          </div>
        </div>
        {T.pctValid
          ? <div className="status ok"><Icon name="checkCircle" size={16} stroke={2.2} />{fmtInt(T.calories)} kcal · {Math.round(T.carbGrams)} g carbs · {Math.round(T.proteinGrams)} g protein · {Math.round(T.fatGrams)} g fat</div>
          : <div className="callout warn"><Icon name="alert" size={16} style={{ color: 'var(--warn)' }} />The split adds up to {T.pctSum}%. It needs to be exactly 100% before Dialed can plan.</div>}
      </Group>
      <div className="note">Every planned day lands within 5% of all four numbers. Common starting points: protein around 0.8–1 g per pound of body weight, fat 20–30% of calories, carbs for the rest.</div>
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
    else { for (const [k, v] of Object.entries(pending.docs)) setDoc(k, v); normalizeDocs(); }
    toast(`Imported from ${pending.source === 'dialed' ? 'a Dialed backup' : 'the old app'}.`, { kind: 'ok' });
    setPending(null);
  };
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
          <Row title="Storage used" trailing={<span className="lrow-val">about {size} KB</span>} sub={storageMode() === 'idb' ? 'Saved in the browser’s database' : 'Saved in browser storage'} />
          <Row title="Erase everything" sub="Start over as a brand-new install" danger onClick={() => setConfirmClear(true)} leading={<Icon name="trash" size={20} style={{ color: 'var(--danger)' }} />} />
        </Group>
      </Section>
      <Sheet open={!!pending} onClose={() => setPending(null)} small title="Restore this file?" subtitle={pending ? (pending.source === 'dialed' ? 'Dialed backup' : 'Old app export') : ''}
        footer={<><Button block onClick={() => apply('merge')}>Add to mine</Button><Button block variant="primary" onClick={() => apply('replace')}>Replace mine</Button></>}>
        <div style={{ fontSize: 15, color: 'var(--fg2)', lineHeight: 1.5 }}>
          <b>Replace mine</b> swaps your data for the file's. <b>Add to mine</b> keeps anything the file doesn't include — use it when the file only holds part of your data, like the old app's history.
        </div>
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

const SECTIONS = { appearance: Appearance, targets: Targets, units: Units, notifications: Notifications, backup: Backup, about: About };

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
