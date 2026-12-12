// One choice in a set of choices (radio), drawn as a card. Selected = dark outline + filled dot.
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { colors } from '../brand/tokens';

export function OptionCard({
  title,
  description,
  selected,
  onSelect,
}: {
  title: string;
  description?: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      background="bg"
      borderRadius={400}
      style={{
        boxShadow: `inset 0 0 0 ${selected ? 2 : 1}px ${selected ? colors.ink : 'rgba(17,17,17,0.15)'}`,
        transition: 'box-shadow 150ms ease',
      }}
    >
      <HStack gap={1.5} alignItems="flex-start" padding={2} width="100%">
        <span
          aria-hidden="true"
          style={{
            marginTop: 3,
            width: 18,
            height: 18,
            borderRadius: 18,
            flexShrink: 0,
            boxSizing: 'border-box',
            border: `2px solid ${selected ? colors.ink : 'rgba(17,17,17,0.35)'}`,
            background: selected ? `radial-gradient(${colors.ink} 0 4px, transparent 5px)` : 'transparent',
          }}
        />
        <VStack gap={0.5} alignItems="flex-start">
          <Text font="headline">{title}</Text>
          {description && <Text font="label2" color="fgMuted">{description}</Text>}
        </VStack>
      </HStack>
    </Pressable>
  );
}
