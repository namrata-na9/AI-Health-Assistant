// How Sol names a topic in a sentence, so summaries are concrete ("Night sweats are…"),
// never a vague "it". Uses the detail she keeps mentioning when there is one.
import type { CheckIn, ImpactArea, TopicCode } from '../data/types';
import { capitalize } from './labels';

export type Subject = { text: string; plural: boolean };

/** Fallback names when no single detail runs through her check-ins. */
const fallback: Record<TopicCode, Subject> = {
  F1: { text: 'Hot flashes or sweats', plural: true },
  F2: { text: 'Sleep trouble', plural: false },
  F3: { text: 'Mood changes', plural: true },
  F4: { text: 'Low energy and brain fog', plural: true },
  F5: { text: 'Body changes', plural: true },
  F6: { text: 'Changes with sex or your bladder', plural: true },
};

/**
 * A topic's subject: the detail shared by every mention in these check-ins (e.g. "Night sweats"),
 * if it came up at least twice; otherwise a plain name.
 */
export function topicSubject(code: TopicCode, checkIns: CheckIn[]): Subject {
  const mentioned = checkIns.filter((c) => c.topics[code].present === true);
  if (mentioned.length < 2) return fallback[code];
  const first = mentioned[0]?.topics[code].specifics ?? [];
  const shared = first.find((s) => mentioned.every((c) => c.topics[code].specifics.includes(s)));
  if (!shared) return fallback[code];
  return { text: capitalize(shared), plural: /[^s]s$/.test(shared) };
}

/** Verb forms that agree with the subject. */
export const verb = (s: Subject) => ({
  is: s.plural ? 'are' : 'is',
  has: s.plural ? 'have' : 'has',
  hasnt: s.plural ? "haven't" : "hasn't",
});

/** D1 areas, as they read at the end of a sentence ("…mostly at work and with plans"). */
export const areaWords: Record<ImpactArea, string> = {
  work: 'at work',
  family: 'with family',
  social: 'with plans',
  exercise: 'with exercise',
  home: 'at home',
};

/** The one or two areas that came up most in these check-ins, e.g. "at work and with plans". */
export function topAreas(checkIns: CheckIn[]): string | null {
  const counts = new Map<ImpactArea, number>();
  for (const c of checkIns) for (const a of c.D1.areas) counts.set(a, (counts.get(a) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([a]) => areaWords[a]);
  return top.length ? top.join(' and ') : null;
}
