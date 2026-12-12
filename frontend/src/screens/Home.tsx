// Home: calm and minimal. Greeting, today's check-in, and ONE insight. Nothing else.
import { useEffect, useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { InvertedThemeProvider } from '@coinbase/cds-web/system/ThemeProvider';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Label } from '../brand/Label';
import { RisingSun } from '../brand/RisingSun';
import { Serif } from '../brand/Serif';
import { gradients } from '../brand/tokens';
import { Waveform } from '../brand/Waveform';
import { FadeIn } from '../components/FadeIn';
import type { HealthHistory } from '../data/types';
import { pickInsight, type Insight } from '../lib/insight';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { Avatar } from '../components/Avatar';
import { reminderLine, useReach } from '../lib/reach';
import { getHealthHistory } from '../services/health';
import { findSupporter, pendingReports, useCircle } from '../services/partner';

function greeting(now: Date) {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function Home({ onStart, onPrepNotes, onNoticed }: { onStart: () => void; onPrepNotes: () => void; onNoticed: () => void }) {
  const [data, setData] = useState<HealthHistory | null>(null);
  const circle = useCircle();
  const reach = useReach();
  const pending = pendingReports(circle);
  const from = pending[0] ? (findSupporter(circle, pending[0].supporter_id)?.name ?? 'Someone') : null;
  const [snoozed, setSnoozed] = useState(false);

  useEffect(() => {
    getHealthHistory().then(setData);
  }, []);

  const now = new Date();
  const insight: Insight | null = data ? pickInsight(data.check_ins) : null;

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={6} paddingBottom={4}>
      <FadeIn>
        <VStack gap={0.5}>
          <Text font="label2" color="fgMuted">
            {now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </Text>
          <Text as="h1" font="display3">
            {greeting(now)}
            {data ? `, ${data.profile.name}` : ''}.
          </Text>
        </VStack>
      </FadeIn>

      <FadeIn delay={0.08}>
        <InvertedThemeProvider>
          <VStack
            as="section"
            aria-label="Today's check-in"
            borderRadius={600}
            padding={3}
            gap={3}
            style={{ background: gradients.cardDark, overflow: 'hidden' }}
          >
            <RisingSun height={96} />
            {snoozed ? (
              <VStack gap={1}>
                <Label>Today's check-in</Label>
                <Serif as="h2" font="title1">{reminderLine(reach)}</Serif>
                <Text font="body" color="fgMuted">No pressure. It'll be here whenever you're ready.</Text>
              </VStack>
            ) : (
              <VStack gap={1}>
                <Label>Today's check-in</Label>
                <Serif as="h2" font="title1">How's this week been?</Serif>
                <Text font="body" color="fgMuted">
                  Talk or type, whatever's easier. I'll keep track so you don't have to.
                </Text>
              </VStack>
            )}
            <VStack gap={1}>
              {snoozed ? (
                <Button
                  variant="secondary"
                  transparent
                  block
                  onClick={() => setSnoozed(false)}
                  style={{ border: '1.5px solid rgba(255,255,255,0.85)', color: '#fff' }}
                >
                  Let's do it now
                </Button>
              ) : (
                <>
                  <Button variant="primary" block onClick={onStart}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                      <Waveform />
                      Start
                    </span>
                  </Button>
                  <Button variant="tertiary" block transparent onClick={() => setSnoozed(true)}>
                    Remind me tomorrow
                  </Button>
                </>
              )}
            </VStack>
          </VStack>
        </InvertedThemeProvider>
      </FadeIn>

      {/* Quiet note while something from her circle waits; gone once she's handled it */}
      {from && (
        <FadeIn delay={0.12}>
          <Pressable onClick={onNoticed} background="bg" borderRadius={600} style={{ width: '100%' }} aria-label={`${from} noticed something. Review.`}>
            <HStack gap={1.5} alignItems="center" paddingX={2} paddingY={1.5} width="100%">
              <Avatar name={from} size={32} />
              <Text font="label1" style={{ flex: 1, textAlign: 'left' }}>
                {pending.length > 1 ? `${from} and others noticed something` : `${from} noticed something`}
              </Text>
              <Text font="label1" color="fgMuted">Review</Text>
              <Icon name="caretRight" size="xs" color="fgMuted" />
            </HStack>
          </Pressable>
        </FadeIn>
      )}

      {insight && (
        <FadeIn delay={0.16}>
          <VStack as="section" aria-label="Something I noticed" background="bg" borderRadius={600} padding={3} gap={2}>
            <Label dot>Something I noticed</Label>
            <VStack gap={1}>
              <Text font="title3" as="p">{insight.text}</Text>
              {insight.kind === 'suggest' && (
                <Text font="body" color="fgMuted">{insight.nextStep}</Text>
              )}
            </VStack>
            {insight.kind === 'suggest' && (
              <Button variant="secondary" block endIcon="arrowRight" onClick={onPrepNotes}>
                {insight.action}
              </Button>
            )}
          </VStack>
        </FadeIn>
      )}
    </VStack>
  );
}
