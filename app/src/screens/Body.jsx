import { Group, PageHead, Icon, cx, useIsDesktop } from '../ui/index.jsx';

// Not built yet. Says what is coming in plain words — no dead controls.
export default function Body() {
  const desktop = useIsDesktop();
  return (
    <div className={cx('page', desktop && 'narrow')}>
      <PageHead title="Body" />
      <Group>
        <div className="soon">
          <div className="soon-icon"><Icon name="body" size={30} stroke={2} /></div>
          <div className="soon-title">Weigh-ins are on the way</div>
          <div className="soon-body">Log your morning weight and see the real trend through the daily noise.</div>
          <div className="soon-list">
            <div><Icon name="check" size={18} stroke={2.5} />A smoothed trend line instead of day-to-day swings</div>
            <div><Icon name="check" size={18} stroke={2.5} />Next week's calories adjust to your goal from that trend</div>
          </div>
        </div>
      </Group>
    </div>
  );
}
