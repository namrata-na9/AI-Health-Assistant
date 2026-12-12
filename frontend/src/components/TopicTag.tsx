// Small quiet pill for a topic name.
import { Text } from '@coinbase/cds-web/typography/Text';

export function TopicTag({ children }: { children: string }) {
  return (
    <span style={{ background: 'rgb(244,243,241)', borderRadius: 999, padding: '3px 10px', display: 'inline-flex' }}>
      <Text font="label2" color="fgMuted">{children}</Text>
    </span>
  );
}
