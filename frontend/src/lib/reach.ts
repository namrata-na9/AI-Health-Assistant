// "How Sol reaches you": her channels, the one she prefers and her check-in day and time.
// Only "live" and "connected" channels can be preferred. Channels that aren't built ("later") show no
// status tag; tapping one opens a one-line sheet and never pretends to work.
// Saved in this browser (localStorage) until there's a backend. Telegram is a placeholder
// until we confirm our teammate's bot.
import { useSyncExternalStore } from 'react';
import type { IconName } from '@coinbase/cds-common/types/IconName';

export type ReachChannel = 'phone' | 'telegram' | 'slack' | 'email';
export type ReachStatus = 'Live' | 'Connected' | 'later';

export const reachChannels: { id: ReachChannel; name: string; description: string; icon: IconName; status: ReachStatus }[] = [
  { id: 'phone', name: 'Phone call', description: 'Sol calls you for a quick check-in.', icon: 'phone', status: 'Live' },
  { id: 'telegram', name: 'Telegram', description: 'Message Sol anytime.', icon: 'paperAirplane', status: 'Connected' },
  { id: 'slack', name: 'Slack', description: 'Tag @Sol in a message.', icon: 'atSign', status: 'later' },
  { id: 'email', name: 'Email', description: 'A weekly check-in in your inbox.', icon: 'email', status: 'later' },
];

export const isWorking = (c: ReachChannel) => reachChannels.find((x) => x.id === c)?.status !== 'later';

export type ReachSettings = { preferred: ReachChannel; day: number; hour: number }; // day: 0 Sunday … 6 Saturday
export const STORAGE_KEY = 'sol.reach.v1';
const DEFAULTS: ReachSettings = { preferred: 'phone', day: 5, hour: 19 };

export const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const hourWords = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`;
/** e.g. "Fridays, 7pm" */
export const scheduleWords = (s: ReachSettings) => `${dayNames[s.day]}s, ${hourWords(s.hour)}`;

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: ReachSettings = DEFAULTS;

function read(): ReachSettings {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const p = raw ? (JSON.parse(raw) as Partial<ReachSettings>) : {};
    const preferred = p.preferred && isWorking(p.preferred) ? p.preferred : DEFAULTS.preferred;
    const day = Number.isInteger(p.day) && p.day! >= 0 && p.day! <= 6 ? p.day! : DEFAULTS.day;
    const hour = Number.isInteger(p.hour) && p.hour! >= 0 && p.hour! <= 23 ? p.hour! : DEFAULTS.hour;
    cached = { preferred, day, hour };
  } catch {
    cached = DEFAULTS;
  }
  return cached;
}

export function setReach(patch: Partial<ReachSettings>) {
  const next = { ...read(), ...patch };
  if (!isWorking(next.preferred)) return; // never prefer a channel that isn't working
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

export const useReach = (): ReachSettings => useSyncExternalStore(subscribe, read, () => DEFAULTS);

/** Home's "Remind me tomorrow" line, on her preferred channel. */
export function reminderLine(s: ReachSettings) {
  return s.preferred === 'phone'
    ? `Okay, I'll call you tomorrow at ${hourWords(s.hour)}.`
    : `Okay, I'll message you on Telegram tomorrow at ${hourWords(s.hour)}.`;
}
