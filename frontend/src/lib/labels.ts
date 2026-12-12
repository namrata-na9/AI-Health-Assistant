import type { Bother, TopicCode } from '../data/types';

/** Short everyday names for each clinician topic code. Never "perimenopause". */
export const topicLabel: Record<TopicCode, string> = {
  F1: 'Hot flashes or sweats',
  F2: 'Sleep trouble',
  F3: 'Mood changes',
  F4: 'Low energy or brain fog',
  F5: 'Body changes',
  F6: 'Sex, vaginal or bladder changes',
};

/** The hidden 0–4 scale in words. Shown instead of numbers. */
export const botherWords: Record<Bother, string> = {
  0: 'not at all',
  1: 'a little',
  2: 'some',
  3: 'a lot',
  4: 'extremely',
};

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Small numbers as words ("three"); day counts stay as digits elsewhere. */
export const numberWord = (n: number) =>
  ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ?? String(n);
