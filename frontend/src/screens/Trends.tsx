// Trends: what's bothered her most, everything else at a glance, and her periods.
// Actionable: she adds topics to her doctor notes, which feed the Phase 3 summary.
// Ratings are shown in words ("a lot"), never numbers. Tap any topic for its detail.
import { useEffect, useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Label } from '../brand/Label';
import { Serif } from '../brand/Serif';
import { FadeIn } from '../components/FadeIn';
import { NotesToggle } from '../components/NotesToggle';
import { PeriodsCard } from '../components/PeriodsCard';
import { TopicDrawer } from '../components/TopicDrawer';
import { Sparkline } from '../components/WeekChart';
import type { CheckIn, HealthHistory } from '../data/types';
import { byPhrase, byWords, useDoctorNotes } from '../lib/useDoctorNotes';
import {
  latestWords,
  series,
  shortDate,
  sortByDate,
  summaryLine,
  topThree,
  trendLabel,
  type TrendCode,
} from '../lib/trends';
import { getHealthHistory } from '../services/health';

const NO_CHECK_INS: CheckIn[] = [];
const allCodes: TrendCode[] = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'D1'];

export function Trends({ onPrepNotes }: { onPrepNotes: () => void }) {
  const [data, setData] = useState<HealthHistory | null>(null);
  const [open, setOpen] = useState<TrendCode | null>(null);
  const { notes, byOf, toggle } = useDoctorNotes(data?.check_ins ?? NO_CHECK_INS);

  useEffect(() => {
    getHealthHistory().then(setData);
  }, []);
  if (!data) return null;

  const checkIns = sortByDate(data.check_ins);
  const first = shortDate(checkIns[0].date);
  const last = shortDate(checkIns[checkIns.length - 1].date);
  const top = topThree(checkIns);
  const rest = allCodes.filter((c) => !top.some((t) => t.code === c));

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={6} paddingBottom={4}>
      <FadeIn>
        <VStack gap={0.5}>
          <Text font="label2" color="fgMuted">
            Your last {checkIns.length} check-ins · {first} – {last}
          </Text>
          <Text as="h1" font="display3">Trends</Text>
        </VStack>
      </FadeIn>

      {/* Your top 3: bigger cards, each one actionable */}
      <VStack as="section" aria-labelledby="top3-title" gap={1.5}>
        <FadeIn delay={0.04}>
          <VStack gap={0.5} paddingX={1}>
            <Label dot>Last 4 weeks</Label>
            <Serif as="h2" font="title1">
              <span id="top3-title">What's bothered you most</span>
            </Serif>
          </VStack>
        </FadeIn>
        {top.map((t, i) => (
          <FadeIn key={t.code} delay={0.08 + i * 0.05}>
            <VStack background="bg" borderRadius={600} padding={3} gap={2}>
              <Pressable
                onClick={() => setOpen(t.code)}
                borderRadius={400}
                background="bg"
                aria-label={`${trendLabel[t.code]}. ${summaryLine(checkIns, t.code)} See details.`}
              >
                <VStack gap={1.5} width="100%" alignItems="stretch">
                  <HStack gap={1.5} alignItems="flex-start">
                    <Serif font="title1" color="fgPrimary">{String(i + 1)}</Serif>
                    <VStack gap={0.5} flexGrow={1} alignItems="flex-start">
                      <Text font="title3">{trendLabel[t.code]}</Text>
                      <Text font="body" color="fgMuted">{summaryLine(checkIns, t.code)}</Text>
                    </VStack>
                    <Icon name="caretRight" size="s" color="fgMuted" />
                  </HStack>
                  <Sparkline data={series(checkIns, t.code)} height={48} />
                </VStack>
              </Pressable>
              <NotesToggle code={t.code} by={byOf(t.code)} onToggle={() => toggle(t.code)} />
            </VStack>
          </FadeIn>
        ))}
      </VStack>

      {/* Everything else: compact rows */}
      <FadeIn delay={0.24}>
        <VStack as="section" aria-labelledby="rest-title" background="bg" borderRadius={600} paddingX={3} paddingY={2}>
          <Text as="h2" font="title3" paddingY={1}>
            <span id="rest-title">Everything else</span>
          </Text>
          {rest.map((code, i) => {
            const words = latestWords(checkIns, code);
            const by = byOf(code);
            return (
              <Pressable
                key={code}
                onClick={() => setOpen(code)}
                background="bg"
                aria-label={`${trendLabel[code]}. ${words ? `Latest: ${words}.` : 'Not mentioned yet.'}${by ? ` In your doctor notes, ${byPhrase[by]}.` : ''} See details.`}
              >
                <HStack gap={1.5} alignItems="center" paddingY={1.5} width="100%" borderedTop={i > 0}>
                  <VStack gap={0} flexGrow={1} alignItems="flex-start">
                    <Text font="headline">{trendLabel[code]}</Text>
                    <Text font="label2" color="fgMuted">
                      {words ? `Latest: ${words}` : 'Not mentioned yet'}
                      {by ? ` · ${byWords[by]}` : ''}
                    </Text>
                  </VStack>
                  <Sparkline data={series(checkIns, code)} width={64} height={24} />
                  <Icon name="caretRight" size="s" color="fgMuted" />
                </HStack>
              </Pressable>
            );
          })}
        </VStack>
      </FadeIn>

      <FadeIn delay={0.3}>
        <PeriodsCard checkIns={checkIns} />
      </FadeIn>

      <Button variant="primary" block endIcon="arrowRight" onClick={onPrepNotes}>
        {notes.length ? `Prep my notes · ${notes.length}` : 'Prep my notes'}
      </Button>

      {open && (
        <TopicDrawer
          code={open}
          checkIns={checkIns}
          by={byOf(open)}
          onToggle={() => toggle(open)}
          onClose={() => setOpen(null)}
        />
      )}
    </VStack>
  );
}
