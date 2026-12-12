// Her side: "Preview what they see". The same view the supporter gets, built the same way.
import { useEffect, useState } from 'react';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Serif } from '../brand/Serif';
import { colors } from '../brand/tokens';
import { SupportView } from '../components/SupportView';
import type { HealthHistory } from '../data/types';
import { buildSupportView } from '../lib/supportView';
import { getHealthHistory } from '../services/health';
import { findSupporter, useCircle } from '../services/partner';
import { SupporterHeader } from './support/SupporterApp';

export function SupportPreview({ id, onBack }: { id: string; onBack: () => void }) {
  const [data, setData] = useState<HealthHistory | null>(null);
  const circle = useCircle();
  useEffect(() => {
    getHealthHistory().then(setData);
  }, []);
  if (!data) return null;

  const her = data.profile.name;
  const p = findSupporter(circle, id);
  // Shown as if they've joined, so she sees the real thing before they accept
  const asJoined = p && p.status === 'pending' ? { ...p, status: 'connected' as const } : p;
  const view = buildSupportView(asJoined, her, data.check_ins);

  return (
    <VStack as="main" gap={2} paddingX={2} paddingTop={2} paddingBottom={6}>
      <HStack gap={1.5} alignItems="center">
        <IconButton name="backArrow" accessibilityLabel="Back" variant="secondary" onClick={onBack} />
        <div role="status" style={{ flex: 1, background: colors.accent, borderRadius: 999, padding: '10px 16px' }}>
          <Text font="headline" style={{ color: colors.ink }}>{p ? `This is what ${p.name} sees` : 'Preview'}</Text>
        </div>
      </HStack>

      <div style={{ borderRadius: 28, border: `2px dashed rgba(17,17,17,0.2)`, padding: 12 }}>
        <VStack gap={3}>
          <SupporterHeader herName={her} />
          {view.state === 'active' ? (
            <SupportView view={view} supporterId={id} preview />
          ) : view.state === 'paused' ? (
            <Serif>{`${her} has paused sharing for now.`}</Serif>
          ) : (
            <Text font="body">This person isn't in your circle.</Text>
          )}
        </VStack>
      </div>
    </VStack>
  );
}
