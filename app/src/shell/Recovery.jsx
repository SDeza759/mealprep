import { Component, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from '../ui/index.jsx';
import { allDocs, replaceAll } from '../store/store.js';
import { buildBackup, saveJson, backupFileName } from '../store/backup.js';
import { cleanDocs } from '../store/check.js';

// What shows instead of a blank page when a screen cannot be drawn. The usual cause is one damaged
// piece of saved data, which would fail again on every start — so it offers a copy of everything
// first, then a repair that leaves out only what cannot be read.
export function RecoveryScreen({ error }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const save = async () => {
    try { const r = await saveJson(backupFileName(), buildBackup()); if (r !== 'cancelled') setNote('Copy saved.'); }
    catch { setNote('The copy could not be saved.'); }
  };
  const repair = async () => {
    setBusy(true);
    try { await replaceAll(cleanDocs(allDocs()).docs); window.location.assign(import.meta.env.BASE_URL); }
    catch { setBusy(false); setNote('The repair did not work. Save a copy and reload.'); }
  };
  return (
    <div className="recovery">
      <h1 className="page-title">Something went wrong</h1>
      <p>Dialed could not show this page. Your data is still on this device.</p>
      <p>Reload first. If this page comes back, save a copy of your data and then repair it: that leaves out only the parts that can't be read.</p>
      <div className="stack">
        <Button variant="primary" block icon="refresh" onClick={() => window.location.reload()}>Reload</Button>
        <Button block icon="download" onClick={save}>Save a copy of my data</Button>
        <Button block disabled={busy} onClick={repair}>Repair my data</Button>
      </div>
      {note && <p className="small" role="status">{note}</p>}
      <p className="tiny muted">{String((error && error.message) || error || '')}</p>
    </div>
  );
}

export function SlowStart() {
  return (
    <div className="recovery">
      <h1 className="page-title">Still loading</h1>
      <p>Dialed is waiting for its data, which another window may be using. Close other windows or tabs with Dialed open, then reload.</p>
      <Button variant="primary" block icon="refresh" onClick={() => window.location.reload()}>Reload</Button>
    </div>
  );
}

export class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('[dialed]', error, info); }
  componentDidUpdate(prev) { if (this.state.error && prev.at !== this.props.at) this.setState({ error: null }); }
  render() { return this.state.error ? <RecoveryScreen error={this.state.error} /> : this.props.children; }
}
// Around the pages: the tabs keep working, and going to another page tries again.
export function PageBoundary({ children }) {
  const { pathname } = useLocation();
  return <ErrorBoundary at={pathname}>{children}</ErrorBoundary>;
}
