import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow/700.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import './theme/tokens.css';
import './theme/base.css';
import { createRoot } from 'react-dom/client';
import { boot } from './store/store.js';
import App from './App.jsx';
import { RecoveryScreen, SlowStart } from './shell/Recovery.jsx';

const root = createRoot(document.getElementById('root'));
root.render(<div className="splash">Loading…</div>);

// Another window can hold the database and keep this one waiting: say so instead of loading for ever.
const slow = setTimeout(() => root.render(<SlowStart />), 8000);

boot()
  .then(() => { clearTimeout(slow); root.render(<App />); })
  .catch((err) => {
    clearTimeout(slow);
    console.error(err);
    root.render(<RecoveryScreen error={err} />);
  });
