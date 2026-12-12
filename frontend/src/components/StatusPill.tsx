// Small pill: Connected or Live (dark), Invited or Paused (quiet).
import { Text } from '@coinbase/cds-web/typography/Text';

export function StatusPill({ word }: { word: string }) {
  const connected = word === 'Connected' || word === 'Live';
  return (
    <span
      style={{
        borderRadius: 999,
        padding: '3px 10px',
        background: connected ? 'rgb(17,17,17)' : 'rgb(244,243,241)',
        display: 'inline-flex',
        whiteSpace: 'nowrap',
        flexShrink: 0,
      }}
    >
      <Text font="label2" style={{ color: connected ? '#fff' : 'rgb(92,92,92)' }}>
        {word}
      </Text>
    </span>
  );
}
