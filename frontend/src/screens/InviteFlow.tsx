// Invite someone to her circle: who → how much they see → how they hear from Sol → copy link.
// The person is added (as "Invited") only when she copies the link.
import { useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { TextInput } from '@coinbase/cds-web/controls/TextInput';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Serif } from '../brand/Serif';
import { colors } from '../brand/tokens';
import { FadeIn } from '../components/FadeIn';
import { OptionCard } from '../components/OptionCard';
import type { ShareLevel, Supporter, SupporterChannel } from '../data/circleTypes';
import { channelDescription, channelName, levelDescription, levelName, neverShared } from '../lib/sharing';
import { inviteLink, inviteSupporter } from '../services/partner';

const relationships = ['Partner', 'Family', 'Friend', 'Coworker'];
const levels: ShareLevel[] = ['dashboard', 'overview'];
const channels: SupporterChannel[] = ['link', 'sms'];
const STEPS = 3;

export function InviteFlow({ onExit, onDone }: { onExit: () => void; onDone: (id: string) => void }) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [level, setLevel] = useState<ShareLevel | null>(null);
  const [channel, setChannel] = useState<SupporterChannel | null>(null);
  const [invited, setInvited] = useState<Supporter | null>(null);
  const [copied, setCopied] = useState(false);

  const first = name.trim() || 'them';
  const canNext = step === 1 ? name.trim().length > 0 && relationship.trim().length > 0 : step === 2 ? !!level : !!channel;

  const copyLink = async (p: Supporter) => {
    try {
      await navigator.clipboard.writeText(inviteLink(p.id));
      setCopied(true);
    } catch {
      setCopied(false); // the link is still shown on screen to copy by hand
    }
  };

  const createAndCopy = async () => {
    if (!level || !channel) return;
    const p = inviteSupporter({ name, relationship, level, channel });
    setInvited(p);
    await copyLink(p);
  };

  // ---- Invited state ----
  if (invited) {
    return (
      <VStack as="main" gap={3} paddingX={2} paddingTop={6} paddingBottom={6}>
        <FadeIn>
          <VStack gap={1}>
            <span
              aria-hidden="true"
              style={{ width: 48, height: 48, borderRadius: 48, background: colors.accent, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="checkmark" size="m" color="fg" />
            </span>
            <Serif as="h1" font="title1">{invited.name} is invited.</Serif>
            <Text font="body" color="fgMuted">
              {copied
                ? `I copied the link. Send it to ${invited.name} however you like, a text works great.`
                : `Copy the link below and send it to ${invited.name} however you like.`}
            </Text>
          </VStack>
        </FadeIn>

        <VStack background="bg" borderRadius={600} padding={3} gap={2}>
          <Text font="label2" color="fgMuted">Invite link</Text>
          <Text font="body" style={{ wordBreak: 'break-all' }}>{inviteLink(invited.id)}</Text>
          <Button variant="secondary" block onClick={() => copyLink(invited)}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name={copied ? 'checkmark' : 'copy'} size="s" />
              {copied ? 'Link copied' : 'Copy invite link'}
            </span>
          </Button>
        </VStack>

        <VStack background="bg" borderRadius={600} padding={3} gap={1}>
          <Summary label="They'll see" value={levelName[invited.level]} />
          <Summary label="They'll hear from me" value={channelName[invited.channel]} />
          <Summary label="They'll never see" value={neverShared} />
          <Text font="label2" color="fgMuted">
            They show as “Invited” until they open the link and join. You can change any of this later.
          </Text>
        </VStack>

        <Button variant="primary" block onClick={() => onDone(invited.id)}>Done</Button>
      </VStack>
    );
  }

  // ---- Steps ----
  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
      <HStack justifyContent="space-between" alignItems="center">
        <IconButton
          name={step === 1 ? 'close' : 'backArrow'}
          accessibilityLabel={step === 1 ? 'Cancel invite' : 'Back'}
          variant="secondary"
          onClick={() => (step === 1 ? onExit() : setStep(step - 1))}
        />
        <Text font="label2" color="fgMuted" aria-live="polite">
          Step {step} of {STEPS}
        </Text>
      </HStack>

      <Progress step={step} />

      {step === 1 && (
        <FadeIn key="s1">
          <VStack gap={3}>
            <VStack gap={1}>
              <Serif as="h1" font="title1">Who would you like in your circle?</Serif>
              <Text font="body" color="fgMuted">Just a first name is fine.</Text>
            </VStack>
            <TextInput
              label="Their name"
              placeholder="e.g. Sam"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              maxLength={40}
            />
            <VStack gap={1}>
              <Text font="label1" as="p" id="rel-label">How do you know them?</Text>
              <HStack gap={1} flexWrap="wrap" role="radiogroup" aria-labelledby="rel-label">
                {relationships.map((r) => (
                  <Chip key={r} label={r} selected={relationship === r} onSelect={() => setRelationship(r)} />
                ))}
              </HStack>
            </VStack>
          </VStack>
        </FadeIn>
      )}

      {step === 2 && (
        <FadeIn key="s2">
          <VStack gap={3}>
            <Serif as="h1" font="title1">{`How much should ${first} see?`}</Serif>
            <VStack role="radiogroup" aria-label={`How much ${first} sees`} gap={1}>
              {levels.map((l) => (
                <OptionCard key={l} title={levelName[l]} description={levelDescription[l]} selected={level === l} onSelect={() => setLevel(l)} />
              ))}
            </VStack>
            <HStack gap={1} alignItems="flex-start">
              <Icon name="lock" size="s" color="fgMuted" />
              <Text font="label2" color="fgMuted">
                Either way, {first} never sees {neverShared.toLowerCase()}.
              </Text>
            </HStack>
          </VStack>
        </FadeIn>
      )}

      {step === 3 && (
        <FadeIn key="s3">
          <VStack gap={3}>
            <Serif as="h1" font="title1">{`How should ${first} hear from me?`}</Serif>
            <VStack role="radiogroup" aria-label={`How ${first} hears from Sol`} gap={1}>
              {channels.map((c) => (
                <OptionCard key={c} title={channelName[c]} description={channelDescription[c]} selected={channel === c} onSelect={() => setChannel(c)} />
              ))}
            </VStack>
          </VStack>
        </FadeIn>
      )}

      <VStack gap={1}>
        {step < STEPS ? (
          <Button variant="primary" block disabled={!canNext} onClick={() => setStep(step + 1)}>
            Next
          </Button>
        ) : (
          <Button variant="primary" block disabled={!canNext} onClick={createAndCopy}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name="copy" size="s" color="fgInverse" />
              Copy invite link
            </span>
          </Button>
        )}
      </VStack>
    </VStack>
  );
}

function Progress({ step }: { step: number }) {
  return (
    <HStack gap={0.5} aria-hidden="true">
      {Array.from({ length: STEPS }, (_, i) => (
        <span
          key={i}
          style={{
            flex: 1,
            height: 4,
            borderRadius: 4,
            background: i < step ? colors.ink : 'rgba(17,17,17,0.12)',
            transition: 'background 200ms ease',
          }}
        />
      ))}
    </HStack>
  );
}

function Chip({ label, selected, onSelect }: { label: string; selected: boolean; onSelect: () => void }) {
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      borderRadius={1000}
      background={selected ? 'bgInverse' : 'bg'}
      style={{ boxShadow: selected ? 'none' : 'inset 0 0 0 1px rgba(17,17,17,0.15)' }}
    >
      <span style={{ display: 'inline-block', padding: '8px 16px' }}>
        <Text font="headline" color={selected ? 'fgInverse' : 'fg'}>{label}</Text>
      </span>
    </Pressable>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <VStack gap={0}>
      <Text font="label2" color="fgMuted">{label}</Text>
      <Text font="headline">{value}</Text>
    </VStack>
  );
}
