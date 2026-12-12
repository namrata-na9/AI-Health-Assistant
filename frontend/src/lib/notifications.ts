// Notification choices on her Profile, saved on this device (key sol.notify.v1). Design only:
// nothing is sent yet. Calendar connection is not built yet (one-line sheet).
import { useSyncExternalStore } from 'react';

export type NotifyKey = 'checkins' | 'circle' | 'patterns' | 'appointments';
export const notifyItems: { key: NotifyKey; label: string; description: string }[] = [
  { key: 'checkins', label: 'Check-ins', description: 'Reminders on your channel' },
  { key: 'circle', label: 'Your circle', description: 'When someone shares what they noticed' },
  { key: 'patterns', label: 'Patterns Sol notices', description: 'Things worth knowing' },
  { key: 'appointments', label: 'Appointments', description: 'Reminders and notes before your visit' },
];

export const STORAGE_KEY = 'sol.notify.v1';
type Settings = Record<NotifyKey, boolean>;
const DEFAULTS: Settings = { checkins: true, circle: true, patterns: true, appointments: true };

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: Settings = DEFAULTS;

function read(): Settings {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    cached = { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    cached = DEFAULTS;
  }
  return cached;
}

export function setNotify(key: NotifyKey, on: boolean) {
  const next = { ...read(), [key]: on };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    cached = next;
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => (e.key === STORAGE_KEY || e.key === null) && listener();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export const useNotify = (): Settings => useSyncExternalStore(subscribe, read, () => DEFAULTS);
