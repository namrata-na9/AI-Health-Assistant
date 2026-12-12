// Checks the voice adapter on the real backend output we saved, plus a few made-up edge cases.
// Run: npm run check:adapter  (Node runs this TypeScript file directly; no extra packages)
import sample from '../src/data/fixtures/voice-finish-sample.json' with { type: 'json' };
import recorded from '../src/data/recorded-session.json' with { type: 'json' };
import { applyTappedRatings, toCheckIn } from '../src/services/voiceAdapter.ts';
import type { VoiceCheckin, VoiceObservation } from '../src/services/voiceTypes.ts';
import { checkCheckIn } from './check-data.mjs';

const fails: string[] = [];
const expect = (ok: boolean, what: string) => ok || fails.push(what);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// 1. The real sample from Snehal's backend
const real = toCheckIn(sample as VoiceCheckin, { durationSec: 95 });
const c = real.checkIn;
expect(same(['F1', 'F2', 'F3', 'F4', 'F5'].filter((k) => c.topics[k as 'F1'].present), ['F1', 'F2', 'F3', 'F4', 'F5']), 'sample: F1–F5 present');
expect(c.topics.F6.present === null, 'sample: F6 not discussed');
expect(same(c.topics.F1.evidence, ['woke up drenched in night sweats three times this week']), 'sample: F1 quote exact');
expect(same([...c.D1.areas].sort(), ['family', 'work']), `sample: D1 areas work + family (got ${c.D1.areas})`);
expect(c.D1.value === null && c.D1.source === null, 'sample: D1 rating stays null');
expect(Object.values(c.topics).every((t) => t.bother === null), 'sample: no ratings invented');
expect(same(real.needsRating, ['F1', 'F2', 'F3', 'F4', 'F5', 'D1']), `sample: needsRating (got ${real.needsRating})`);
expect(c.channel === 'voice' && c.duration_sec === 95, 'sample: channel and duration');
expect(c.transcript[0].speaker === 'agent' && c.transcript.length === 5, `sample: transcript order (got ${c.transcript.length} lines)`);
expect(real.unmapped.length === 0, 'sample: nothing unmapped');
expect(checkCheckIn(c).length === 0, `sample: data rules ${checkCheckIn(c).join('; ')}`);

// 1b. The recorded session used by replay mode (the on-stage backup)
const rec = toCheckIn(recorded as unknown as VoiceCheckin, { durationSec: 120 });
expect(rec.unmapped.length === 0, 'recorded: nothing unmapped');
expect(same(['F1', 'F3', 'F4'].filter((k) => rec.checkIn.topics[k as 'F1'].present), ['F1', 'F3', 'F4']), 'recorded: F1, F3, F4 present');
expect(checkCheckIn(rec.checkIn).length === 0, `recorded: data rules ${checkCheckIn(rec.checkIn).join('; ')}`);

const tapped = applyTappedRatings(c, { F1: 3, F2: 3, D1: 2 });
expect(tapped.topics.F1.bother === 3 && tapped.topics.F1.bother_source === 'tapped', 'taps: F1 tapped');
expect(tapped.topics.F3.bother === null, 'taps: untapped stays null');
expect(tapped.D1.value === 2 && tapped.D1.source === 'tapped', 'taps: D1 tapped');
expect(checkCheckIn(tapped).length === 0, `taps: data rules ${checkCheckIn(tapped).join('; ')}`);

// 2. Made-up edge cases
const obs = (o: Partial<VoiceObservation>): VoiceObservation => ({
  category: 'symptom', label: '', presence: 'present', timing: 'current', frequency: null, severity: null,
  severity_scale: null, duration: null, onset: null, details: null, evidence: null, turn_id: 't1', ...o,
});
const words = 'No hot flashes this week. My headaches were a 7 out of 0-10. I started a new vitamin. Mood was a two.';
const edge = toCheckIn({
  id: 'edge0000-0000-0000-0000-000000000000', created_at: '2026-12-07T10:00:00Z', state: 'review', version: 2,
  turns: [{ id: 't1', text: words, source: 'typed', reply: 'Thanks. Anything else?', kind: 'ordinary' }],
  observations: [
    obs({ label: 'hot flashes', presence: 'absent', evidence: 'No hot flashes this week' }),
    obs({ label: 'headaches', evidence: 'My headaches were a 7 out of 0-10', severity: 7, severity_scale: '0-10' }),
    obs({ category: 'treatment', label: 'vitamin', evidence: 'I started a new vitamin' }),
    obs({ category: 'mood', label: 'mood', evidence: 'Mood was a two', bother: 2 }),
    obs({ label: 'night sweats', evidence: 'drenched every night' }), // not her words: must be dropped
  ],
});
const e = edge.checkIn;
expect(e.topics.F1.present === false && e.topics.F1.bother === 0, 'edge: "no hot flashes" → present false, rating 0');
expect(e.topics.F5.bother === 3 && e.topics.F5.bother_source === 'inferred', `edge: 7/10 said aloud → 3 inferred (got ${e.topics.F5.bother})`);
expect(e.topics.F3.bother === 2 && e.topics.F3.bother_source === 'inferred', 'edge: backend 0–4 rating used as inferred');
expect(edge.unmapped.length === 2, `edge: vitamin + unquoted kept out (got ${edge.unmapped.length})`);
expect(!e.topics.F1.evidence.includes('drenched every night'), 'edge: unquoted evidence dropped');
expect(e.channel === 'app', 'edge: typed only → app');
expect(checkCheckIn(e).length === 0, `edge: data rules ${checkCheckIn(e).join('; ')}`);

// 3. Irritability under "relationships", inferred rating vs. a spoken number, tap only where empty
const words2 = "Rough week, I'm exhausted. I keep snapping at my kids. Knee pain was a 4 out of 0-10. Some headaches.";
const edge2 = toCheckIn({
  id: 'edge1111-0000-0000-0000-000000000000', created_at: '2026-12-07T10:00:00Z', state: 'review', version: 2,
  turns: [{ id: 't1', text: words2, source: 'typed', reply: 'Thanks.', kind: 'ordinary' }],
  observations: [
    obs({ label: 'exhausted', evidence: "Rough week, I'm exhausted", bother: 3 }),
    obs({ category: 'relationships', label: 'snapping at my kids', evidence: 'snapping at my kids', bother: 2 }),
    obs({ label: 'Knee pain', evidence: 'Knee pain was a 4 out of 0-10', severity: 4, severity_scale: '0-10', bother: 3 }),
  ],
});
const e2 = edge2.checkIn;
expect(e2.topics.F3.present === true && e2.topics.F3.bother === 2, 'edge2: "snapping at my kids" (relationships) → F3, inferred 2');
expect(e2.topics.F4.bother === 3 && e2.topics.F4.bother_source === 'inferred', 'edge2: "rough week, I\'m exhausted" → F4, inferred 3');
expect(e2.topics.F5.bother === 2, `edge2: spoken 4/10 wins over inferred 3 → 2 (got ${e2.topics.F5.bother})`);
expect(!edge2.needsRating.some((c) => c === 'F3' || c === 'F4' || c === 'F5'), 'edge2: no tap asked for rated topics');
expect(checkCheckIn(e2).length === 0, `edge2: data rules ${checkCheckIn(e2).join('; ')}`);

if (fails.length) {
  console.error(`Adapter check failed (${fails.length}):\n- ${fails.join('\n- ')}`);
  process.exit(1);
}
console.log('Adapter check passed: real sample + edge cases.');
