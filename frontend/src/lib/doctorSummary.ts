// Builds the doctor summary from real data only: her profile, her check-ins (mock + saved live
// ones) and the topics in her doctor notes. Anything missing is "Not discussed", never invented.
// No diagnosis, no advice, no causes. Quotes are her exact words (topic evidence), never reworded.
// Wording and structure: config/doctorSummary.ts [needs clinician check].
import { periodNote, recentWindow, summaryGroups, summaryTopic } from '../config/doctorSummary';
import type { Bother, CheckIn, Profile, Source } from '../data/types';
import type { NoteTopic } from './doctorNotes';
import { ageWords } from './age';
import { careLine } from '../config/careTeam';
import { botherWords } from './labels';

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
import { periodSummary, shortDate, sortByDate, type TrendCode } from './trends';

export const NOT_DISCUSSED = 'Not discussed';

export type SummaryTopic = {
  code: TrendCode;
  plain: string;
  clinical: string;
  /** e.g. "a lot (3 on a 0–4 scale) on Dec 4, from her words" */
  severity: string;
  /** Latest level in words, e.g. "a lot"; null if never rated */
  level: string | null;
  /** Latest rating 0–4, for ranking the highlights */
  latest: number | null;
  /** e.g. "In 4 of last 5 check-ins" */
  frequency: string;
  trend: 'Worse' | 'Better' | 'Steady' | 'Too few ratings to tell';
  specifics: string[];
  firstReported: string | null;
};

export type DoctorSummary = {
  header: {
    name: string;
    age: string;
    prepared: string;
    range: string;
    checkInCount: number;
    periodStatus: string;
    birthControl: string;
    surgery: string;
    history: string;
    ethnicity: string;
  };
  period: { lines: string[]; note: string | null; lastGap: number | null };
  quotes: { text: string; date: string }[];
  groups: { title: string; topics: SummaryTopic[] }[];
  factors: { label: string; value: string }[];
  /** Average reported sleep (hrs), for the one-line summary on her phone */
  sleepAvg: number | null;
  medications: { name: string; detail: string; started: string }[];
  firstReported: { name: string; date: string }[];
  /** "Other care and support": only when she includes it, only entries she didn't hide. Empty = no section. */
  care: { type: string; line: string }[];
  goals: string[];
};

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
/** "Oct 2 – Dec 4, 2026", or with both years when they differ. */
const dateRange = (a: string, b: string) =>
  a.slice(0, 4) === b.slice(0, 4) ? `${shortDate(a)} – ${longDate(b)}` : `${longDate(a)} – ${longDate(b)}`;
const sourceWords: Record<Source, string> = { inferred: 'from her words', tapped: 'self-rated' };

const present = (c: CheckIn, code: TrendCode) =>
  code === 'D1' ? c.D1.value !== null && c.D1.value > 0 : c.topics[code].present === true;
const rating = (c: CheckIn, code: TrendCode): { value: Bother | null; source: Source | null } =>
  code === 'D1' ? { value: c.D1.value, source: c.D1.source } : { value: c.topics[code].bother, source: c.topics[code].bother_source };
const evidence = (c: CheckIn, code: TrendCode) => (code === 'D1' ? c.D1.evidence : c.topics[code].evidence);

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// "Mentioned": 2–3 clear details. Skip bare counts with no subject ("twice this week") and vague ones,
// and near-duplicates: same time/number token ("awake at 3am" / "waking around 3am") or mostly the
// same words ("about 5 hours" / "about 4 hours some nights"; "too tired" / "tired").
const VAGUE = /^(same as|rough|twice|once|three times|a few times)\b/i;
const words = (x: string) => new Set(x.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 || /\d/.test(w)));
function similar(a: string, b: string) {
  const A = words(a);
  const B = words(b);
  if ([...A].some((w) => /\d/.test(w) && /[a-z]/.test(w) && B.has(w))) return true;
  const shared = [...A].filter((w) => B.has(w) && !/^\d+$/.test(w)).length;
  return shared / Math.min(A.size, B.size) >= 0.5 && shared > 0;
}
function clearSpecifics(list: string[], max = 3) {
  const out: string[] = [];
  for (const x of list) {
    if (VAGUE.test(x) || out.some((y) => similar(x, y))) continue;
    out.push(x);
    if (out.length === max) break;
  }
  return out;
}

function trendOf(values: number[]): SummaryTopic['trend'] {
  if (values.length < 4) return 'Too few ratings to tell';
  const half = Math.min(3, Math.floor(values.length / 2));
  const diff = mean(values.slice(-half)) - mean(values.slice(-2 * half, -half));
  if (diff >= 0.75) return 'Worse';
  if (diff <= -0.75) return 'Better';
  return 'Steady';
}

function topicSummary(sorted: CheckIn[], code: TrendCode): SummaryTopic {
  const recent = sorted.slice(-recentWindow);
  const rated = sorted.filter((c) => rating(c, code).value !== null);
  const latest = rated[rated.length - 1];
  const r = latest ? rating(latest, code) : null;
  const mentions = recent.filter((c) => present(c, code)).length;
  const specifics =
    code === 'D1'
      ? [...new Set([...recent].reverse().flatMap((c) => c.D1.areas))].map((a) => (a === 'social' ? 'social plans' : a))
      : [...new Set([...recent].reverse().flatMap((c) => (present(c, code) ? c.topics[code].specifics : [])))];
  const first = sorted.find((c) => present(c, code));
  return {
    code,
    ...summaryTopic[code],
    severity:
      latest && r && r.value !== null
        ? `${botherWords[r.value]} (${r.value} on a 0–4 scale) on ${shortDate(latest.date)}${r.source ? `, ${sourceWords[r.source]}` : ''}`
        : NOT_DISCUSSED,
    level: r && r.value !== null ? botherWords[r.value] : null,
    latest: r?.value ?? null,
    frequency: recent.length ? `In ${mentions} of last ${recent.length} check-ins` : NOT_DISCUSSED,
    trend: trendOf(rated.map((c) => rating(c, code).value as number)),
    specifics: clearSpecifics(specifics),
    firstReported: first ? first.date : null,
  };
}

/** 2–3 of her exact phrases for the selected topics, newest first, with dates. */
function quotesFor(sorted: CheckIn[], codes: TrendCode[]) {
  const out: { text: string; date: string }[] = [];
  for (const code of codes) {
    const c = [...sorted].reverse().find((x) => evidence(x, code).length);
    if (!c) continue;
    const text = [...evidence(c, code)].sort((a, b) => b.length - a.length)[0];
    if (!out.some((q) => q.text === text)) out.push({ text, date: c.date });
    if (out.length === 3) break;
  }
  return out;
}

const statusWords: Record<Profile['period_status'], string> = {
  regular: 'Regular',
  irregular: 'Irregular',
  stopped: 'Stopped',
  not_sure: 'Not sure',
};

function surgeryLine(s: Profile['surgery']): string {
  if (s.hysterectomy === null && s.ovaries_removed === null && !s.other) return NOT_DISCUSSED;
  const parts: string[] = [];
  if (s.hysterectomy) parts.push('Hysterectomy');
  if (s.ovaries_removed) parts.push('Ovaries removed');
  if (s.other) parts.push(s.other);
  return parts.length ? parts.join('; ') : 'None reported';
}

function periodSection(sorted: CheckIn[], profile: Profile) {
  const { lastGap, usualGap, list } = periodSummary(sorted);
  const starts = [...list].reverse();
  const lines: string[] = [];
  if (starts.length)
    lines.push(`Period started ${starts.map((s) => `${shortDate(s.date)}${s.flowNote ? ` (${s.flowNote.toLowerCase()})` : ''}`).join(', ')}.`);
  if (lastGap !== null) lines.push(`${lastGap} days between the last two starts${usualGap ? `; usually about ${usualGap}` : ''}.`);
  const link = [...sorted].reverse().find((c) => c.F7.value !== null);
  if (link) {
    const when = shortDate(link.date);
    lines.push(
      { yes: `She reported symptoms may follow her cycle (${when}).`, no: `She reported symptoms don't seem to follow her cycle (${when}).`, not_sure: `She wasn't sure whether symptoms follow her cycle (${when}).` }[
        link.F7.value as 'yes' | 'no' | 'not_sure'
      ],
    );
  }
  const changed =
    profile.period_status === 'irregular' ||
    list.some((s) => /heavier|lighter/i.test(s.flowNote ?? '')) ||
    (lastGap !== null && usualGap !== null && Math.abs(lastGap - usualGap) > 7);
  if (!lines.length) lines.push(NOT_DISCUSSED);
  return { lines, note: changed ? periodNote : null, lastGap };
}

function factorsFrom(sorted: CheckIn[]) {
  const latest = <T,>(pick: (c: CheckIn) => T | null) => {
    const c = [...sorted].reverse().find((x) => pick(x) !== null);
    return c ? { value: pick(c) as T, date: c.date } : null;
  };
  const sleep = sorted.map((c) => c.context.sleep_hours).filter((h): h is number => h !== null).slice(-4);
  const caffeine = latest((c) => c.context.caffeine_cups);
  const alcohol = latest((c) => c.context.alcohol_drinks);
  const stress = latest((c) => c.context.stress);
  const activity = latest((c) => c.context.activity);
  const eating = latest((c) => c.context.weight_or_eating);
  return [
    {
      label: 'Sleep',
      value: sleep.length
        ? `~${Math.round(mean(sleep) * 2) / 2} hrs/night (avg., last ${sleep.length})`
        : NOT_DISCUSSED,
    },
    { label: 'Stress', value: stress ? `Reports ${botherWords[stress.value]} (${shortDate(stress.date)})` : NOT_DISCUSSED },
    { label: 'Caffeine', value: caffeine ? `Reports ${caffeine.value} cups/day (${shortDate(caffeine.date)})` : NOT_DISCUSSED },
    { label: 'Alcohol', value: alcohol ? `Reports ${alcohol.value} drinks (${shortDate(alcohol.date)})` : NOT_DISCUSSED },
    { label: 'Activity', value: activity ? `${activity.value} (${shortDate(activity.date)})` : NOT_DISCUSSED },
    { label: 'Weight or eating', value: eating ? `${eating.value} (${shortDate(eating.date)})` : NOT_DISCUSSED },
  ];
}

export function buildDoctorSummary(profile: Profile, checkIns: CheckIn[], notes: NoteTopic[], today = new Date()): DoctorSummary {
  const sorted = sortByDate(checkIns);
  const codes = notes.map((n) => n.code);
  const topics = codes.map((code) => topicSummary(sorted, code));
  const bc = profile.birth_control;

  return {
    header: {
      name: profile.name,
      age: `${ageWords(profile, today)} (born ${profile.birth_month ? `${monthNames[profile.birth_month - 1]} ` : ''}${profile.birth_year})`,
      prepared: today.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      range: sorted.length ? dateRange(sorted[0].date, sorted[sorted.length - 1].date) : NOT_DISCUSSED,
      checkInCount: sorted.length,
      periodStatus: `${statusWords[profile.period_status]} (self-reported)`,
      birthControl: bc.hormonal === null ? NOT_DISCUSSED : bc.hormonal ? `Yes${bc.method ? ` (${bc.method})` : ''}` : 'No',
      surgery: surgeryLine(profile.surgery),
      history: profile.health_history.length ? profile.health_history.join('; ') : NOT_DISCUSSED,
      ethnicity: profile.ethnicity === 'prefer_not' ? 'Prefers not to say' : profile.ethnicity || 'Not shared',
    },
    period: periodSection(sorted, profile),
    quotes: quotesFor(sorted, codes),
    groups: summaryGroups
      .map((g) => ({ title: g.title, topics: topics.filter((t) => g.codes.includes(t.code)) }))
      .filter((g) => g.topics.length),
    factors: factorsFrom(sorted),
    sleepAvg: (() => {
      const h = sorted.map((c) => c.context.sleep_hours).filter((x): x is number => x !== null).slice(-4);
      return h.length ? Math.round(mean(h) * 2) / 2 : null;
    })(),
    medications: profile.medications.map((m) => ({
      name: m.name,
      detail: [m.kind === 'supplement' ? 'Supplement' : 'Medication', m.dose].filter(Boolean).join(', '),
      started: m.started ? `started ${longDate(m.started)}` : 'start date not given',
    })),
    firstReported: topics
      .filter((t) => t.firstReported && t.code !== 'D1')
      .map((t) => ({ name: t.plain, date: shortDate(t.firstReported as string) })),
    care:
      profile.care_in_notes === false
        ? []
        : (profile.care_team ?? []).filter((e) => !e.hidden).map((e) => ({ type: e.type, line: careLine(e) })),
    goals: profile.goals,
  };
}
