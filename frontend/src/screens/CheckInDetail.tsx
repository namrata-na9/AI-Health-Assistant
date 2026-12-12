// One check-in: her words first (clean, no highlights), then "What I picked up".
// Tapping a topic highlights the matching phrase(s) in her words and scrolls to it;
// tapping again clears it. One at a time. Doctor-notes state is shared with Trends.
import { useEffect, useRef, useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { useReducedMotion } from 'framer-motion';
import { Label } from '../brand/Label';
import { Serif } from '../brand/Serif';
import { colors } from '../brand/tokens';
import { HerBubble, SolBubble } from '../components/ChatBubbles';
import { FadeIn } from '../components/FadeIn';
import { NotesToggle } from '../components/NotesToggle';
import type { CheckIn } from '../data/types';
import { channelIcon, channelLine, fullDate, notAnIssue, pickedUp, splitHighlights } from '../lib/checkins';
import type { TrendCode } from '../lib/trends';
import { deleteCheckIn } from '../lib/liveCheckIns';
import { useDoctorNotes } from '../lib/useDoctorNotes';
import { getHealthHistory } from '../services/health';

const NO_CHECK_INS: CheckIn[] = [];

/** Her words with the chosen phrases marked. */
function Marked({ text, phrases }: { text: string; phrases: string[] }) {
  return (
    <>
      {splitHighlights(text, phrases).map((p, i) =>
        p.hit ? (
          <mark key={i} className="sol-mark">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

export function CheckInDetail({ id, onBack, onDeleted }: { id: string; onBack: () => void; onDeleted: () => void }) {
  const [all, setAll] = useState<CheckIn[] | null>(null);
  const [active, setActive] = useState<TrendCode | null>(null);
  const wordsRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { byOf, toggle } = useDoctorNotes(all ?? NO_CHECK_INS);

  useEffect(() => {
    getHealthHistory().then((d) => setAll(d.check_ins));
  }, []);

  // Scroll the first highlighted phrase into view
  useEffect(() => {
    if (!active) return;
    const first = wordsRef.current?.querySelector('mark');
    first?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  }, [active, reduce]);

  if (!all) return null;
  const c = all.find((x) => x.id === id);
  if (!c) {
    return (
      <VStack as="main" gap={2} paddingX={2} paddingTop={2}>
        <IconButton name="backArrow" accessibilityLabel="Back" variant="secondary" onClick={onBack} />
        <Text font="body">I couldn't find that check-in.</Text>
      </VStack>
    );
  }

  const topics = pickedUp(c);
  const phrases = topics.find((t) => t.code === active)?.phrases ?? [];
  const quiet = notAnIssue(c);

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
      <HStack>
        <IconButton name="backArrow" accessibilityLabel="Back to check-ins" variant="secondary" onClick={onBack} />
      </HStack>

      <FadeIn>
        <VStack gap={0.5}>
          <Text as="h1" font="title1">{fullDate(c.date)}</Text>
          <HStack gap={0.5} alignItems="center">
            <Icon name={channelIcon[c.channel]} size="xs" color="fgMuted" />
            <Text font="label2" color="fgMuted">{channelLine(c)}</Text>
          </HStack>
        </VStack>
      </FadeIn>

      {/* Her words */}
      <FadeIn delay={0.05}>
        <div ref={wordsRef}>
          {c.channel !== 'text' ? (
            <VStack as="ol" aria-label="The conversation" gap={1.5} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {c.transcript.map((line, i) =>
                line.speaker === 'agent' ? (
                  <SolBubble key={i}>{line.text}</SolBubble>
                ) : (
                  <HerBubble key={i}>
                    <Marked text={line.text} phrases={phrases} />
                  </HerBubble>
                ),
              )}
            </VStack>
          ) : (
            <VStack background="bg" borderRadius={500} padding={3} gap={1}>
              <Label>Your message</Label>
              <Serif font="title3">
                <Marked text={c.her_words} phrases={phrases} />
              </Serif>
            </VStack>
          )}
        </div>
      </FadeIn>

      {/* What I picked up */}
      <FadeIn delay={0.1}>
        <VStack as="section" aria-labelledby="picked-title" gap={1.5}>
          <VStack gap={0.5} paddingX={1}>
            <Label dot>What I picked up</Label>
            <Text font="label2" color="fgMuted" id="picked-title">
              Tap one to see where it came from.
            </Text>
          </VStack>

          {topics.map((t) => {
            const on = active === t.code;
            const canHighlight = t.phrases.length > 0;
            const detail = [t.tapped ? `You rated it: ${t.level?.toLowerCase()}` : t.level, ...t.specifics]
              .filter(Boolean)
              .join(' · ');
            return (
              <VStack
                key={t.code}
                background="bg"
                borderRadius={500}
                padding={2}
                gap={1.5}
                style={{ boxShadow: on ? `inset 0 0 0 2px ${colors.accent}` : 'none', transition: 'box-shadow 200ms ease' }}
              >
                {canHighlight ? (
                  <Pressable
                    onClick={() => setActive(on ? null : t.code)}
                    background="bg"
                    borderRadius={300}
                    aria-pressed={on}
                    aria-label={`${t.label}. ${detail}. ${on ? 'Showing where you said it. Tap to clear.' : 'Show where you said it.'}`}
                  >
                    <HStack gap={1} alignItems="center" width="100%">
                      <VStack gap={0} flexGrow={1} alignItems="flex-start">
                        <Text font="headline">{t.label}</Text>
                        {detail && <Text font="label2" color="fgMuted">{detail}</Text>}
                      </VStack>
                      <Icon name={on ? 'close' : 'search'} size="s" color={on ? 'fgPrimary' : 'fgMuted'} />
                    </HStack>
                  </Pressable>
                ) : (
                  <VStack gap={0}>
                    <Text font="headline">{t.label}</Text>
                    {detail && <Text font="label2" color="fgMuted">{detail}</Text>}
                  </VStack>
                )}
                <NotesToggle code={t.code} by={byOf(t.code)} onToggle={() => toggle(t.code)} />
              </VStack>
            );
          })}

          {quiet.length > 0 && (
            <Text font="label2" color="fgMuted" paddingX={1}>
              Not an issue this week: {quiet.join(', ')}
            </Text>
          )}
        </VStack>
      </FadeIn>

      <DeleteCheckIn
        onDelete={() => {
          deleteCheckIn(id);
          onDeleted();
        }}
      />
    </VStack>
  );
}

/** "Delete check-in", with a confirm step. */
function DeleteCheckIn({ onDelete }: { onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  const askRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (asking) askRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
  }, [asking, reduce]);
  if (!asking)
    return (
      <Button variant="tertiary" block onClick={() => setAsking(true)} style={{ color: colors.accentText }}>
        Delete check-in
      </Button>
    );
  return (
    <div ref={askRef}>
    <VStack role="group" aria-labelledby="delete-ask" background="bg" borderRadius={600} padding={3} gap={1.5}>
      <VStack gap={0.5}>
        <Text as="h2" font="headline" id="delete-ask">Delete this check-in?</Text>
        <Text font="label2" color="fgMuted">It comes out of your check-ins, Trends and doctor notes. This can't be undone.</Text>
      </VStack>
      <HStack gap={1}>
        <Button variant="secondary" compact onClick={() => setAsking(false)}>Cancel</Button>
        <Button variant="negative" compact onClick={onDelete}>Delete</Button>
      </HStack>
    </VStack>
    </div>
  );
}
