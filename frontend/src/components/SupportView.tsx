// What a supporter sees, built only from lib/supportView.ts (the privacy boundary).
// Used on the supporter's own page and in her "Preview what they see".
import { useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { InvertedThemeProvider } from '@coinbase/cds-web/system/ThemeProvider';
import { Text } from '@coinbase/cds-web/typography/Text';
import { AccentDot, Label } from '../brand/Label';
import { Serif } from '../brand/Serif';
import { colors, fonts, gradients } from '../brand/tokens';
import { canSee, cantSee, type SupportView as View } from '../lib/supportView';
import { sendReport } from '../services/partner';
import { FadeIn } from './FadeIn';
import { Sparkline } from './WeekChart';

export type ActiveView = Extract<View, { state: 'active' }>;

export function SupportView({ view, supporterId, preview = false }: { view: ActiveView; supporterId: string; preview?: boolean }) {
  const her = view.herName;
  return (
    <VStack gap={3}>
      <FadeIn>
        <VStack gap={0.5}>
          <Serif as="h1" font="title1">{`Hi ${view.supporterName},`}</Serif>
          <Text font="body" color="fgMuted">
            {view.level === 'dashboard'
              ? `Here's how ${her} has been lately, and a few ways to help.`
              : `Here's a quick look at ${her}'s week, and a few ways to help.`}
          </Text>
        </VStack>
      </FadeIn>

      {view.overview && (
        <FadeIn delay={0.05}>
          <InvertedThemeProvider>
            <VStack borderRadius={600} padding={3} gap={1} style={{ background: gradients.cardDark }}>
              <Label dot>This week</Label>
              <Serif as="h2" font="title1">{view.overview}</Serif>
            </VStack>
          </InvertedThemeProvider>
        </FadeIn>
      )}

      {view.trends.length > 0 && (
        <FadeIn delay={0.05}>
          <VStack as="section" aria-labelledby="sv-trends" background="bg" borderRadius={600} padding={3} gap={1}>
            <Label dot>Last 4 weeks</Label>
            <Text as="h2" font="title3" id="sv-trends">{`How ${her} has been`}</Text>
            <VStack as="ul" gap={0} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {view.trends.map((t, i) => (
                <li key={t.label}>
                  <HStack gap={1.5} alignItems="center" paddingY={1.5} borderedTop={i > 0}>
                    <VStack gap={0} flexGrow={1}>
                      <Text font="headline">{t.label}</Text>
                      <Text font="label2" color="fgMuted">{[t.level, t.change].filter(Boolean).join(' · ')}</Text>
                    </VStack>
                    <Sparkline data={t.line} width={64} height={24} />
                  </HStack>
                </li>
              ))}
            </VStack>
          </VStack>
        </FadeIn>
      )}

      <FadeIn delay={0.1}>
        <VStack as="section" aria-labelledby="sv-tips" background="bg" borderRadius={600} padding={3} gap={1.5}>
          <Text as="h2" font="title3" id="sv-tips">Ideas for this week</Text>
          <VStack as="ul" gap={1.5} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {view.tips.map((t) => (
              <HStack as="li" key={t} gap={1.5} alignItems="flex-start">
                <span style={{ paddingTop: 8 }}>
                  <AccentDot />
                </span>
                <Text font="body">{t}</Text>
              </HStack>
            ))}
          </VStack>
        </VStack>
      </FadeIn>

      {view.starters.length > 0 && (
        <FadeIn delay={0.12}>
          <VStack as="section" aria-labelledby="sv-ask" background="bg" borderRadius={600} padding={3} gap={1.5}>
            <Text as="h2" font="title3" id="sv-ask">{`Ask ${her}`}</Text>
            {view.starters.map((q) => (
              <div key={q} style={{ borderLeft: `3px solid ${colors.accent}`, paddingLeft: 12 }}>
                <Serif font="title3" italic>{`“${q}”`}</Serif>
              </div>
            ))}
          </VStack>
        </FadeIn>
      )}

      {view.learn && (
        <FadeIn delay={0.14}>
          <VStack
            as="section"
            aria-labelledby="sv-learn"
            borderRadius={600}
            padding={3}
            gap={1}
            style={{ boxShadow: 'inset 0 0 0 1px rgba(17,17,17,0.12)' }}
          >
            <Label>Learn</Label>
            <Text as="h2" font="title3" id="sv-learn">{view.learn.title}</Text>
            <Text font="body" color="fgMuted">{view.learn.body}</Text>
          </VStack>
        </FadeIn>
      )}

      {view.canReport && <ReportBox supporterId={supporterId} her={her} preview={preview} />}

      <PrivacyCard her={her} level={view.level} />

      <Text font="label2" color="fgMuted" textAlign="center">
        From Sol, an AI companion. General ideas, not medical advice.
      </Text>
    </VStack>
  );
}

/** What this person can and can't see. Shown on the landing, the view and her preview. */
export function PrivacyCard({ her, level, title }: { her: string; level: ActiveView['level']; title?: string }) {
  return (
    <VStack as="section" aria-label={title ?? `What ${her} shares with you`} background="bg" borderRadius={600} padding={3} gap={2}>
      <HStack gap={1} alignItems="center">
        <Icon name="lock" size="s" />
        <Text as="h2" font="title3">{title ?? `What ${her} shares with you`}</Text>
      </HStack>
      <VStack gap={1}>
        <Text font="label1">You can see</Text>
        {canSee[level](her).map((s) => (
          <HStack key={s} gap={1} alignItems="flex-start">
            <Icon name="checkmark" size="s" color="fgPrimary" />
            <Text font="body">{s}</Text>
          </HStack>
        ))}
      </VStack>
      <VStack gap={1}>
        <Text font="label1">You can't see</Text>
        {cantSee(her).map((s) => (
          <HStack key={s} gap={1} alignItems="flex-start">
            <Icon name="close" size="s" color="fgMuted" />
            <Text font="body" color="fgMuted">{s}</Text>
          </HStack>
        ))}
      </VStack>
      <Text font="label2" color="fgMuted">{`${her} chooses what's shared and can change it anytime.`}</Text>
    </VStack>
  );
}

function ReportBox({ supporterId, her, preview }: { supporterId: string; her: string; preview: boolean }) {
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const send = () => {
    if (preview) return;
    if (sendReport(supporterId, text.trim(), 'link')) {
      setSent(true);
      setText('');
    }
  };
  return (
    <VStack as="section" aria-labelledby="sv-noticed" background="bg" borderRadius={600} padding={3} gap={1.5}>
      <Text as="h2" font="title3" id="sv-noticed">Noticed something?</Text>
      {sent ? (
        <VStack gap={1} role="status">
          <Text font="body">{`Thanks. I'll pass it to ${her}, labeled as from you. She decides whether it's kept.`}</Text>
          <Button variant="secondary" compact onClick={() => setSent(false)}>Send another</Button>
        </VStack>
      ) : (
        <>
          <Text font="label2" color="fgMuted">{`Tell me in a sentence. ${her} sees it first and decides whether it's kept.`}</Text>
          <label htmlFor="sv-noticed-text" className="sr-only">What you noticed</label>
          <textarea
            id="sv-noticed-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={280}
            placeholder="e.g. She seemed exhausted this week"
            disabled={preview}
            style={{
              fontFamily: fonts.sans,
              fontSize: 16,
              padding: 12,
              borderRadius: 16,
              border: '1px solid rgba(17,17,17,0.2)',
              resize: 'vertical',
              background: preview ? colors.page : colors.paper,
              color: colors.ink,
            }}
          />
          <Button variant="primary" block disabled={preview || !text.trim()} onClick={send}>
            {preview ? 'They can send you notes here' : 'Send to Sol'}
          </Button>
        </>
      )}
    </VStack>
  );
}
