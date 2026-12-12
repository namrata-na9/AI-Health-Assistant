// Profile tab, top to bottom: her name, About you, Your circle (and what they noticed), How Sol
// reaches you, Notifications, Privacy & data, and a small Reset demo. Calm section cards.
import { useEffect, useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Label } from '../brand/Label';
import { TextInput } from '@coinbase/cds-web/controls/TextInput';
import { AboutYou } from '../components/AboutYou';
import { Avatar } from '../components/Avatar';
import { Notifications, PrivacyData } from '../components/ProfileSettings';
import { StatusPill } from '../components/StatusPill';
import { FadeIn } from '../components/FadeIn';
import { levelName, levelShort, neverShared, statusWord } from '../lib/sharing';
import { getHealthHistory } from '../services/health';
import { editProfile, useProfileEdits, withEdits } from '../lib/profileEdits';
import type { Profile as ProfileData } from '../data/types';
import { resetDemo } from '../lib/demo';
import { reachChannels, scheduleWords, useReach } from '../lib/reach';
import { activeSupporters, findSupporter, pendingReports, useCircle } from '../services/partner';

export function Profile({
  onOpenPerson,
  onInvite,
  onNoticed,
  onReach,
}: {
  onOpenPerson: (id: string) => void;
  onInvite: () => void;
  onNoticed: () => void;
  onReach: () => void;
}) {
  const [base, setBase] = useState<ProfileData | null>(null);
  const edits = useProfileEdits();
  const me = base ? withEdits(base, edits) : null;
  const name = me?.name ?? '';
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const circle = useCircle();
  const reach = useReach();
  const preferred = reachChannels.find((c) => c.id === reach.preferred)!;

  useEffect(() => {
    getHealthHistory().then((d) => setBase(d.profile));
  }, []);
  const people = activeSupporters(circle);
  const pending = pendingReports(circle);
  const firstFrom = pending[0] ? findSupporter(circle, pending[0].supporter_id)?.name : null;

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={6} paddingBottom={4}>
      <FadeIn>
        <HStack gap={2} alignItems="center">
          <Avatar name={name || ' '} size={56} onPage />
          <VStack gap={0} style={{ flex: 1 }}>
            {editingName ? (
              <HStack gap={1} alignItems="flex-end">
                <div style={{ flex: 1 }}>
                  <TextInput label="Your name" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} maxLength={40} compact autoComplete="given-name" />
                </div>
                <Button
                  variant="primary"
                  compact
                  disabled={!nameDraft.trim()}
                  onClick={() => {
                    editProfile({ name: nameDraft.trim() });
                    setEditingName(false);
                  }}
                >
                  Save
                </Button>
              </HStack>
            ) : (
              <>
                <Text as="h1" font="display3">{name}</Text>
                <HStack gap={1} alignItems="center">
                  <Text font="label2" color="fgMuted">Profile</Text>
                  <button
                    type="button"
                    className="link-button"
                    aria-label="Edit your name"
                    onClick={() => {
                      setNameDraft(name);
                      setEditingName(true);
                    }}
                  >
                    Edit
                  </button>
                </HStack>
              </>
            )}
          </VStack>
        </HStack>
      </FadeIn>

      {/* About you */}
      {me && (
        <FadeIn delay={0.03}>
          <AboutYou profile={me} />
        </FadeIn>
      )}

      {/* Your circle */}
      <FadeIn delay={0.05}>
        <VStack as="section" aria-labelledby="circle-title" background="bg" borderRadius={600} padding={3} gap={2}>
          <VStack gap={0.5}>
            <Label dot>Your circle</Label>
            <Text as="h2" font="title3" id="circle-title">People you share with</Text>
            <Text font="body" color="fgMuted">You choose how much each person sees. You can change it anytime.</Text>
          </VStack>

          <VStack as="ul" gap={0} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {people.map((p, i) => (
              <li key={p.id}>
                <Pressable
                  onClick={() => onOpenPerson(p.id)}
                  background="bg"
                  borderRadius={300}
                  style={{ width: '100%' }}
                  aria-label={`${p.name}, ${p.relationship}. ${levelName[p.level]}. ${statusWord(p)}. Open settings.`}
                >
                  <HStack gap={1.5} alignItems="center" paddingY={1.5} width="100%" borderedTop={i > 0}>
                    <Avatar name={p.name} />
                    <VStack gap={0} flexGrow={1} alignItems="flex-start">
                      <Text font="headline">{p.name}</Text>
                      <Text font="label2" color="fgMuted">
                        {p.relationship} · {levelShort[p.level]}
                      </Text>
                    </VStack>
                    {statusWord(p) !== 'Connected' && <StatusPill word={statusWord(p)} />}
                    <Icon name="caretRight" size="s" color="fgMuted" />
                  </HStack>
                </Pressable>
              </li>
            ))}
          </VStack>

          <Button variant="secondary" block onClick={onInvite}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name="addPeople" size="s" />
              Invite someone
            </span>
          </Button>

          <HStack gap={1} alignItems="flex-start">
            <Icon name="lock" size="s" color="fgMuted" />
            <Text font="label2" color="fgMuted">
              Nobody in your circle ever sees {neverShared.toLowerCase()}.
            </Text>
          </HStack>
        </VStack>
      </FadeIn>

      {/* Noticed by your circle */}
      <FadeIn delay={0.1}>
        <Pressable onClick={onNoticed} background="bg" borderRadius={600} style={{ width: '100%' }} aria-label={`Noticed by your circle. ${pending.length} to review.`}>
          <HStack gap={1.5} alignItems="center" padding={3} width="100%">
            <VStack gap={0.5} flexGrow={1} alignItems="flex-start">
              <Text as="h2" font="title3">Noticed by your circle</Text>
              <Text font="label2" color="fgMuted">
                {pending.length === 0
                  ? 'Nothing new. You approve anything before it’s added.'
                  : `${firstFrom} noticed something${pending.length > 1 ? ` · ${pending.length} to review` : ''} · Review`}
              </Text>
            </VStack>
            {pending.length > 0 && (
              <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 10, background: '#FF6A1A' }} />
            )}
            <Icon name="caretRight" size="s" color="fgMuted" />
          </HStack>
        </Pressable>
      </FadeIn>

      {/* How Sol reaches you */}
      <FadeIn delay={0.03}>
        <Pressable onClick={onReach} background="bg" borderRadius={600} style={{ width: '100%' }} aria-label={`How Sol reaches you. ${preferred.name}, ${scheduleWords(reach)}.`}>
          <HStack gap={1.5} alignItems="center" padding={3} width="100%">
            <VStack gap={0.5} flexGrow={1} alignItems="flex-start">
              <Text as="h2" font="title3">How Sol reaches you</Text>
              <Text font="label2" color="fgMuted">{`${preferred.name} · ${scheduleWords(reach)}`}</Text>
            </VStack>
            <Icon name={preferred.icon} size="s" color="fg" />
            <Icon name="caretRight" size="s" color="fgMuted" />
          </HStack>
        </Pressable>
      </FadeIn>

      {/* Notifications and Privacy & data */}
      <FadeIn delay={0.1}>
        <Notifications />
      </FadeIn>
      <FadeIn delay={0.1}>
        <PrivacyData />
      </FadeIn>

      {/* Demo only: back to a fresh load */}
      <VStack gap={1} alignItems="center">
        {confirmReset ? (
          <VStack gap={1} background="bg" borderRadius={600} padding={2} width="100%">
            <Text font="label1">Reset the demo?</Text>
            <Text font="label2" color="fgMuted">
              Clears check-ins saved on this device, doctor-notes choices, circle changes and how Sol reaches you. Sam's note comes back.
            </Text>
            <HStack gap={1}>
              <Button variant="primary" compact onClick={resetDemo}>Reset</Button>
              <Button variant="secondary" compact onClick={() => setConfirmReset(false)}>Cancel</Button>
            </HStack>
          </VStack>
        ) : (
          <Button variant="tertiary" compact transparent onClick={() => setConfirmReset(true)}>Reset demo</Button>
        )}
      </VStack>
    </VStack>
  );
}
