import { useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Icon, Seg } from '../ui/index.jsx';
import { useSettings } from '../fuel/hooks.js';

const TABS = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/fuel', label: 'Fuel', icon: 'fuel' },
  { to: '/train', label: 'Train', icon: 'train' },
  { to: '/body', label: 'Body', icon: 'body' },
  { to: '/more', label: 'More', icon: 'more' },
];

const SIDE = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/fuel', label: 'Fuel', icon: 'fuel' },
  { to: '/train', label: 'Train', icon: 'train' },
  { to: '/body', label: 'Body', icon: 'body' },
  { to: '/more', label: 'Settings', icon: 'gear' },
];

export default function Shell({ children }) {
  const { pathname } = useLocation();
  const [settings, patch] = useSettings();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  return (
    <>
      <nav className="sidebar" aria-label="Sections">
        <div className="brand">
          <Icon name="today" size={24} stroke={2.25} style={{ color: 'var(--accent)' }} />
          <div className="brand-name">DIALED</div>
        </div>
        {SIDE.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `nav${isActive ? ' on' : ''}`}>
            <Icon name={t.icon} size={20} />{t.label}
          </NavLink>
        ))}
        <div className="grow" />
        <div className="side-foot">
          <span className="tiny muted">Theme</span>
          <Seg label="Theme" value={settings.theme} onChange={(v) => patch({ theme: v })} options={[
            { value: 'system', icon: 'monitor', title: 'Match the system' },
            { value: 'light', icon: 'sun', title: 'Light' },
            { value: 'dark', icon: 'moon', title: 'Dark' },
          ]} />
        </div>
      </nav>
      <main className="shell-main">{children}</main>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `tab${isActive ? ' on' : ''}`}>
            <Icon name={t.icon} size={24} stroke={1.9} />{t.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
