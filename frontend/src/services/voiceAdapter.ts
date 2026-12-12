// Converts a finished check-in from Snehal's voice backend into our CheckIn shape.
// Rules: her words stay exact; anything their output doesn't give us stays null; nothing is guessed.
// - Topics F1–F6 come from a fixed table (category + her label). Anything that doesn't fit is
//   left out and listed in `unmapped`, never forced into a topic.
// - bother: from a number she said out loud (0–10 converted to 0–4), else the 0–4 rating their
//   backend inferred from her words; both "inferred". Otherwise null until she taps
//   (applyTappedRatings, "tapped"): the tap fallback is only asked for topics left empty.
// - D1 areas: only where her own quoted words name the area (work, family, friends, exercise, home).
// - F7, period, context, highlight: not in their output, so null.
// Only `import type` here, so `node scripts/check-adapter.ts` can run this file directly.
import type { Bother, CheckIn, ImpactArea, Topic, TopicCode } from '../data/types';
import type { VoiceCheckin, VoiceObservation } from './voiceTypes';

const CODES: TopicCode[] = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'];

// Order matters: the first match wins. Patterns check her label and her quoted words.
const byWords: [TopicCode, RegExp][] = [
  ['F1', /hot flash|hot flush|flush|night sweat|sweat/i],
  ['F6', /vagina|dryness|\bsex\b|libido|intercourse|bladder|urin|\bpee\b|leak/i],
  ['F2', /sleep|insomnia|waking up|wake up|woke up|awake/i],
  ['F4', /fog|forget|memory|concentrat|focus|tired|fatigue|exhaust|energy|drained|worn out|wiped out/i],
  ['F3', /mood|irritab|short[- ]tempered|\btemper\b|annoy|anxi|sad|teary|cry|depress|angry|anger|rage|panic|snap/i],
  ['F5', /ache|pain|joint|knee|headache|migraine|weight|breast|skin|hair|bloat|palpitation|dizz/i],
];

const byCategory: Partial<Record<VoiceObservation['category'], TopicCode>> = {
  mood: 'F3',
  cognition: 'F4',
};

// Irritability filed under people or daily life ("snapping at my kids") is still a mood change
const IRRITABLE = /snap|irritab|short[- ]tempered|\btemper\b|annoy|lash(ing)? out/i;

/** Which of our topics an observation belongs to, or null if none fits. */
export function topicFor(o: VoiceObservation): TopicCode | null {
  if (['relationships', 'daily_activity', 'work'].includes(o.category) && IRRITABLE.test(o.label)) return 'F3';
  if (!['symptom', 'sleep', 'mood', 'cognition'].includes(o.category)) return null;
  const words = `${o.label} ${o.evidence ?? ''}`;
  // Sweats reported under sleep still belong to F1
  if (o.category === 'sleep') return /sweat|hot flash|flush/i.test(words) ? 'F1' : 'F2';
  if (byCategory[o.category]) return byCategory[o.category]!;
  return byWords.find(([, re]) => re.test(o.label))?.[0] ?? byWords.find(([, re]) => re.test(words))?.[0] ?? null;
}

const areaWords: [ImpactArea, RegExp][] = [
  ['work', /\bwork|\bjob\b|office|meeting|boss|cowork|colleague/i],
  ['family', /famil|\bkids?\b|children|husband|wife|partner|\bmom\b|mother|daughter|\bson\b/i],
  ['social', /friend|social|plans|party|dinner out|going out/i],
  ['exercise', /\bgym\b|exercise|workout|\brun(ning)?\b|\bwalk|yoga|class/i],
  ['home', /chores|cooking|housework|cleaning|errands|at home/i],
];

/** Areas her quote names, e.g. "felt foggy at work" → work. */
export const areasIn = (quote: string): ImpactArea[] => areaWords.filter(([, re]) => re.test(quote)).map(([a]) => a);

/** A 0–4 rating, only from what their backend actually gives us. */
function ratingFrom(o: VoiceObservation): Bother | null {
  const spoken = spokenRating(o);
  if (spoken !== null) return spoken;
  if (typeof o.bother === 'number' && Number.isInteger(o.bother) && o.bother >= 0 && o.bother <= 4) return o.bother as Bother;
  return null;
}

/** A number she said ("about a 7 out of 10"), converted to 0–4. */
function spokenRating(o: VoiceObservation): Bother | null {
  if (o.severity === null || !o.severity_scale) return null;
  const max = Number(o.severity_scale.replace('–', '-').split('-')[1]);
  if (!Number.isFinite(max) || max <= 0 || o.severity < 0 || o.severity > max) return null;
  return Math.round((o.severity / max) * 4) as Bother;
}

const localDate = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export type Adapted = {
  checkIn: CheckIn;
  /** Observations that fit none of our topics (shown nowhere yet; kept for review). */
  unmapped: VoiceObservation[];
  /** Topics she mentioned that still have no rating: ask her with the tap fallback. */
  needsRating: (TopicCode | 'D1')[];
};

export function toCheckIn(row: VoiceCheckin, opts: { durationSec?: number | null } = {}): Adapted {
  const herTurns = row.turns.filter((t) => t.text && t.kind === 'ordinary');
  const userLines = herTurns.map((t) => t.text);
  const isQuote = (q: string) => userLines.some((l) => l.includes(q));

  const transcript: CheckIn['transcript'] = [];
  for (const t of row.turns) {
    if (t.text) transcript.push({ speaker: 'user', text: t.text });
    if (t.reply) transcript.push({ speaker: 'agent', text: t.reply });
  }

  const topics = Object.fromEntries(
    CODES.map((c) => [c, { present: null, bother: null, bother_source: null, specifics: [], evidence: [] } as Topic]),
  ) as Record<TopicCode, Topic>;
  const unmapped: VoiceObservation[] = [];
  const d1Evidence: string[] = [];
  const d1Areas = new Set<ImpactArea>();

  for (const o of row.observations ?? []) {
    // Every data point must point at her exact words, or it's not used
    const quote = o.evidence && isQuote(o.evidence) ? o.evidence : null;
    if (!quote) {
      unmapped.push(o);
      continue;
    }
    const areas = o.presence === 'present' ? areasIn(quote) : [];
    if (areas.length) {
      areas.forEach((a) => d1Areas.add(a));
      if (!d1Evidence.includes(quote)) d1Evidence.push(quote);
    }
    const code = topicFor(o);
    if (!code || o.presence === 'unknown' || o.timing === 'historical') {
      if (!code && !areas.length) unmapped.push(o);
      continue;
    }
    const t = topics[code];
    if (o.presence === 'present') t.present = true;
    else if (t.present === null) t.present = false;
    const label = o.label.toLowerCase();
    if (o.presence === 'present' && !t.specifics.includes(label)) t.specifics.push(label);
    if (!t.evidence.includes(quote)) t.evidence.push(quote);
    const r = ratingFrom(o);
    if (r !== null && o.presence === 'present' && (t.bother === null || r > t.bother)) {
      t.bother = r;
      t.bother_source = 'inferred';
    }
  }
  // She said it wasn't a problem: that's a rating of 0, read from her words (our data rule)
  for (const c of CODES)
    if (topics[c].present === false) topics[c] = { ...topics[c], bother: 0, bother_source: 'inferred' };

  const mentioned = CODES.filter((c) => topics[c].present === true);
  const needsRating: (TopicCode | 'D1')[] = mentioned.filter((c) => topics[c].bother === null);
  if (d1Areas.size) needsRating.push('D1');

  const checkIn: CheckIn = {
    id: `live_${row.id.slice(0, 8)}`,
    date: localDate(row.created_at),
    channel: herTurns.some((t) => t.source === 'reviewed_transcript') ? 'voice' : 'app',
    duration_sec: opts.durationSec ?? null,
    her_words: userLines.join(' '),
    highlight: null,
    transcript,
    topics,
    F7: { value: null, source: null },
    D1: { value: null, source: null, evidence: d1Evidence, areas: [...d1Areas] },
    period: { started_since_last: null, start_date: null, flow: null },
    context: { stress: null, sleep_hours: null, alcohol_drinks: null, caffeine_cups: null, activity: null, weight_or_eating: null },
  };
  return { checkIn, unmapped, needsRating };
}

/** Her taps from the fallback scale. Only fills ratings that are still empty. */
export function applyTappedRatings(c: CheckIn, taps: Partial<Record<TopicCode | 'D1', Bother>>): CheckIn {
  const topics = { ...c.topics };
  for (const code of CODES) {
    const tap = taps[code];
    if (tap !== undefined && topics[code].present === true && topics[code].bother === null)
      topics[code] = { ...topics[code], bother: tap, bother_source: 'tapped' };
  }
  const d1 = taps.D1 !== undefined && c.D1.value === null ? { ...c.D1, value: taps.D1, source: 'tapped' as const } : c.D1;
  return { ...c, topics, D1: d1 };
}
