// "Noticed by your circle": things supporters sent (by text or from their page). Nothing enters her
// record unless she adds it, and once added it stays labeled as theirs ("Sam noticed"), never her words.
import { useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Avatar } from '../components/Avatar';
import { FadeIn } from '../components/FadeIn';
import type { SupporterReport } from '../data/circleTypes';
import { longDate } from '../lib/checkins';
import { findSupporter, pendingReports, reviewReport, useCircle } from '../services/partner';

const viaWords = { sms: 'by text', link: 'from their page' } as const;

export function Noticed({ onBack }: { onBack: () => void }) {
  const circle = useCircle();
  const pending = pendingReports(circle).sort((a, b) => b.received_at.localeCompare(a.received_at));
  const [done, setDone] = useState<string | null>(null);
  const nameOf = (r: SupporterReport) => findSupporter(circle, r.supporter_id)?.name ?? 'Someone';

  const act = (r: SupporterReport, status: 'approved' | 'dismissed') => {
    reviewReport(r.id, status);
    setDone(status === 'approved' ? `Added to your check-ins as ${nameOf(r)}'s note.` : `Dismissed. It won't be added.`);
  };

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
      <VStack gap={2}>
        <HStack gap={1.5} alignItems="center">
          <IconButton name="backArrow" accessibilityLabel="Back" variant="secondary" onClick={onBack} />
          <Text as="h1" font="headline">Noticed by your circle</Text>
        </HStack>
        <Text font="body" color="fgMuted">
          What people close to you noticed. Nothing is added unless you say so, and it always stays labeled as theirs.
        </Text>
      </VStack>

      <div role="status" aria-live="polite">
        {done && (
          <HStack gap={1} alignItems="center" background="bg" borderRadius={600} paddingX={2} paddingY={1.5}>
            <Icon name="checkmark" size="s" color="fg" />
            <Text font="label1">{done}</Text>
          </HStack>
        )}
      </div>

      {pending.length === 0 ? (
        <VStack background="bg" borderRadius={600} padding={3} gap={0.5}>
          <Text font="title3" as="p">You're all caught up.</Text>
          <Text font="body" color="fgMuted">Anything new from your circle will show up here first.</Text>
        </VStack>
      ) : (
        <VStack as="ul" gap={2} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {pending.map((r) => (
            <FadeIn key={r.id}>
              <VStack as="li" background="bg" borderRadius={600} padding={3} gap={2} aria-label={`${nameOf(r)} noticed, ${longDate(r.received_at)}`}>
                <HStack gap={1.5} alignItems="center">
                  <Avatar name={nameOf(r)} />
                  <VStack gap={0}>
                    <Text font="headline">{`${nameOf(r)} noticed`}</Text>
                    <Text font="label2" color="fgMuted">{`${longDate(r.received_at)} · ${viaWords[r.via]}`}</Text>
                  </VStack>
                </HStack>
                <Text font="body" as="p">“{r.text}”</Text>
                <VStack gap={1}>
                  <Button variant="primary" block onClick={() => act(r, 'approved')}>Add to my check-ins</Button>
                  <Button variant="secondary" block onClick={() => act(r, 'dismissed')}>Dismiss</Button>
                </VStack>
              </VStack>
            </FadeIn>
          ))}
        </VStack>
      )}
    </VStack>
  );
}
