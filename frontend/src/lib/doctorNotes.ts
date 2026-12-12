// Her doctor notes: which topics go into the Phase 3 summary.
// Sol pre-selects topics using config/insightRules.ts [needs clinician check]; she can add
// topics Sol didn't pick and remove ones it did. Only her changes are saved on this device
// (localStorage), so the suggestions stay current as new check-ins arrive.
// Stored shape under STORAGE_KEY: { added: TrendCode[], removed: TrendCode[], updated_at: ISO string }.
// Phase 3: call doctorNotes(suggested, getDoctorNoteChoices()) to get the final list.
import { useSyncExternalStore } from 'react';
import { trendLabel, type TrendCode } from './trends';

export const STORAGE_KEY = 'sol.doctorNotes.v2';

export type Choices = { added: TrendCode[]; removed: TrendCode[] };
export type NoteTopic = { code: TrendCode; by: 'sol' | 'you' };

const validCodes = Object.keys(trendLabel) as TrendCode[];
const empty: Choices = { added: [], removed: [] };
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: Choices = empty;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage blocked (private mode): fall back to Sol's suggestions only
  }
}

const clean = (xs: unknown): TrendCode[] =>
  Array.isArray(xs) ? xs.filter((t): t is TrendCode => validCodes.includes(t as TrendCode)) : [];

/** Her own changes to Sol's suggestions. */
export function getDoctorNoteChoices(): Choices {
  const raw = readRaw();
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<Choices>) : null;
    cached = parsed ? { added: clean(parsed.added), removed: clean(parsed.removed) } : empty;
  } catch {
    cached = empty;
  }
  return cached;
}

/** Final list: Sol's suggestions she kept, then topics she added. */
export function doctorNotes(suggested: TrendCode[], choices: Choices): NoteTopic[] {
  return [
    ...suggested.filter((c) => !choices.removed.includes(c)).map((code) => ({ code, by: 'sol' as const })),
    ...choices.added.filter((c) => !suggested.includes(c)).map((code) => ({ code, by: 'you' as const })),
  ];
}

function save(choices: Choices) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...choices, updated_at: new Date().toISOString() }));
  } catch {
    // ignore: the change just won't survive a reload
  }
  listeners.forEach((l) => l());
}

/** Add or remove a topic, remembering only how she differs from Sol's suggestions. */
export function toggleDoctorNote(code: TrendCode, suggested: TrendCode[]) {
  const { added, removed } = getDoctorNoteChoices();
  const isSuggested = suggested.includes(code);
  const selected = isSuggested ? !removed.includes(code) : added.includes(code);
  const without = (xs: TrendCode[]) => xs.filter((c) => c !== code);
  if (isSuggested) save({ added: without(added), removed: selected ? [...removed, code] : without(removed) });
  else save({ removed: without(removed), added: selected ? without(added) : [...added, code] });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === STORAGE_KEY && listener();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** React hook: her changes, updating everywhere when one is toggled. */
export function useDoctorNoteChoices(): Choices {
  return useSyncExternalStore(subscribe, getDoctorNoteChoices, () => empty);
}
