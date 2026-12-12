// "Your care team" (Payal's feedback): the wider care around her, for her profile and the doctor
// summary's "Other care and support". Neutral wording, no judgement of any care she gets.
import type { CareEntry, CareType } from '../data/types';

export const careTypes: { value: CareType; label: string; noun: string; verb: string }[] = [
  { value: 'doctor', label: 'Other doctor', noun: 'a doctor', verb: 'Sees' },
  { value: 'dietitian', label: 'Dietitian', noun: 'a dietitian', verb: 'Sees' },
  { value: 'gym', label: 'Gym or trainer', noun: 'a gym or trainer', verb: 'Goes to' },
  { value: 'therapist', label: 'Therapist', noun: 'a therapist', verb: 'Sees' },
  { value: 'physical_therapist', label: 'Physical therapist', noun: 'a physical therapist', verb: 'Sees' },
  { value: 'other', label: 'Other', noun: 'other care', verb: 'Gets' },
];

const typeOf = (t: CareType) => careTypes.find((c) => c.value === t) ?? careTypes[careTypes.length - 1];

export const careLabel = (e: CareEntry) => typeOf(e.type).label;

/** "Oct 2026" from "2026-10" */
export const sinceWords = (ym: string) => new Date(`${ym}-15T12:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

/** Profile meta line: "Dietitian · monthly · since Oct 2026" (type shown only when a name heads the row). */
export function careMeta(e: CareEntry) {
  const m = [e.name ? careLabel(e) : null, e.frequency, e.since ? `since ${sinceWords(e.since)}` : null].filter(Boolean).join(' · ');
  return m.charAt(0).toUpperCase() + m.slice(1);
}

/** Doctor summary line: "Sees a dietitian monthly (since Oct 2026)." / "Sees a doctor (Primary care) yearly." */
export function careLine(e: CareEntry) {
  const t = typeOf(e.type);
  const parts = [t.verb, t.noun, e.name ? `(${e.name})` : null, e.frequency, e.since ? `(since ${sinceWords(e.since)})` : null];
  return `${parts.filter(Boolean).join(' ')}.`;
}
