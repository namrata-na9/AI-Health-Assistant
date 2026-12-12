// Periods: one circle per check-in week. Filled orange = a period started, outline = no period,
// faded = it didn't come up. Above it, the days between her last two periods.
import { VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { Serif } from '../brand/Serif';
import { colors } from '../brand/tokens';
import type { CheckIn } from '../data/types';
import { periodSummary, periodWeeks, shortDate } from '../lib/trends';

const SIZE = 22;

export function PeriodsCard({ checkIns }: { checkIns: CheckIn[] }) {
  const weeks = periodWeeks(checkIns);
  const { lastGap, usualGap, list } = periodSummary(checkIns);

  // Day number only, with the month when it changes ("Oct 2", "9", "16" … "Nov 6")
  const labels = weeks.map((w, i) => {
    const d = new Date(`${w.date}T12:00:00`);
    const prev = i > 0 ? new Date(`${weeks[i - 1].date}T12:00:00`) : null;
    return !prev || prev.getMonth() !== d.getMonth() ? shortDate(w.date) : String(d.getDate());
  });

  const describe = (w: (typeof weeks)[number]) =>
    w.started ? `period started${w.startDate ? ` ${shortDate(w.startDate)}` : ''}` : w.started === false ? 'no period' : "didn't come up";

  return (
    <VStack as="section" aria-label="Periods" background="bg" borderRadius={600} padding={3} gap={3}>
      <Text as="h2" font="title3">Periods</Text>

      {lastGap !== null && (
        <VStack gap={0}>
          <Serif font="display3">{`${lastGap} days`}</Serif>
          <Text font="body" color="fgMuted">between your last two periods.</Text>
          {usualGap !== null && <Text font="body" color="fgMuted">{`Usually around ${usualGap} days for you.`}</Text>}
        </VStack>
      )}

      <VStack gap={1}>
        <ol
          aria-label="Each check-in week"
          style={{ display: 'grid', gridTemplateColumns: `repeat(${weeks.length}, 1fr)`, listStyle: 'none', margin: 0, padding: 0 }}
        >
          {weeks.map((w, i) => (
            <li
              key={w.date}
              aria-label={`Week of ${shortDate(w.date)}: ${describe(w)}`}
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: SIZE,
                  height: SIZE,
                  borderRadius: SIZE,
                  boxSizing: 'border-box',
                  background: w.started ? colors.accent : w.started === null ? 'rgba(17,17,17,0.06)' : 'transparent',
                  border: w.started === false ? '1.5px solid rgba(17,17,17,0.35)' : 'none',
                }}
              />
              <span aria-hidden="true" style={{ fontSize: 11, color: colors.muted, whiteSpace: 'nowrap' }}>
                {labels[i]}
              </span>
            </li>
          ))}
        </ol>
        <Text font="label2" color="fgMuted">Orange: a period started. Faded: it didn't come up.</Text>
      </VStack>

      {list.length > 0 && (
        <VStack gap={0.5}>
          {list.map((p) => (
            <Text key={p.date} font="body">
              Started {shortDate(p.date)}
              {p.flowNote ? ` · ${p.flowNote}` : ''}
            </Text>
          ))}
        </VStack>
      )}
    </VStack>
  );
}
