// Topic detail: bottom sheet inside the phone frame. The full chart with plain-word labels,
// then each check-in where it came up with her exact words, and the doctor-notes toggle.
import { VStack } from '@coinbase/cds-web/layout';
import { Tray } from '@coinbase/cds-web/overlays/tray/Tray';
import { Text } from '@coinbase/cds-web/typography/Text';
import { useReducedMotion } from 'framer-motion';
import { Serif } from '../brand/Serif';
import { colors } from '../brand/tokens';
import type { CheckIn } from '../data/types';
import { moments, series, shortDate, summaryLine, trendLabel, type TrendCode } from '../lib/trends';
import { NotesToggle } from './NotesToggle';
import { WeekAxis, WeekChart } from './WeekChart';

const channelWords: Record<CheckIn['channel'], string> = { voice: 'Voice call', text: 'Text', app: 'In the app' };
const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

export function TopicDrawer({
  code,
  checkIns,
  by,
  onToggle,
  onClose,
}: {
  code: TrendCode;
  checkIns: CheckIn[];
  by: 'sol' | 'you' | null;
  onToggle: () => void;
  onClose: () => void;
}) {
  const reduce = useReducedMotion();
  const list = moments(checkIns, code);
  const weeks = checkIns.map((c) => shortDate(c.date));

  return (
    <Tray
      title={trendLabel[code]}
      onCloseComplete={onClose}
      reduceMotion={reduce ?? false}
      showHandleBar
      verticalDrawerPercentageOfView="70%"
      styles={{
        container: {
          maxWidth: 390,
          marginLeft: 'auto',
          marginRight: 'auto',
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
        },
      }}
    >
      <VStack gap={3} paddingBottom={3}>
        <Text font="body" color="fgMuted">{summaryLine(checkIns, code)}</Text>

        <VStack gap={0.5}>
          <WeekChart
            title={`${trendLabel[code]}: how much it bothered you, week by week`}
            lines={[{ id: code, label: trendLabel[code], data: series(checkIns, code), color: colors.accentDeep }]}
            height={140}
          />
          <WeekAxis weeks={weeks} />
        </VStack>

        <NotesToggle code={code} by={by} onToggle={onToggle} />

        <VStack gap={2}>
          <Text as="h3" font="headline">
            {list.length === 0
              ? "This hasn't come up yet."
              : list.every((m) => m.phrases.length > 0)
                ? 'What you said'
                : 'Each time it came up'}
          </Text>
          {list.map((m) => (
            <VStack key={m.date} gap={1}>
              <Text font="label2" color="fgMuted">
                {longDate(m.date)} · {channelWords[m.channel]}
              </Text>
              {m.phrases.map((p) => (
                <div key={p} style={{ borderLeft: `3px solid ${colors.accent}`, paddingLeft: 12 }}>
                  <Serif font="title3" italic>“{p}”</Serif>
                </div>
              ))}
              {m.tapped && <Text font="body">You rated it: {m.tapped}.</Text>}
              {m.notAnIssue && <Text font="label2" color="fgMuted">Not an issue that week.</Text>}
            </VStack>
          ))}
        </VStack>
      </VStack>
    </Tray>
  );
}
