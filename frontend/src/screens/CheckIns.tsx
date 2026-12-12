// Check-ins list: newest first. Date, how she checked in, a line of her words, up to 3 topics.
// Calm and scannable: no charts, no ratings. Notes from her circle that she added appear in date
// order too, clearly labeled as theirs ("Sam noticed"), never styled as her words (no serif quote).
import { useEffect, useState } from 'react';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Serif } from '../brand/Serif';
import { FadeIn } from '../components/FadeIn';
import { TopicTag } from '../components/TopicTag';
import type { CheckIn } from '../data/types';
import { channelIcon, channelWords, listTags, longDate } from '../lib/checkins';
import { sortByDate } from '../lib/trends';
import { Avatar } from '../components/Avatar';
import { getHealthHistory } from '../services/health';
import { approvedReports, useCircle } from '../services/partner';

export function CheckIns({ onOpen }: { onOpen: (id: string) => void }) {
  const [checkIns, setCheckIns] = useState<CheckIn[] | null>(null);
  useEffect(() => {
    getHealthHistory().then((d) => setCheckIns(sortByDate(d.check_ins).reverse()));
  }, []);
  const notes = approvedReports(useCircle());
  if (!checkIns) return null;
  type Row = { kind: 'checkin'; date: string; c: CheckIn } | { kind: 'note'; date: string; n: (typeof notes)[number] };
  const rows: Row[] = [
    ...checkIns.map((c) => ({ kind: 'checkin' as const, date: c.date, c })),
    ...notes.map((n) => ({ kind: 'note' as const, date: n.received_at, n })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={6} paddingBottom={4}>
      <FadeIn>
        <VStack gap={0.5}>
          <Text as="h1" font="display3">Check-ins</Text>
          <Text font="body" color="fgMuted">
            {notes.length
              ? "Everything you've shared, in your own words, plus notes you added from your circle."
              : "Everything you've shared, in your own words."}
          </Text>
        </VStack>
      </FadeIn>

      <FadeIn delay={0.06}>
        <VStack as="ul" aria-label="Your check-ins" background="bg" borderRadius={600} paddingX={2} paddingY={1} style={{ listStyle: 'none', margin: 0 }}>
          {rows.map((row, i) => {
            if (row.kind === 'note') {
              const n = row.n;
              return (
                <li key={n.id} aria-label={`${n.from} noticed, ${longDate(n.received_at)}. ${n.from}'s words, added by you.`}>
                  <VStack gap={1} paddingY={2} paddingX={1} width="100%" alignItems="stretch" borderedTop={i > 0}>
                    <HStack justifyContent="space-between" alignItems="center">
                      <Text font="headline">{longDate(n.received_at)}</Text>
                      <HStack gap={0.5} alignItems="center">
                        <Avatar name={n.from} size={20} />
                        <Text font="label2" color="fgMuted">{`${n.from} noticed`}</Text>
                      </HStack>
                    </HStack>
                    <Text font="body" color="fgMuted" numberOfLines={2}>{`${n.from}: “${n.text}”`}</Text>
                    <Text font="label2" color="fgMuted">{`${n.from}'s words, added by you`}</Text>
                  </VStack>
                </li>
              );
            }
            const c = row.c;
            const tags = listTags(c);
            return (
              <li key={c.id}>
                <Pressable
                  onClick={() => onOpen(c.id)}
                  background="bg"
                  borderRadius={400}
                  aria-label={`${longDate(c.date)}, ${channelWords[c.channel]}. ${tags.join(', ')}. Open check-in.`}
                >
                  <VStack gap={1} paddingY={2} paddingX={1} width="100%" alignItems="stretch" borderedTop={i > 0}>
                    <HStack justifyContent="space-between" alignItems="center">
                      <Text font="headline">{longDate(c.date)}</Text>
                      <HStack gap={0.5} alignItems="center">
                        <Icon name={channelIcon[c.channel]} size="xs" color="fgMuted" />
                        <Text font="label2" color="fgMuted">{channelWords[c.channel]}</Text>
                      </HStack>
                    </HStack>
                    <Serif font="body" numberOfLines={1}>“{c.her_words}”</Serif>
                    {tags.length > 0 && (
                      <HStack gap={0.5} flexWrap="wrap">
                        {tags.map((t) => (
                          <TopicTag key={t}>{t}</TopicTag>
                        ))}
                      </HStack>
                    )}
                  </VStack>
                </Pressable>
              </li>
            );
          })}
        </VStack>
      </FadeIn>
    </VStack>
  );
}
