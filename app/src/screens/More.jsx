import { useNavigate } from 'react-router-dom';
import { Group, Row, Section, PageHead, Icon, cx, useIsDesktop } from '../ui/index.jsx';
import { useSettings, useTargets } from '../fuel/hooks.js';
import { ACCENTS } from '../store/defaults.js';
import { fmtInt } from '../core/display.js';

const THEME_LABEL = { system: 'System', light: 'Light', dark: 'Dark' };

export default function More() {
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const [settings] = useSettings();
  const T = useTargets();
  const t = settings.targets;
  const f = settings.food;
  const left = f.groups.length + f.ingredients.length + f.recipes.length;
  const go = (s) => () => navigate(`/more/${s}`);
  const val = (text, warn) => <span className="lrow-val" style={warn ? { color: 'var(--warn)' } : undefined}>{text}</span>;

  return (
    <div className={cx('page', desktop && 'narrow')}>
      <PageHead title="Settings" />
      <Section label="Nutrition">
        <Group>
          <Row title="Daily targets" onClick={go('targets')} chevron
            trailing={T.pctValid ? val(`${fmtInt(T.calories)} kcal · ${t.carbPct}/${t.proteinPct}/${t.fatPct}`) : val('Needs fixing', true)} />
          <Row title="Food preferences" onClick={go('food')} chevron trailing={val(left ? `${left} left out` : f.maxMinutes ? `Up to ${f.maxMinutes} min` : 'Everything')} />
          <Row title="Units" onClick={go('units')} chevron trailing={val(settings.units === 'metric' ? 'kg · g' : 'lb · oz')} />
        </Group>
      </Section>
      <Section label="App">
        <Group>
          <Row title="Appearance" onClick={go('appearance')} chevron trailing={val(`${THEME_LABEL[settings.theme] || 'System'} · ${(ACCENTS[settings.accent] || ACCENTS.orange).label}`)} />
          <Row title="Notifications" onClick={go('notifications')} chevron trailing={val(settings.notifications.enabled ? 'On' : 'Off')} />
        </Group>
      </Section>
      <Section label="Data">
        <Group>
          <Row title="Backup and restore" onClick={go('backup')} chevron />
          <Row title="About Dialed" onClick={go('about')} chevron />
        </Group>
      </Section>
      <div className="note hstack-sm" style={{ alignItems: 'flex-start' }}><Icon name="info" size={16} style={{ marginTop: 1 }} />Everything stays on this device — no account, nothing sent anywhere.</div>
    </div>
  );
}
