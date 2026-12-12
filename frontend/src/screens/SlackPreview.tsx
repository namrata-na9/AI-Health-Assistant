// Preview of a future Slack check-in: Maya tags @Sol in a message, Sol replies in the thread with a
// follow-up question. Mock only (Slack isn't built yet), so it's clearly labeled as a preview and
// nothing here is saved. A generic team-chat look, no Slack logo or branding.
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { AccentDot } from '../brand/Label';
import { colors } from '../brand/tokens';
import { Avatar } from '../components/Avatar';

const thread = [
  { who: 'Maya', app: false, time: '2:14 PM', text: ['', '@Sol', ' rough night again, up at 3am and couldn’t get back to sleep'] },
  {
    who: 'Sol',
    app: true,
    time: '2:14 PM',
    text: ['', '', 'Thanks for telling me, Maya. Was it night sweats that woke you, or something else? I’ll add it to this week’s check-in.'],
  },
];

export function SlackPreview({ onBack }: { onBack: () => void }) {
  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
      <HStack gap={1.5} alignItems="center">
        <IconButton name="backArrow" accessibilityLabel="Back" variant="secondary" onClick={onBack} />
        <Text as="h1" font="headline">Slack preview</Text>
      </HStack>

      <HStack gap={1} alignItems="flex-start" background="bg" borderRadius={600} padding={2}>
        <Icon name="info" size="s" color="fgMuted" />
        <Text font="label2" color="fgMuted">A preview of how it could work. Slack isn't connected yet.</Text>
      </HStack>

      <VStack background="bg" borderRadius={600} overflow="hidden" aria-label="Example Slack thread">
        <HStack gap={1} alignItems="center" paddingX={2} paddingY={1.5} style={{ borderBottom: '1px solid rgba(17,17,17,0.08)' }}>
          <Text font="headline">Thread</Text>
          <Text font="label2" color="fgMuted"># maya-notes</Text>
        </HStack>
        <VStack as="ol" gap={2} padding={2} style={{ listStyle: 'none', margin: 0 }}>
          {thread.map((m) => (
            <HStack as="li" key={m.who} gap={1.5} alignItems="flex-start">
              {m.app ? (
                <span
                  aria-hidden="true"
                  style={{ width: 36, height: 36, borderRadius: 8, background: colors.ink, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                >
                  <AccentDot size={12} />
                </span>
              ) : (
                <Avatar name={m.who} size={36} />
              )}
              <VStack gap={0.5} alignItems="flex-start">
                <HStack gap={1} alignItems="center">
                  <Text font="headline">{m.who}</Text>
                  {m.app && (
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 5px', borderRadius: 4, background: 'rgb(236,235,233)', color: colors.muted }}>
                      AI APP
                    </span>
                  )}
                  <Text font="legal" color="fgMuted">{m.time}</Text>
                </HStack>
                <Text font="body" as="p">
                  {m.text[1] && <span style={{ color: colors.accentText, background: 'rgba(255,106,26,0.12)', borderRadius: 4, padding: '0 2px' }}>{m.text[1]}</span>}
                  {m.text[2]}
                </Text>
              </VStack>
            </HStack>
          ))}
        </VStack>
      </VStack>
    </VStack>
  );
}
