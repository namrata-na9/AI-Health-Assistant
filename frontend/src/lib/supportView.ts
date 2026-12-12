// Builds EXACTLY what a supporter may see, from her data and her sharing choice.
// This is the privacy boundary: nothing else from her record reaches the supporter screens.
// Never included: her words, quotes, transcripts, conversations with Sol, check-in details,
// medications, periods, or anything about sex, vaginal or bladder health (F6).
import {
  areaWord,
  conversationStarters,
  generalTips,
  learnCard,
  tipsByArea,
  type SupportArea,
} from '../config/supportTips';
import type { Supporter } from '../data/circleTypes';
import type { Bother, CheckIn, TopicCode } from '../data/types';
import { botherWords, capitalize } from './labels';
import { series, sortByDate, trendLabel } from './trends';

/** Topics a supporter can ever see, and the plain area each belongs to. F6 is never shared. */
const sharedTopics: Record<Exclude<TopicCode, 'F6'>, SupportArea> = {
  F1: 'sleep',
  F2: 'sleep',
  F3: 'mood',
  F4: 'energy',
  F5: 'body',
};
const SHARED = Object.keys(sharedTopics) as Exclude<TopicCode, 'F6'>[];

export type SupportTrend = {
  label: string; // e.g. "Sleep trouble"
  level: string; // e.g. "A lot lately"
  change: string | null; // e.g. "More than in October"
  line: (number | null)[]; // weekly 0–4 values for a tiny line, no labels
};

export type SupportView =
  | { state: 'unavailable' } // removed, or no such link
  | { state: 'paused'; herName: string }
  | {
      state: 'active';
      herName: string;
      supporterName: string;
      level: Supporter['level'];
      joined: boolean;
      canReport: boolean;
      /** "overview" only: one short line. */
      overview: string | null;
      /** "dashboard" only: topic names with levels in words. */
      trends: SupportTrend[];
      tips: string[];
      learn: { title: string; body: string } | null;
      starters: string[];
      /** Sol's weekly text to them (SMS). Uses only what their level already shows. */
      nudge: string;
    };

const monthName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long' });
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** Last 4 weeks vs. earlier, for one topic. */
function trendFor(cs: CheckIn[], code: Exclude<TopicCode, 'F6'>): SupportTrend | null {
  const sorted = sortByDate(cs);
  const last = sorted[sorted.length - 1];
  if (!last) return null;
  const cutoff = new Date(`${last.date}T12:00:00`);
  cutoff.setDate(cutoff.getDate() - 27);
  const recent = sorted.filter((c) => new Date(`${c.date}T12:00:00`) >= cutoff);
  const before = sorted.filter((c) => new Date(`${c.date}T12:00:00`) < cutoff);
  const vals = (xs: CheckIn[]) => xs.map((c) => c.topics[code].bother).filter((b): b is Bother => b !== null);
  if (!recent.some((c) => c.topics[code].present === true)) return null;
  const a = avg(vals(recent));
  if (a === null || a < 1) return null;
  const b = avg(vals(before));
  let change: string | null = null;
  if (b !== null && before[0]) {
    const month = monthName(before[0].date);
    change = a - b >= 0.75 ? `More than in ${month}` : b - a >= 0.75 ? `Less than in ${month}` : `About the same as in ${month}`;
  }
  return {
    label: trendLabel[code],
    level: `${capitalize(botherWords[Math.round(a) as Bother])} lately`,
    change,
    line: series(cs, code),
  };
}

/** Areas that stood out in her latest check-in (only shared areas). */
function latestAreas(cs: CheckIn[]): { rough: SupportArea[]; some: SupportArea[] } {
  const last = sortByDate(cs).pop();
  const rough: SupportArea[] = [];
  const some: SupportArea[] = [];
  if (!last) return { rough, some };
  for (const code of SHARED) {
    const b = last.topics[code].bother;
    const area = sharedTopics[code];
    if (b !== null && b >= 3 && !rough.includes(area)) rough.push(area);
    else if (b === 2 && !some.includes(area) && !rough.includes(area)) some.push(area);
  }
  return { rough, some };
}

const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** One short line, e.g. "A rough week for sleep and energy." */
function overviewLine(cs: CheckIn[]): string {
  const { rough, some } = latestAreas(cs);
  if (rough.length) return `A rough week for ${joinAnd(rough.slice(0, 2).map((a) => areaWord[a]))}.`;
  if (some.length) return `A so-so week, mostly with ${joinAnd(some.slice(0, 2).map((a) => areaWord[a]))}.`;
  return 'A fairly steady week.';
}

/** e.g. "Hi Sam, this week might be a tiring one for Maya. Anything you've noticed?" */
function weeklyNudge(supporter: Supporter, her: string, rough: SupportArea[]): string {
  const week =
    rough.includes('sleep') || rough.includes('energy')
      ? `this week might be a tiring one for ${her}.`
      : rough.length
        ? `this week might be a harder one for ${her}.`
        : `just checking in about ${her}'s week.`;
  return `Hi ${supporter.name}, ${week}${supporter.can_report ? " Anything you've noticed?" : ''}`;
}

export function buildSupportView(supporter: Supporter | null, herName: string, checkIns: CheckIn[]): SupportView {
  if (!supporter || supporter.status === 'removed') return { state: 'unavailable' };
  if (supporter.paused) return { state: 'paused', herName };

  const { rough, some } = latestAreas(checkIns);
  const trends = supporter.level === 'dashboard' ? SHARED.map((c) => trendFor(checkIns, c)).filter((t): t is SupportTrend => !!t) : [];

  // Ideas follow what stood out, without saying more than her sharing level allows
  const areas: SupportArea[] =
    supporter.level === 'dashboard'
      ? [...new Set(SHARED.filter((c) => trends.some((t) => t.label === trendLabel[c])).map((c) => sharedTopics[c]))]
      : [...rough, ...some];
  const tips = areas.flatMap((a) => tipsByArea[a].slice(0, 1)).slice(0, 3);

  return {
    state: 'active',
    herName,
    supporterName: supporter.name,
    level: supporter.level,
    joined: supporter.status === 'connected',
    canReport: supporter.can_report,
    overview: supporter.level === 'overview' ? overviewLine(checkIns) : null,
    trends,
    tips: [...new Set([...tips, ...generalTips])].slice(0, 3), // topped up with general ideas
    learn: supporter.level === 'overview' ? learnCard : null,
    starters: supporter.level === 'overview' ? conversationStarters : [],
    nudge: weeklyNudge(supporter, herName, rough),
  };
}

/** What each level can and can't see, in plain words (landing, view and her preview). */
export const canSee = {
  dashboard: (her: string) => [`How things have been for ${her} lately, in plain words`, `Ideas for how to support ${her}`],
  overview: (her: string) => [`A short line on how ${her} has been`, `Ideas for how to support ${her}`, 'Ways to start a conversation'],
};
export const cantSee = (her: string) => [
  `${her}'s words or her conversations with Sol`,
  'Her check-ins, notes or anything she keeps private',
];
