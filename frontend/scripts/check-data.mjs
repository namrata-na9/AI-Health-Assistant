// Checks the mock data follows our rules. Run: npm run check:data
// - her_words is exactly her lines from the transcript
// - every evidence phrase and highlight is an exact quote from one of her lines
// - D1 (daily impact) has her words when inferred, and valid areas
// - bother ratings are 0–4 and have a source; present/bother agree
// - check-ins are in date order
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TOPICS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'];
const AREAS = ['work', 'family', 'social', 'exercise', 'home'];

/** Problems with one check-in (also used by check-adapter.ts for live check-ins). */
export function checkCheckIn(c) {
  const problems = [];
  const at = (msg) => problems.push(`${c.id}: ${msg}`);

  const userLines = c.transcript.filter((t) => t.speaker === 'user').map((t) => t.text);
  const herLines = userLines.join(' ');
  // Quotes must sit inside one of her lines so the app can highlight them
  const isQuote = (e) => userLines.some((l) => l.includes(e));
  if (!(c.duration_sec === null || (Number.isInteger(c.duration_sec) && c.duration_sec > 0))) at('duration_sec must be null or whole seconds');
  if (herLines !== c.her_words) at('her_words does not match her transcript lines');
  if (c.highlight && !c.her_words.includes(c.highlight)) at('highlight is not an exact quote');

  for (const code of TOPICS) {
    const t = c.topics[code];
    if (!t) { at(`${code} missing`); continue; }
    for (const e of t.evidence) if (!isQuote(e)) at(`${code} evidence not an exact quote: "${e}"`);
    if (t.bother !== null && ![0, 1, 2, 3, 4].includes(t.bother)) at(`${code} bother out of range`);
    if ((t.bother === null) !== (t.bother_source === null)) at(`${code} bother and bother_source must both be set or both null`);
    if (t.present === null && (t.bother !== null || t.evidence.length)) at(`${code} not discussed but has a rating or evidence`);
    if (t.present === false && t.bother !== 0) at(`${code} said not a problem, so bother should be 0`);
    if (t.present === true && t.evidence.length === 0) at(`${code} present but has no evidence`);
  }
  if (c.D1.value !== null && ![0, 1, 2, 3, 4].includes(c.D1.value)) at('D1 out of range');
  if ((c.D1.value === null) !== (c.D1.source === null)) at('D1 value and source must both be set or both null');
  if (!Array.isArray(c.D1.evidence) || !Array.isArray(c.D1.areas)) at('D1 needs evidence and areas lists');
  else {
    for (const e of c.D1.evidence) if (!isQuote(e)) at(`D1 evidence not an exact quote: "${e}"`);
    for (const a of c.D1.areas) if (!AREAS.includes(a)) at(`D1 area invalid: ${a}`);
    if (c.D1.source === 'inferred' && c.D1.evidence.length === 0) at('D1 inferred but has no evidence');
  }
  if (![null, 'yes', 'no', 'not_sure'].includes(c.F7.value)) at('F7 value invalid');
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = JSON.parse(readFileSync(new URL('../src/data/maya.json', import.meta.url), 'utf8'));
  const problems = [];
  let lastDate = '';
  for (const c of data.check_ins) {
    if (c.date <= lastDate) problems.push(`${c.id}: dates are not in order`);
    lastDate = c.date;
    problems.push(...checkCheckIn(c));
  }
  report(problems, `${data.check_ins.length} check-ins`);
}

function report(problems, what) {
  if (problems.length) {
    console.error(`Data check failed (${problems.length}):\n- ` + problems.join('\n- '));
    process.exit(1);
  }
  console.log(`Data check passed: ${what}.`);
}
