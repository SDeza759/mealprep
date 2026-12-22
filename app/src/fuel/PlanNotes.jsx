import { Button } from '../ui/index.jsx';
import { listText } from '../core/planOps.js';
import { plural } from './common.js';
import { useOldTargets, useUnwanted } from './hooks.js';

function Note({ text, action, onClick }) {
  return (
    <div className="callout plan-note">
      <span className="grow">{text}</span>
      <Button size="sm" onClick={onClick}>{action}</Button>
    </div>
  );
}

// Shown when the plan is older than a change in settings: the coming days still sized for the
// previous targets, or holding a food that is now left out. One tap fixes them; the toast undoes it.
export function OldTargetsNote() {
  const { count, adjust } = useOldTargets();
  if (!count) return null;
  return <Note text={`${plural(count, 'planned day')} still ${count === 1 ? 'uses' : 'use'} your old targets.`} action="Adjust portions" onClick={adjust} />;
}
export function UnwantedNote() {
  const { count, names, replace } = useUnwanted();
  if (!count) return null;
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return <Note text={`${plural(count, 'planned day')} ${count === 1 ? 'has' : 'have'} food you leave out: ${listText(shown)}.`} action="Replace meals" onClick={replace} />;
}
