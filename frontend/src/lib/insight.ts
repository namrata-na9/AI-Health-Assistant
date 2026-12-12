// Picks ONE insight for Home, calculated in code from her check-ins (no AI-written text).
import { insightCopy, insightRules } from '../config/insightRules';
import type { CheckIn, TopicCode } from '../data/types';
import { topicSubject } from './subject';

export type Insight =
  | { kind: 'suggest'; text: string; nextStep: string; action: string; topic: TopicCode }
  | { kind: 'calm'; text: string };

export function pickInsight(checkIns: CheckIn[]): Insight {
  const { windowSize, minMentionsInWindow, minBotherInLatest, topics } = insightRules;
  const recent = [...checkIns].sort((a, b) => a.date.localeCompare(b.date)).slice(-windowSize);
  if (recent.length === 0) return { kind: 'calm', text: insightCopy.nothingNotable };

  const scored = topics.map((code) => {
    const mentions = recent.filter((c) => c.topics[code].present === true).length;
    const totalBother = recent.reduce((sum, c) => sum + (c.topics[code].bother ?? 0), 0);
    const latest = [...recent].reverse().find((c) => c.topics[code].bother !== null)?.topics[code].bother ?? null;
    return { code, mentions, totalBother, latest };
  });

  // Rule A: came up often. Most mentions first, then most bothersome overall.
  const frequent = scored
    .filter((s) => s.mentions >= minMentionsInWindow)
    .sort((a, b) => b.mentions - a.mentions || b.totalBother - a.totalBother)[0];
  if (frequent) {
    return {
      kind: 'suggest',
      topic: frequent.code,
      text: insightCopy.frequent(topicSubject(frequent.code, recent), frequent.mentions, recent.length),
      nextStep: insightCopy.nextStep,
      action: insightCopy.action,
    };
  }

  // Rule B: most recent rating is "a lot" or "extremely".
  const heavy = scored
    .filter((s) => s.latest !== null && s.latest >= minBotherInLatest)
    .sort((a, b) => (b.latest ?? 0) - (a.latest ?? 0))[0];
  if (heavy) {
    return {
      kind: 'suggest',
      topic: heavy.code,
      text: insightCopy.botheringALot(topicSubject(heavy.code, recent)),
      nextStep: insightCopy.nextStep,
      action: insightCopy.action,
    };
  }

  return { kind: 'calm', text: insightCopy.nothingNotable };
}

/**
 * Topics Sol pre-selects for her doctor notes, using the same rules (config/insightRules.ts):
 * came up in 3+ of her last 4 check-ins, or her latest rating is "a lot" or "extremely".
 */
export function suggestedForDoctor(checkIns: CheckIn[]): TopicCode[] {
  const { windowSize, minMentionsInWindow, minBotherInLatest, topics } = insightRules;
  const recent = [...checkIns].sort((a, b) => a.date.localeCompare(b.date)).slice(-windowSize);
  return topics.filter((code) => {
    const mentions = recent.filter((c) => c.topics[code].present === true).length;
    const latest = [...recent].reverse().find((c) => c.topics[code].bother !== null)?.topics[code].bother ?? null;
    return mentions >= minMentionsInWindow || (latest !== null && latest >= minBotherInLatest);
  });
}
