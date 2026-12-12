// Numbers for the Trends screen, all calculated in code from her check-ins.
import type { Bother, CheckIn, TopicCode } from '../data/types';
import { botherWords, capitalize, numberWord, topicLabel } from './labels';
import { topicSubject, topAreas, verb, type Subject } from './subject';

export type TrendCode = TopicCode | 'D1';

export const trendLabel: Record<TrendCode, string> = {
  ...topicLabel,
  D1: "How it's affecting your days",
};

export const sortByDate = (cs: CheckIn[]) => [...cs].sort((a, b) => a.date.localeCompare(b.date));

/** Weekly values on the hidden 0–4 scale. null = not discussed that week (shown as a gap). */
export function series(checkIns: CheckIn[], code: TrendCode): (number | null)[] {
  return sortByDate(checkIns).map((c) => (code === 'D1' ? c.D1.value : c.topics[code].bother));
}

const toWords = (avg: number) => botherWords[Math.round(avg) as Bother];

/** Topics that bothered her most over the last 4 weeks (ignores weeks it wasn't discussed). */
export function topThree(checkIns: CheckIn[]) {
  const sorted = sortByDate(checkIns);
  const last = sorted[sorted.length - 1];
  if (!last) return [];
  const cutoff = new Date(last.date);
  cutoff.setDate(cutoff.getDate() - 27);
  const recent = sorted.filter((c) => new Date(c.date) >= cutoff);

  const codes: TopicCode[] = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'];
  return codes
    .map((code) => {
      const rated = recent.map((c) => c.topics[code]).filter((t) => t.bother !== null);
      const mentions = recent.filter((c) => c.topics[code].present === true).length;
      const avg = rated.length ? rated.reduce((s, t) => s + (t.bother ?? 0), 0) / rated.length : 0;
      return { code, avg, mentions, words: toWords(avg) };
    })
    .filter((t) => t.mentions > 0 && t.avg > 0)
    .sort((a, b) => b.avg - a.avg || b.mentions - a.mentions)
    .slice(0, 3);
}

/** Latest rating for a topic, in words (or null if never rated). */
export function latestWords(checkIns: CheckIn[], code: TrendCode): string | null {
  const v = series(checkIns, code).filter((x) => x !== null).pop();
  return v === undefined || v === null ? null : botherWords[v as Bother];
}

const rating = (c: CheckIn, code: TrendCode) => (code === 'D1' ? c.D1.value : c.topics[code].bother);
const avgOf = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const monthName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long' });

/** The month most of these check-ins fall in, e.g. "October". */
function mainMonth(cs: CheckIn[]): string {
  const counts = new Map<string, number>();
  for (const c of cs) counts.set(monthName(c.date), (counts.get(monthName(c.date)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * One plain-language line about a topic, calculated in code [needs clinician check].
 * Always names the topic ("Night sweats…", "These changes…"), never a vague "it".
 * Describes the pattern only, never a cause. Checked in order: a run of "a lot" or worse,
 * a clear change from earlier months, then how often it came up lately.
 */
export function summaryLine(checkIns: CheckIn[], code: TrendCode): string {
  const sorted = sortByDate(checkIns);
  const last = sorted[sorted.length - 1];
  if (!last) return '';
  const cutoff = new Date(`${last.date}T12:00:00`);
  cutoff.setDate(cutoff.getDate() - 27);
  const recentCIs = sorted.filter((c) => new Date(`${c.date}T12:00:00`) >= cutoff);
  const beforeCIs = sorted.filter((c) => new Date(`${c.date}T12:00:00`) < cutoff);

  const isD1 = code === 'D1';
  const subj: Subject = isD1 ? { text: 'These changes', plural: true } : topicSubject(code, recentCIs);
  const v = verb(subj);
  const areas = isD1 ? topAreas(recentCIs) : null;
  const where = areas ? `, mostly ${areas}` : '';

  // 1) A run of "a lot"+ in her most recent check-ins (a check-in where it didn't come up breaks the run)
  const run: CheckIn[] = [];
  for (const c of [...sorted].reverse()) {
    const r = rating(c, code);
    if (r === null || r < 3) break;
    run.push(c);
  }
  if (run.length >= 2) {
    const weekly = run.every((c, i) => i === 0 || daysBetween(c.date, run[i - 1].date) <= 8);
    const span = `${numberWord(run.length)} ${weekly ? 'weeks' : 'check-ins'} in a row`;
    return isD1
      ? `These changes have gotten in the way a lot ${span}${where}.`
      : `${subj.text} ${v.has} been rough ${span}.`;
  }

  // 2) Clear change: last 4 weeks vs. earlier
  const values = (cs: CheckIn[]) => cs.map((c) => rating(c, code)).filter((r): r is Bother => r !== null);
  const a = avgOf(values(recentCIs));
  const b = avgOf(values(beforeCIs));
  if (a !== null && b !== null && values(recentCIs).length >= 2 && values(beforeCIs).length >= 2) {
    const month = mainMonth(beforeCIs);
    if (a - b >= 0.75)
      return isD1
        ? `These changes are getting in the way more than in ${month}${where}.`
        : `${subj.text} ${v.is} happening more than in ${month}.`;
    if (b - a >= 0.75)
      return isD1
        ? `These changes are getting in the way less than in ${month}${where}.`
        : `${subj.text} ${v.has} eased off since ${month}.`;
  }

  // 3) How often it came up lately
  const lastFew = sorted.slice(-4);
  const count = lastFew.filter((c) => (isD1 ? (c.D1.value ?? 0) > 0 : c.topics[code].present === true)).length;
  if (count === 0) return isD1 ? "Nothing's gotten in the way lately." : `${subj.text} ${v.hasnt} come up lately.`;
  const often = `in ${numberWord(count)} of your last ${numberWord(lastFew.length)} check-ins`;
  return isD1 ? `These changes got in the way ${often}${where}.` : `${subj.text} came up ${often}.`;
}

export type Moment = {
  date: string;
  channel: CheckIn['channel'];
  /** Her exact words about this topic. */
  phrases: string[];
  /** Set only when she tapped the rating herself, e.g. "a lot". */
  tapped: string | null;
  /** She said it wasn't a problem that week. */
  notAnIssue: boolean;
};

/**
 * Every check-in where a topic came up: the same weeks the chart has points for.
 * Only real content: her phrases, or the rating she tapped. Never filler text.
 */
export function moments(checkIns: CheckIn[], code: TrendCode): Moment[] {
  return sortByDate(checkIns)
    .reverse()
    .flatMap((c): Moment[] => {
      const base = { date: c.date, channel: c.channel };
      if (code === 'D1') {
        if (c.D1.value === null) return [];
        const tapped = c.D1.source === 'tapped' ? botherWords[c.D1.value] : null;
        return [{ ...base, phrases: c.D1.evidence, tapped, notAnIssue: false }];
      }
      const t = c.topics[code];
      if (t.present === null && t.bother === null) return [];
      const tapped = t.bother_source === 'tapped' && t.bother !== null ? botherWords[t.bother] : null;
      return [{ ...base, phrases: t.evidence, tapped, notAnIssue: t.present === false }];
    });
}

type Flow = NonNullable<CheckIn['period']['flow']>;
const flowOrder: Flow[] = ['spotting', 'light', 'normal', 'heavy'];

/** One entry per check-in: did a period start since the last one? null = didn't come up. */
export function periodWeeks(checkIns: CheckIn[]) {
  return sortByDate(checkIns).map((c) => ({
    date: c.date,
    started: c.period.started_since_last,
    startDate: c.period.start_date,
    flow: c.period.flow,
  }));
}

const daysBetween = (a: string, b: string) =>
  Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000);

/** Period starts (newest first), days between the last two, and her usual gap if we can tell. */
export function periodSummary(checkIns: CheckIn[]) {
  const starts = periodWeeks(checkIns)
    .filter((p) => p.started && p.startDate)
    .map((p) => ({ date: p.startDate as string, flow: p.flow }));
  const gaps = starts.slice(1).map((s, i) => daysBetween(starts[i].date, s.date));
  const lastGap = gaps.length ? gaps[gaps.length - 1] : null;
  // "Usual" needs at least two earlier gaps; otherwise we don't know and say nothing.
  const earlier = gaps.slice(0, -1).sort((a, b) => a - b);
  const usualGap = earlier.length >= 2 ? earlier[Math.floor(earlier.length / 2)] : null;

  const list = starts
    .map((s, i) => {
      const prev = starts[i - 1]?.flow;
      let flowNote: string | null = s.flow ? `${capitalize(s.flow)} flow` : null;
      if (s.flow && prev && s.flow !== prev) {
        flowNote = flowOrder.indexOf(s.flow) > flowOrder.indexOf(prev) ? 'Heavier than last time' : 'Lighter than last time';
      }
      return { date: s.date, flowNote };
    })
    .reverse();

  return { lastGap, usualGap, list };
}

export const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
