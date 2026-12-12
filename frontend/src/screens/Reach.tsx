// Profile → "How Sol reaches you". One row per channel with its status; her preferred channel
// (only working ones) and her check-in day and time. Channels that aren't built yet show no tag and
// open a one-line sheet when tapped (Slack's offers a preview); they are never shown as
// working: Slack opens a clearly labeled preview, email does nothing.
import { useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Label } from '../brand/Label';
import { colors, fonts } from '../brand/tokens';
import { OptionCard } from '../components/OptionCard';
import { OnItsWaySheet } from '../components/Sheet';
import { StatusPill } from '../components/StatusPill';
import { dayNames, hourWords, isWorking, reachChannels, scheduleWords, setReach, useReach, type ReachChannel } from '../lib/reach';

const HOURS = Array.from({ length: 15 }, (_, i) => i + 7); // 7am … 9pm

function ChannelIcon({ name, muted }: { name: (typeof reachChannels)[number]['icon']; muted: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: 40,
        height: 40,
        borderRadius: 40,
        flexShrink: 0,
        border: '1px solid rgba(17,17,17,0.14)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: muted ? 0.55 : 1,
      }}
    >
      <Icon name={name} size="s" color="fg" />
    </span>
  );
}

export function Reach({ onBack, onSlackPreview }: { onBack: () => void; onSlackPreview: () => void }) {
  const reach = useReach();
  const [editing, setEditing] = useState(false);
  const [later, setLater] = useState<ReachChannel | null>(null);
  const [day, setDay] = useState(reach.day);
  const [hour, setHour] = useState(reach.hour);

  const startEdit = () => {
    setDay(reach.day);
    setHour(reach.hour);
    setEditing(true);
  };

  return (
    <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
      <VStack gap={2}>
        <HStack gap={1.5} alignItems="center">
          <IconButton name="backArrow" accessibilityLabel="Back" variant="secondary" onClick={onBack} />
          <Text as="h1" font="headline">How Sol reaches you</Text>
        </HStack>
        <Text font="body" color="fgMuted">Check in wherever is easiest. You can change this anytime.</Text>
      </VStack>

      {/* Channels */}
      <VStack as="section" aria-labelledby="reach-channels" background="bg" borderRadius={600} paddingX={3} paddingY={1}>
        <h2 id="reach-channels" className="sr-only">Channels</h2>
        {reachChannels.map((c, i) => {
          const soon = c.status === 'later';
          const row = (
            <HStack gap={1.5} alignItems="center" paddingY={2} width="100%" borderedTop={i > 0}>
              <ChannelIcon name={c.icon} muted={soon} />
              <VStack gap={0} flexGrow={1} alignItems="flex-start">
                <Text font="headline" color={soon ? 'fgMuted' : 'fg'}>{c.name}</Text>
                <Text font="label2" color="fgMuted">{c.description}</Text>
                {c.id === 'phone' && !editing && (
                  <HStack gap={1} alignItems="center" paddingTop={0.5}>
                    <Text font="label1">{scheduleWords(reach)}</Text>
                    <button type="button" onClick={startEdit} className="link-button" aria-label={`Edit check-in time, now ${scheduleWords(reach)}`}>
                      Edit
                    </button>
                  </HStack>
                )}
              </VStack>
              {!soon && <StatusPill word={c.status} />}
              {soon && <Icon name="caretRight" size="s" color="fgMuted" />}
            </HStack>
          );
          return (
            <div key={c.id}>
              {soon ? (
                <Pressable onClick={() => setLater(c.id)} background="bg" style={{ width: '100%' }} aria-haspopup="dialog" aria-label={`${c.name}. ${c.description}`}>
                  {row}
                </Pressable>
              ) : (
                row
              )}
              {c.id === 'phone' && editing && (
                <VStack gap={2} paddingBottom={2}>
                  <VStack gap={1}>
                    <Text font="label1" as="p" id="reach-day">Day</Text>
                    <HStack gap={0.5} flexWrap="wrap" role="radiogroup" aria-labelledby="reach-day">
                      {dayNames.map((d, n) => (
                        <button
                          key={d}
                          type="button"
                          role="radio"
                          aria-checked={day === n}
                          aria-label={d}
                          onClick={() => setDay(n)}
                          className="day-chip"
                          data-on={day === n}
                        >
                          {d.slice(0, 3)}
                        </button>
                      ))}
                    </HStack>
                  </VStack>
                  <VStack gap={1}>
                    <label htmlFor="reach-hour"><Text font="label1">Time</Text></label>
                    <select
                      id="reach-hour"
                      value={hour}
                      onChange={(e) => setHour(Number(e.target.value))}
                      style={{
                        fontFamily: fonts.sans,
                        fontSize: 16,
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: '1px solid rgba(17,17,17,0.2)',
                        background: colors.paper,
                        color: colors.ink,
                      }}
                    >
                      {HOURS.map((h) => (
                        <option key={h} value={h}>{hourWords(h)}</option>
                      ))}
                    </select>
                  </VStack>
                  <HStack gap={1}>
                    <Button
                      variant="primary"
                      compact
                      onClick={() => {
                        setReach({ day, hour });
                        setEditing(false);
                      }}
                    >
                      Save
                    </Button>
                    <Button variant="secondary" compact onClick={() => setEditing(false)}>Cancel</Button>
                  </HStack>
                </VStack>
              )}
            </div>
          );
        })}
      </VStack>

      {/* Preferred channel: working channels only */}
      <VStack as="section" aria-labelledby="reach-pref" gap={1.5}>
        <VStack gap={0.5}>
          <Label dot>Your check-ins</Label>
          <Text as="h2" font="title3" id="reach-pref">How should Sol check in?</Text>
          <Text font="label2" color="fgMuted">{`I'll reach you here ${scheduleWords(reach).replace('s,', 's at')}. "Remind me tomorrow" uses it too.`}</Text>
        </VStack>
        <VStack gap={1} role="radiogroup" aria-labelledby="reach-pref">
          {reachChannels
            .filter((c) => isWorking(c.id))
            .map((c) => (
              <OptionCard
                key={c.id}
                title={c.name}
                description={c.id === 'phone' ? 'I call, you talk.' : 'I message, you reply when it suits you.'}
                selected={reach.preferred === c.id}
                onSelect={() => setReach({ preferred: c.id as ReachChannel })}
              />
            ))}
        </VStack>
        <Text font="label2" color="fgMuted">Slack and email aren't ready yet.</Text>
      </VStack>
      {later === 'slack' && (
        <OnItsWaySheet title="Slack" line="Slack check-ins are on their way." onClose={() => setLater(null)}>
          <Button
            variant="primary"
            block
            onClick={() => {
              setLater(null);
              onSlackPreview();
            }}
          >
            See a preview
          </Button>
        </OnItsWaySheet>
      )}
      {later === 'email' && <OnItsWaySheet title="Email" line="Email check-ins are on their way." onClose={() => setLater(null)} />}
    </VStack>
  );
}
