// Display helpers for the Check-ins list and detail. Everything comes from her data;
// nothing is invented.
import type { IconName } from '@coinbase/cds-common/types/IconName';
import type { CheckIn, Topic, TopicCode } from '../data/types';
import { botherWords, capitalize } from './labels';
import { trendLabel, type TrendCode } from './trends';

export const channelWords: Record<CheckIn['channel'], string> = { voice: 'Voice call', text: 'Text', app: 'In the app' };
export const channelIcon: Record<CheckIn['channel'], IconName> = { voice: 'phone', text: 'chatBubble', app: 'chatBubble' };

export const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

export const fullDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

/** "Voice call · 4 min" (length only for calls). */
export function channelLine(c: CheckIn) {
  const mins = c.duration_sec ? `${Math.max(1, Math.round(c.duration_sec / 60))} min` : null;
  return [channelWords[c.channel], mins].filter(Boolean).join(' · ');
}

const has = (t: Topic, re: RegExp) => t.specifics.some((s) => re.test(s));

/** Short tag name for a topic in one check-in, using what she actually described. */
export function shortTag(code: TopicCode, t: Topic): string {
  switch (code) {
    case 'F1':
      return has(t, /night sweat/i) ? 'Night sweats' : 'Hot flashes';
    case 'F2':
      return 'Sleep';
    case 'F3':
      return 'Mood';
    case 'F4':
      return has(t, /fog|forget|train of thought/i) ? 'Brain fog' : 'Low energy';
    case 'F5':
      return has(t, /headache/i) ? 'Headaches' : has(t, /ach/i) ? 'Aches' : 'Body changes';
    case 'F6':
      return has(t, /pee|bladder/i) ? 'Bladder' : has(t, /sex/i) ? 'Sex drive' : 'Sex or bladder';
  }
}

const CODES: TopicCode[] = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'];

/** Up to 3 tags for the list: topics she mentioned, most bothersome first. */
export function listTags(c: CheckIn, max = 3): string[] {
  return CODES.filter((code) => c.topics[code].present === true)
    .sort((a, b) => (c.topics[b].bother ?? -1) - (c.topics[a].bother ?? -1))
    .slice(0, max)
    .map((code) => shortTag(code, c.topics[code]));
}

export type PickedUp = {
  code: TrendCode;
  label: string;
  /** "A lot", or null if no rating. */
  level: string | null;
  specifics: string[];
  /** Exact phrases from her words to highlight. Empty if she tapped the rating. */
  phrases: string[];
  tapped: boolean;
};

/** "What I picked up": one entry per topic found in this check-in. */
export function pickedUp(c: CheckIn): PickedUp[] {
  const topics = CODES.filter((code) => c.topics[code].present === true).map((code): PickedUp => {
    const t = c.topics[code];
    return {
      code,
      label: trendLabel[code],
      level: t.bother !== null ? capitalize(botherWords[t.bother]) : null,
      specifics: t.specifics,
      phrases: t.bother_source === 'tapped' && t.evidence.length === 0 ? [] : t.evidence,
      tapped: t.bother_source === 'tapped',
    };
  });
  const d = c.D1;
  if (d.value !== null && d.value > 0) {
    topics.push({
      code: 'D1',
      label: trendLabel.D1,
      level: capitalize(botherWords[d.value]),
      specifics: [],
      phrases: d.evidence,
      tapped: d.source === 'tapped',
    });
  }
  return topics;
}

/** Topics she said weren't a problem this week, in lowercase for "Not an issue this week: mood". */
export function notAnIssue(c: CheckIn): string[] {
  const list = CODES.filter((code) => c.topics[code].present === false).map((code) =>
    shortTag(code, c.topics[code]).toLowerCase(),
  );
  if (c.D1.value === 0) list.push('getting through your days');
  return list;
}

/** Split text into plain and highlighted pieces for the given exact phrases. */
export function splitHighlights(text: string, phrases: string[]): { text: string; hit: boolean }[] {
  const marks = new Array<boolean>(text.length).fill(false);
  for (const p of phrases) {
    if (!p) continue;
    let i = text.indexOf(p);
    while (i !== -1) {
      for (let k = i; k < i + p.length; k++) marks[k] = true;
      i = text.indexOf(p, i + p.length);
    }
  }
  const out: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === marks[i]) last.text += text[i];
    else out.push({ text: text[i], hit: marks[i] });
  }
  return out;
}
