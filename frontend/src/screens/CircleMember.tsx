// One person in her circle: how much they see, how they hear from Sol, whether they can
// send her things they notice, pause, remove, and a preview of exactly what they see.
import { useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { Switch } from '@coinbase/cds-web/controls/Switch';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Avatar } from '../components/Avatar';
import { FadeIn } from '../components/FadeIn';
import { OptionCard } from '../components/OptionCard';
import { StatusPill } from '../components/StatusPill';
import type { ShareLevel, SupporterChannel } from '../data/circleTypes';
import { channelName, levelDescription, levelName, neverShared, shortDay, statusWord } from '../lib/sharing';
import { findSupporter, inviteLink, removeSupporter, updateSupporter, useCircle } from '../services/partner';

const levels: ShareLevel[] = ['dashboard', 'overview'];
const channels: SupporterChannel[] = ['link', 'sms'];

export function CircleMember({
  id,
  onBack,
  onPreview,
  onRemoved,
}: {
  id: string;
  onBack: () => void;
  onPreview: () => void;
  onRemoved: () => void;
}) {
  const circle = useCircle();
  const p = findSupporter(circle, id);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [copied, setCopied] = useState(false);

  const back = (
    <HStack>
      <IconButton name="backArrow" accessibilityLabel="Back to your circle" variant="secondary" onClick={onBack} />
    </HStack>
  );

  if (!p || p.status === 'removed') {
    return (
      <VStack as="main" gap={3} paddingX={2} paddingTop={2}>
        {back}
        <Text font="body">{p ? `${p.name} is no longer in your circle.` : "I couldn't find that person."}</Text>
      </VStack>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink(p.id));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
      {back}

      <FadeIn>
        <HStack gap={2} alignItems="center">
          <Avatar name={p.name} size={56} onPage />
          <VStack gap={0.5} flexGrow={1}>
            <Text as="h1" font="title1">{p.name}</Text>
            <Text font="label2" color="fgMuted">
              {p.relationship} ·{' '}
              {p.status === 'pending'
                ? `Invited ${shortDay(p.invited_at)}, hasn't joined yet`
                : `In your circle since ${shortDay(p.connected_at ?? p.invited_at)}`}
            </Text>
          </VStack>
          <StatusPill word={statusWord(p)} />
        </HStack>
      </FadeIn>

      {p.paused && (
        <VStack background="bg" borderRadius={500} padding={2}>
          <Text font="body">Sharing with {p.name} is paused. They see a note that you’ve paused for now.</Text>
        </VStack>
      )}

      {p.status === 'pending' && (
        <VStack background="bg" borderRadius={600} padding={3} gap={1.5}>
          <Text font="body">Send {p.name} this link. They’ll see what you’ve chosen once they join.</Text>
          <Button variant="primary" block onClick={copy}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name={copied ? 'checkmark' : 'copy'} size="s" />
              {copied ? 'Link copied' : 'Copy invite link'}
            </span>
          </Button>
        </VStack>
      )}

      {/* What they see */}
      <VStack as="section" aria-labelledby="sees-title" background="bg" borderRadius={600} padding={3} gap={2}>
        <Text as="h2" font="title3" id="sees-title">What {p.name} sees</Text>
        <VStack role="radiogroup" aria-labelledby="sees-title" gap={1}>
          {levels.map((l) => (
            <OptionCard
              key={l}
              title={levelName[l]}
              description={levelDescription[l]}
              selected={p.level === l}
              onSelect={() => updateSupporter(p.id, { level: l })}
            />
          ))}
        </VStack>
        <HStack gap={1} alignItems="flex-start">
          <Icon name="lock" size="s" color="fgMuted" />
          <Text font="label2" color="fgMuted">{p.name} never sees: {neverShared.toLowerCase()}.</Text>
        </HStack>
        <Button variant="secondary" block onClick={onPreview}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Icon name="visible" size="s" />
            Preview what {p.name} sees
          </span>
        </Button>
      </VStack>

      {/* How they hear from Sol */}
      <VStack as="section" aria-labelledby="hear-title" background="bg" borderRadius={600} padding={3} gap={2}>
        <Text as="h2" font="title3" id="hear-title">How {p.name} hears from me</Text>
        <VStack role="radiogroup" aria-labelledby="hear-title" gap={1}>
          {channels.map((c) => (
            <OptionCard key={c} title={channelName[c]} selected={p.channel === c} onSelect={() => updateSupporter(p.id, { channel: c })} />
          ))}
        </VStack>
      </VStack>

      {/* Things they notice */}
      <VStack as="section" background="bg" borderRadius={600} padding={3} gap={1}>
        <Switch checked={p.can_report} onChange={() => updateSupporter(p.id, { can_report: !p.can_report })}>
          <Text font="headline">Can send me things they notice</Text>
        </Switch>
        <Text font="label2" color="fgMuted">
          {p.name} can text me what they notice. I’ll show you first, and it’s only added if you say so.
        </Text>
      </VStack>

      {/* Pause and remove */}
      <VStack gap={1}>
        {p.status === 'connected' && (
          <Button variant="secondary" block onClick={() => updateSupporter(p.id, { paused: !p.paused })}>
            {p.paused ? `Resume sharing with ${p.name}` : `Pause sharing with ${p.name}`}
          </Button>
        )}
        {confirmRemove ? (
          <VStack background="bg" borderRadius={500} padding={2} gap={1.5}>
            <Text font="body">Remove {p.name}? They lose access right away. You can invite them again later.</Text>
            <HStack gap={1}>
              <Button variant="negative" onClick={() => { removeSupporter(p.id); onRemoved(); }}>
                Remove
              </Button>
              <Button variant="secondary" onClick={() => setConfirmRemove(false)}>
                Cancel
              </Button>
            </HStack>
          </VStack>
        ) : (
          <Button variant="tertiary" block transparent onClick={() => setConfirmRemove(true)}>
            Remove from your circle
          </Button>
        )}
      </VStack>
    </VStack>
  );
}
