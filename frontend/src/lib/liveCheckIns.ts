// Check-ins from live voice, saved on this device until there's a real history endpoint.
// getHealthHistory() merges them with maya.json, so Home, Trends and Check-ins pick them up.
// Stored under STORAGE_KEY as CheckIn[] (already converted by services/voiceAdapter.ts).
import { useSyncExternalStore } from 'react';
import type { CheckIn } from '../data/types';

export const STORAGE_KEY = 'sol.checkins.live.v1';
/** Ids of Maya's mock check-ins she deleted on this device (the mock file itself never changes). */
export const DELETED_KEY = 'sol.checkins.deleted.v1';

const listeners = new Set<() => void>();
const NONE: CheckIn[] = [];
let cachedRaw: string | null | undefined;
let cached: CheckIn[] = NONE;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

const looksLikeCheckIn = (c: unknown): c is CheckIn =>
  !!c && typeof c === 'object' && typeof (c as CheckIn).id === 'string' && typeof (c as CheckIn).date === 'string' && !!(c as CheckIn).topics;

export function getLiveCheckIns(): CheckIn[] {
  const raw = readRaw();
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cached = Array.isArray(parsed) ? parsed.filter(looksLikeCheckIn) : NONE;
  } catch {
    cached = NONE;
  }
  return cached;
}

function save(list: CheckIn[]) {
  try {
    if (list.length) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage blocked: the check-in just won't survive a reload
  }
  listeners.forEach((l) => l());
}

/** Add (or replace, by id) a finished live check-in. */
export function addLiveCheckIn(c: CheckIn) {
  save([...getLiveCheckIns().filter((x) => x.id !== c.id), c]);
}

/** Undo an auto-save: take a live check-in back out. */
export function removeLiveCheckIn(id: string) {
  save(getLiveCheckIns().filter((x) => x.id !== id));
}

export function getDeletedIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DELETED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** "Delete check-in": live ones are removed; mock ones are hidden on this device. */
export function deleteCheckIn(id: string) {
  if (getLiveCheckIns().some((x) => x.id === id)) return removeLiveCheckIn(id);
  try {
    window.localStorage.setItem(DELETED_KEY, JSON.stringify([...new Set([...getDeletedIds(), id])]));
  } catch {
    // storage blocked: nothing to hide it with
  }
  listeners.forEach((l) => l());
}

/** Demo reset: back to Maya's mock history only, nothing deleted. */
export function clearLiveCheckIns() {
  try {
    window.localStorage.removeItem(DELETED_KEY);
  } catch {
    // ignore
  }
  save([]);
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

export function useLiveCheckIns(): CheckIn[] {
  return useSyncExternalStore(subscribe, getLiveCheckIns, () => NONE);
}

export const findLiveCheckIn = (id: string) => getLiveCheckIns().find((x) => x.id === id) ?? null;

/** "I have more to add": fold a follow-up check-in into the one she just finished, so the day
 *  stays one entry. Her words and the conversation are appended; for each topic, what she said
 *  last wins and quotes are kept from both. Nothing is invented: empty stays empty. */
export function mergeFollowUp(base: CheckIn, extra: CheckIn): CheckIn {
  const union = <T,>(a: T[], b: T[]) => [...new Set([...a, ...b])];
  const topics = Object.fromEntries(
    Object.entries(base.topics).map(([code, t]) => {
      const x = extra.topics[code as keyof CheckIn['topics']];
      const newer = x.bother !== null;
      return [
        code,
        {
          present: x.present === true || t.present === true ? true : (x.present ?? t.present),
          bother: newer ? x.bother : t.bother,
          bother_source: newer ? x.bother_source : t.bother_source,
          specifics: union(t.specifics, x.specifics),
          evidence: union(t.evidence, x.evidence),
        },
      ];
    }),
  ) as CheckIn['topics'];
  const pick = <T,>(a: T | null, b: T | null) => (b !== null ? b : a);
  return {
    ...base,
    duration_sec: base.duration_sec !== null || extra.duration_sec !== null ? (base.duration_sec ?? 0) + (extra.duration_sec ?? 0) : null,
    her_words: [base.her_words, extra.her_words].filter(Boolean).join('\n\n'),
    highlight: base.highlight ?? extra.highlight,
    transcript: [...base.transcript, ...extra.transcript],
    topics,
    F7: extra.F7.value !== null ? extra.F7 : base.F7,
    D1: {
      value: pick(base.D1.value, extra.D1.value),
      source: extra.D1.value !== null ? extra.D1.source : base.D1.source,
      evidence: union(base.D1.evidence, extra.D1.evidence),
      areas: union(base.D1.areas, extra.D1.areas),
    },
    period: {
      started_since_last: pick(base.period.started_since_last, extra.period.started_since_last),
      start_date: pick(base.period.start_date, extra.period.start_date),
      flow: pick(base.period.flow, extra.period.flow),
    },
    context: Object.fromEntries(
      Object.entries(base.context).map(([k, v]) => [k, pick(v, extra.context[k as keyof CheckIn['context']])]),
    ) as CheckIn['context'],
  };
}
