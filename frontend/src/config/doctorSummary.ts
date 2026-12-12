// ============================================================================
// DOCTOR SUMMARY: wording and structure for the printable one-page summary.
// Written for her clinician, so clinical terms are allowed here (unlike her other
// screens). Never a diagnosis, treatment advice or a cause.
// [needs clinician check] Everything in this file: confirm with Payal.
// ============================================================================
import type { TrendCode } from '../lib/trends';

/** Plain name + clinical term in brackets. [needs clinician check] */
export const summaryTopic: Record<TrendCode, { plain: string; clinical: string }> = {
  F1: { plain: 'Hot flashes or night sweats', clinical: 'vasomotor symptoms' },
  F2: { plain: 'Sleep trouble', clinical: 'sleep disturbance' },
  F3: { plain: 'Mood changes', clinical: 'mood symptoms' },
  F4: { plain: 'Low energy or brain fog', clinical: 'fatigue; cognitive symptoms' },
  F5: { plain: 'Body changes', clinical: 'somatic symptoms, e.g. joint aches, headache' },
  F6: { plain: 'Sex, vaginal or bladder changes', clinical: 'genitourinary and sexual symptoms' },
  D1: { plain: 'Getting in the way of daily life', clinical: 'functional impact' },
};

/** Groups on the summary, in order. [needs clinician check] */
export const summaryGroups: { title: string; codes: TrendCode[] }[] = [
  { title: 'Physical', codes: ['F1', 'F2', 'F5'] },
  { title: 'Mood & energy', codes: ['F3', 'F4'] },
  { title: 'Sex & bladder', codes: ['F6'] },
  { title: 'Impact on daily life', codes: ['D1'] },
];

/** How many recent check-ins "how often it came up" looks at. */
export const recentWindow = 5;

/**
 * "Worth discussing": standard midlife checks a clinician may consider. Neutral, general,
 * the same for everyone; never chosen from her symptoms (that would read as advice).
 * [needs clinician check] The whole section, list and wording.
 */
export const worthDiscussing = {
  title: 'Worth discussing',
  intro: 'Standard midlife checks a clinician may consider:',
  items: ['Thyroid function', 'Iron levels and blood count', 'Blood sugar', 'Blood pressure', 'Cholesterol'],
};

/** Period section: never state a stage. [needs clinician check] */
export const periodNote = 'Cycle changes reported; stage to be assessed by clinician.';

export const summaryCopy = {
  title: 'Symptom summary for appointment',
  notDiscussed: 'Not discussed',
  footer: 'Prepared from patient-reported check-ins with Sol. Not a diagnosis.',
  intro: "Here's a summary for your appointment. Check it over, then print or save it.",
};
