// Small section label with an orange accent dot, e.g. "• Something we noticed".
import { HStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { colors } from './tokens';

export function AccentDot({ size = 8 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, borderRadius: size, background: colors.accent, display: 'inline-block', flexShrink: 0 }}
    />
  );
}

export function Label({ children, dot = false }: { children: string; dot?: boolean }) {
  return (
    <HStack gap={1} alignItems="center">
      {dot && <AccentDot />}
      <Text font="label2" color="fgMuted">{children}</Text>
    </HStack>
  );
}
