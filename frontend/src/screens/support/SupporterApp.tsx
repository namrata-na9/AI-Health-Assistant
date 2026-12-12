// The supporter's own page, opened by their invite link: #/support/:id.
// Its own layout: no tabs, nothing from her app. Phone width.
import { useEffect, useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { InvertedThemeProvider } from '@coinbase/cds-web/system/ThemeProvider';
import { Text } from '@coinbase/cds-web/typography/Text';
import { AccentDot, Label } from '../../brand/Label';
import { RisingSun } from '../../brand/RisingSun';
import { Serif } from '../../brand/Serif';
import { gradients } from '../../brand/tokens';
import { FadeIn } from '../../components/FadeIn';
import { PrivacyCard, SupportView } from '../../components/SupportView';
import type { HealthHistory } from '../../data/types';
import { buildSupportView } from '../../lib/supportView';
import { getHealthHistory } from '../../services/health';
import { acceptInvite, findSupporter, useCircle } from '../../services/partner';

export function SupporterHeader({ herName }: { herName: string }) {
  return (
    <HStack justifyContent="space-between" alignItems="center">
      <HStack gap={1} alignItems="center">
        <AccentDot size={10} />
        <Serif font="title3">Sol</Serif>
      </HStack>
      <Text font="label2" color="fgMuted">{`${herName}'s circle`}</Text>
    </HStack>
  );
}

export function SupporterApp({ id }: { id: string }) {
  const [data, setData] = useState<HealthHistory | null>(null);
  const circle = useCircle();
  useEffect(() => {
    getHealthHistory().then(setData);
  }, []);
  if (!data) return null;

  const her = data.profile.name;
  const view = buildSupportView(findSupporter(circle, id), her, data.check_ins);

  let body;
  if (view.state === 'unavailable') {
    body = (
      <VStack gap={1} paddingTop={4}>
        <Serif as="h1" font="title1">This link isn't active.</Serif>
        <Text font="body" color="fgMuted">If you think that's a mistake, ask for a new invite.</Text>
      </VStack>
    );
  } else if (view.state === 'paused') {
    body = (
      <VStack gap={1} paddingTop={4}>
        <Serif as="h1" font="title1">{`${her} has paused sharing for now.`}</Serif>
        <Text font="body" color="fgMuted">Nothing to do on your end. Updates will show here again when she turns sharing back on.</Text>
      </VStack>
    );
  } else if (!view.joined) {
    body = <Landing her={her} level={view.level} onJoin={() => acceptInvite(id)} />;
  } else {
    body = <SupportView view={view} supporterId={id} />;
  }

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={3} paddingBottom={6}>
      <SupporterHeader herName={her} />
      {body}
    </VStack>
  );
}

function Landing({ her, level, onJoin }: { her: string; level: 'dashboard' | 'overview'; onJoin: () => void }) {
  return (
    <VStack gap={3}>
      <FadeIn>
        <InvertedThemeProvider>
          <VStack borderRadius={600} padding={3} gap={2} style={{ background: gradients.cardDark, overflow: 'hidden' }}>
            <RisingSun height={80} />
            <VStack gap={1}>
              <Label dot>{`An invite from ${her}`}</Label>
              <Serif as="h1" font="title1">{`${her} invited you to her circle on Sol.`}</Serif>
              <Text font="body" color="fgMuted">
                {`I'm Sol, an AI companion ${her} checks in with each week. She'd like you in her corner, and she's chosen what you'll see.`}
              </Text>
            </VStack>
          </VStack>
        </InvertedThemeProvider>
      </FadeIn>

      <FadeIn delay={0.06}>
        <PrivacyCard her={her} level={level} title="What you'll see" />
      </FadeIn>

      <Button variant="primary" block onClick={onJoin}>{`Join ${her}'s circle`}</Button>
    </VStack>
  );
}
