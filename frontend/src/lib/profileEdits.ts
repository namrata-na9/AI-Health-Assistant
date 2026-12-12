// Her edits to "About you", saved on this device until there's a backend (key sol.profile.v1).
// Merged over the mock profile in services/health.ts, so every screen (and the doctor summary)
// uses what she entered. Only what she types or picks is stored; nothing is inferred.
import { useSyncExternalStore } from 'react';
import type { Profile } from '../data/types';

export const STORAGE_KEY = 'sol.profile.v1';
export type ProfileEdits = Partial<Omit<Profile, 'id'>>;

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: ProfileEdits = {};

export function getProfileEdits(): ProfileEdits {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    cached = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ProfileEdits) : {};
  } catch {
    cached = {};
  }
  return cached;
}

export function editProfile(patch: ProfileEdits) {
  const next = { ...getProfileEdits(), ...patch };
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

export const useProfileEdits = (): ProfileEdits => useSyncExternalStore(subscribe, getProfileEdits, () => ({}));

export const withEdits = (base: Profile, edits: ProfileEdits): Profile => ({ ...base, ...edits });
