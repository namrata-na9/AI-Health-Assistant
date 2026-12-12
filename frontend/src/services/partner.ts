// Mock sharing service. Stands in for the backend's support-circle API
// plus the endpoints our flow still needs.
// State lives in this browser (localStorage) so her phone and the supporter's phone in the
// demo view stay in sync. Swap these functions for real API calls later; screens don't change.
import { useSyncExternalStore } from 'react';
import seed from '../data/circle.json';
import type { CircleState, ShareLevel, Supporter, SupporterChannel, SupporterReport } from '../data/circleTypes';

export const STORAGE_KEY = 'sol.circle.v1';
const seedState = seed as CircleState;
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: CircleState = seedState;

/** Today's date in her time zone, as YYYY-MM-DD. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function read(): CircleState {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const parsed = raw ? (JSON.parse(raw) as CircleState) : null;
    cached = parsed && Array.isArray(parsed.supporters) && Array.isArray(parsed.reports) ? parsed : seedState;
  } catch {
    cached = seedState;
  }
  return cached;
}

function write(next: CircleState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    cached = next; // storage blocked: keep it in memory for this page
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

/** React hook: the whole circle, live (also across the two phones in the demo view). */
export function useCircle(): CircleState {
  return useSyncExternalStore(subscribe, read, () => seedState);
}

// ---- Her side --------------------------------------------------------------

/** People she shares with (not removed). Real API: GET /connections?user_id= (needed). */
export const activeSupporters = (s: CircleState) => s.supporters.filter((p) => p.status !== 'removed');

export const findSupporter = (s: CircleState, id: string) => s.supporters.find((p) => p.id === id) ?? null;

/** The link that opens the supporter's view. */
export const inviteLink = (id: string) =>
  `${window.location.origin}${window.location.pathname}#/support/${encodeURIComponent(id)}`;

/** Her creating an invite. Real API: POST /connections/invite from her side (needed). */
export function inviteSupporter(input: {
  name: string;
  relationship: string;
  level: ShareLevel;
  channel: SupporterChannel;
}): Supporter {
  const s = read();
  const supporter: Supporter = {
    id: `sup_${Date.now().toString(36)}`,
    name: input.name.trim(),
    relationship: input.relationship.trim(),
    level: input.level,
    status: 'pending',
    channel: input.channel,
    can_report: false,
    paused: false,
    invited_at: today(),
    connected_at: null,
  };
  write({ ...s, supporters: [...s.supporters, supporter] });
  return supporter;
}

/** Change level, pause, or "can send me things they notice". Real API: PATCH /connections/:id (needed). */
export function updateSupporter(id: string, patch: Partial<Pick<Supporter, 'level' | 'paused' | 'can_report' | 'channel'>>) {
  const s = read();
  write({ ...s, supporters: s.supporters.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
}

/** Remove someone. They lose access right away. Real API: DELETE /connections/:id (needed). */
export function removeSupporter(id: string) {
  const s = read();
  write({ ...s, supporters: s.supporters.map((p) => (p.id === id ? { ...p, status: 'removed' as const } : p)) });
}

/** Reports waiting for her. Real API: GET /support/reports?status=pending (needed). */
export const pendingReports = (s: CircleState) =>
  s.reports.filter((r) => r.status === 'pending' && findSupporter(s, r.supporter_id)?.status === 'connected');

/** Reports she added to her check-ins, newest first, with who sent them. Shown as theirs, never as her words. */
export const approvedReports = (s: CircleState) =>
  s.reports
    .filter((r) => r.status === 'approved')
    .map((r) => ({ ...r, from: findSupporter(s, r.supporter_id)?.name ?? 'Someone in your circle' }))
    .sort((a, b) => b.received_at.localeCompare(a.received_at));

/** She approves or dismisses a report. Real API: PATCH /support/reports/:id (needed). */
export function reviewReport(id: string, status: 'approved' | 'dismissed') {
  const s = read();
  write({ ...s, reports: s.reports.map((r) => (r.id === id ? { ...r, status, reviewed_at: today() } : r)) });
}

// ---- Supporter side --------------------------------------------------------

/** Supporter accepts the invite from their link. Real API: POST /connections/:id/accept (needed). */
export function acceptInvite(id: string) {
  const s = read();
  write({
    ...s,
    supporters: s.supporters.map((p) =>
      p.id === id && p.status === 'pending' ? { ...p, status: 'connected' as const, connected_at: today() } : p,
    ),
  });
}

/** Supporter sends something they noticed. Only if she allows it. Real API: POST /support/reports (needed). */
export function sendReport(supporterId: string, text: string, via: SupporterChannel): SupporterReport | null {
  const s = read();
  const p = findSupporter(s, supporterId);
  if (!p || p.status !== 'connected' || p.paused || !p.can_report || !text.trim()) return null;
  const report: SupporterReport = {
    id: `rep_${Date.now().toString(36)}`,
    supporter_id: supporterId,
    text: text.trim(),
    received_at: today(),
    via,
    status: 'pending',
    reviewed_at: null,
  };
  write({ ...s, reports: [...s.reports, report] });
  return report;
}

/** Demo only: back to the starting data. */
export function resetCircle() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  cachedRaw = undefined;
  listeners.forEach((l) => l());
}
