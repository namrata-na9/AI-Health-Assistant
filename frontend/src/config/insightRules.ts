// ============================================================================
// INSIGHT RULES: when Sol suggests "worth mentioning to your doctor".
// Used for the Home insight AND for which topics Sol pre-selects in her doctor notes.
// [needs clinician check] These thresholds are placeholders chosen by the
// team, not clinical guidance. Ask our clinician to confirm or change them.
// ============================================================================

import { numberWord } from '../lib/labels';
import { verb, type Subject } from '../lib/subject';

export const insightRules = {
  /** How many of her most recent check-ins to look at. */
  windowSize: 4,

  /** Rule A: a topic came up in at least this many of the recent check-ins. */
  minMentionsInWindow: 3,

  /** Rule B: her most recent rating for a topic is at least this (3 = "a lot", 4 = "extremely"). */
  minBotherInLatest: 3,

  /** Topics that can trigger a suggestion. D1 (daily impact) is not a symptom, so it's left out. */
  topics: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'] as const,
};

/**
 * Wording. Max 2 short sentences, no diagnosis, nothing alarming. [needs clinician check]
 * Always name the topic (never a vague "it"); small numbers as words.
 */
export const insightCopy = {
  frequent: (s: Subject, count: number, window: number) =>
    count === window
      ? `${s.text} came up in each of your last ${numberWord(window)} check-ins.`
      : `${s.text} came up in ${numberWord(count)} of your last ${numberWord(window)} check-ins.`,
  botheringALot: (s: Subject) => `${s.text} ${verb(s).has} been rough lately.`,
  nextStep: 'Might be worth mentioning to your doctor.',
  action: 'Prep my notes',
  nothingNotable: 'Nothing new stands out lately. Each check-in helps you see the bigger picture.',
};
