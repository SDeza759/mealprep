import { Group, PageHead, Icon, cx, useIsDesktop } from '../ui/index.jsx';

// Not built yet. Says what is coming in plain words — no dead controls.
export default function Train() {
  const desktop = useIsDesktop();
  return (
    <div className={cx('page', desktop && 'narrow')}>
      <PageHead title="Train" />
      <Group>
        <div className="soon">
          <div className="soon-icon"><Icon name="train" size={30} stroke={2} /></div>
          <div className="soon-title">Training is on the way</div>
          <div className="soon-body">Plan your sessions and log your lifts here, next to your food.</div>
          <div className="soon-list">
            <div><Icon name="check" size={18} stroke={2.5} />Your program, week by week, with every set logged</div>
            <div><Icon name="check" size={18} stroke={2.5} />Lifting days get more carbs, planned automatically</div>
          </div>
        </div>
      </Group>
    </div>
  );
}
