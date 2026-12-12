// The supporter's text thread with Sol, shown as a phone messages screen: #/support/:id/sms.
// Demo stand-in for real SMS: Sol's weekly nudge, and their reply, which becomes a pending note
// she reviews in "Noticed by your circle". The nudge comes from lib/supportView.ts (the privacy
// boundary), so it never says more than their sharing level allows. Never shows her words.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { AccentDot } from '../../brand/Label';
import { colors, fonts } from '../../brand/tokens';
import type { HealthHistory } from '../../data/types';
import { buildSupportView } from '../../lib/supportView';
import { getHealthHistory } from '../../services/health';
import { findSupporter, sendReport, useCircle } from '../../services/partner';

/** What Sam might text back in the demo; prefilled so the stage demo is one tap. */
const DEMO_REPLY = 'She seemed exhausted, fell asleep on the couch at 8';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayWords = (iso: string) =>
  iso === todayIso() ? 'Today' : new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

type Msg = { id: string; from: 'sol' | 'them'; text: string; day: string };

export function SupporterSms({ id }: { id: string }) {
  const [data, setData] = useState<HealthHistory | null>(null);
  const circle = useCircle();
  const [draft, setDraft] = useState(DEMO_REPLY);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    getHealthHistory().then(setData);
  }, []);

  const supporter = findSupporter(circle, id);
  const her = data?.profile.name ?? '';
  const view = data ? buildSupportView(supporter, her, data.check_ins) : null;
  const theirs = circle.reports
    .filter((r) => r.supporter_id === id && r.via === 'sms')
    .sort((a, b) => a.received_at.localeCompare(b.received_at));

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [theirs.length]);

  if (!data || !view) return null;
  if (view.state !== 'active' || !view.joined || !supporter || supporter.channel !== 'sms') {
    return (
      <VStack as="main" gap={1} paddingX={2} paddingTop={6}>
        <Text as="h1" font="title3">No texts here</Text>
        <Text font="body" color="fgMuted">Sol only texts people who joined and chose texts.</Text>
      </VStack>
    );
  }

  const name = supporter.name;
  const thanks = `Thanks, ${name}. I'll pass that to ${her}, labeled as from you. She decides whether it's kept.`;
  const earlier = `Hi ${name}, it's Sol. How has ${her}'s week looked from where you are? Anything you've noticed?`;
  const msgs: Msg[] = [];
  const today = todayIso();
  // Sol's text once per day, then each of their replies with Sol's thanks. They can text as often as they like.
  const nudged = new Set<string>();
  for (const r of theirs) {
    if (!nudged.has(r.received_at)) {
      nudged.add(r.received_at);
      msgs.push({ id: `${r.id}-n`, from: 'sol', text: r.received_at === today ? view.nudge : earlier, day: r.received_at });
    }
    msgs.push({ id: r.id, from: 'them', text: r.text, day: r.received_at });
    msgs.push({ id: `${r.id}-t`, from: 'sol', text: thanks, day: r.received_at });
  }
  if (!nudged.has(today)) msgs.push({ id: 'nudge-today', from: 'sol', text: view.nudge, day: today });
  const canReply = view.canReport;

  const send = () => {
    if (sendReport(id, draft, 'sms')) setDraft('');
  };

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', background: colors.paper }}>
      {/* Messages app header: the contact is Sol */}
      <VStack alignItems="center" gap={0.5} paddingY={1.5} style={{ borderBottom: '1px solid rgba(17,17,17,0.08)' }}>
        <span
          aria-hidden="true"
          style={{ width: 40, height: 40, borderRadius: 40, background: colors.ink, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <AccentDot size={14} />
        </span>
        <Text as="h1" font="label1">Sol</Text>
        <Text font="legal" color="fgMuted">{`Texts about ${her} · AI companion`}</Text>
      </VStack>

      <VStack as="ol" aria-label="Messages" gap={1} paddingX={2} paddingY={2} style={{ flex: 1, listStyle: 'none', margin: 0 }}>
        {msgs.map((m, i) => (
          <li key={m.id} style={{ display: 'flex', flexDirection: 'column' }}>
            {(i === 0 || msgs[i - 1].day !== m.day) && (
              <Text font="legal" color="fgMuted" textAlign="center" style={{ margin: '8px 0' }}>{dayWords(m.day)}</Text>
            )}
            <span className="sr-only">{m.from === 'sol' ? 'Sol:' : `${name}:`}</span>
            <span
              style={{
                alignSelf: m.from === 'sol' ? 'flex-start' : 'flex-end',
                maxWidth: '78%',
                padding: '9px 13px',
                borderRadius: 20,
                borderBottomLeftRadius: m.from === 'sol' ? 6 : 20,
                borderBottomRightRadius: m.from === 'sol' ? 20 : 6,
                background: m.from === 'sol' ? 'rgb(236,235,233)' : colors.ink,
                color: m.from === 'sol' ? colors.ink : colors.paper,
                fontFamily: fonts.sans,
                fontSize: 16,
                lineHeight: 1.35,
              }}
            >
              {m.text}
            </span>
          </li>
        ))}
        <div ref={endRef} />
      </VStack>

      {canReply ? (
        <HStack
          as="form"
          gap={1}
          alignItems="center"
          paddingX={2}
          paddingY={1.5}
          style={{ borderTop: '1px solid rgba(17,17,17,0.08)', position: 'sticky', bottom: 0, background: colors.paper }}
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <label htmlFor="sms-reply" className="sr-only">{`Text message to Sol`}</label>
          <input
            id="sms-reply"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={280}
            placeholder="Text message"
            style={{
              flex: 1,
              fontFamily: fonts.sans,
              fontSize: 16,
              padding: '10px 14px',
              borderRadius: 22,
              border: '1px solid rgba(17,17,17,0.2)',
              background: colors.paper,
              color: colors.ink,
            }}
          />
          <button
            type="submit"
            aria-label="Send"
            disabled={!draft.trim()}
            style={{
              width: 40,
              height: 40,
              borderRadius: 40,
              border: 'none',
              background: draft.trim() ? colors.accent : 'rgb(220,219,217)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: draft.trim() ? 'pointer' : 'default',
            }}
          >
            <Icon name="arrowUp" size="s" color="fg" />
          </button>
        </HStack>
      ) : (
        !view.canReport && (
          <Text font="label2" color="fgMuted" textAlign="center" style={{ padding: 16 }}>
            {`${her} hasn't turned on notes from you, so replies aren't passed on.`}
          </Text>
        )
      )}
    </div>
  );
}
