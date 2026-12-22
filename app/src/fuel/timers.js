// Kitchen timers. They live outside any screen, so several can run at once, "Next step" and moving
// around the app leave them alone, and a reload picks them up again (localStorage). When one ends it
// rings until it is dismissed (half a minute at most) and tells whoever listens (the toast).
import { useSyncExternalStore } from 'react';

const KEY = 'dialed:timers';
const RING_FOR = 30000;
const listeners = new Set();
const ringers = new Set();
let timers = [];
try {
  const old = JSON.parse(localStorage.getItem(KEY) || '[]');
  // One that ended while the app was closed is shown as finished, without a late alarm.
  timers = (Array.isArray(old) ? old : []).filter((t) => t && t.endAt > Date.now() - 3600000).map((t) => ({ ...t, rung: t.rung || t.endAt < Date.now() }));
} catch { timers = []; }

let tick = null;
let version = 0;
let audio = null;
let ringing = null;

function save() { try { localStorage.setItem(KEY, JSON.stringify(timers)); } catch { /* private mode */ } }
function emit() { version++; for (const fn of listeners) fn(); }

// Browsers only allow sound after a tap, so the tap that starts a timer also opens the speaker.
function openAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!audio && Ctx) audio = new Ctx();
    if (audio && audio.state === 'suspended') audio.resume();
  } catch { audio = null; }
}
function beep() {
  if (!audio) return;
  if (audio.state === 'suspended') audio.resume();
  [0, 0.22, 0.44].forEach((d) => {
    const o = audio.createOscillator(), g = audio.createGain();
    const at = audio.currentTime + d;
    o.type = 'square'; o.frequency.value = 988;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.18, at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    o.connect(g).connect(audio.destination);
    o.start(at); o.stop(at + 0.18);
  });
}
function silence() { clearInterval(ringing); ringing = null; }
function ring() {
  silence();
  const until = Date.now() + RING_FOR;
  const once = () => { beep(); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); };
  once();
  ringing = setInterval(() => { if (Date.now() > until) silence(); else once(); }, 1400);
}

function run() {
  const due = timers.filter((t) => !t.rung && t.endAt <= Date.now());
  if (due.length) {
    timers = timers.map((t) => (due.includes(t) ? { ...t, rung: true } : t));
    save();
    ring();
    due.forEach((t) => ringers.forEach((fn) => fn(t)));
  }
  if (!timers.some((t) => !t.rung)) { clearInterval(tick); tick = null; }
  emit();
}
function wake() { if (!tick && timers.some((t) => !t.rung)) tick = setInterval(run, 500); }
wake();

// The same timers in another window of the app: stopping one there stops it here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    try { timers = JSON.parse(e.newValue || '[]') || []; } catch { return; }
    if (!timers.some((t) => t.rung)) silence();
    wake(); emit();
  });
}

export function startTimer({ id, label, minutes }) {
  openAudio();
  timers = [...timers.filter((t) => t.id !== id), { id, label, total: minutes, endAt: Date.now() + minutes * 60000, rung: false }];
  save(); wake(); emit();
}
export function stopTimer(id) {
  timers = timers.filter((t) => t.id !== id);
  if (!timers.some((t) => t.rung)) silence();
  save(); emit();
}
export function onRing(fn) { ringers.add(fn); return () => ringers.delete(fn); }
export function useTimers() {
  useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => version);
  return timers;
}
