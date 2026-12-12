// Serif text (Newsreader) for her own words and big headline questions.
// Uses CDS Text for sizes/colors; only the typeface changes.
import type { ComponentProps, ElementType, ReactNode } from 'react';
import { Text } from '@coinbase/cds-web/typography/Text';
import { fonts } from './tokens';

type Props = {
  children: ReactNode;
  as?: ElementType;
  font?: ComponentProps<typeof Text>['font'];
  color?: ComponentProps<typeof Text>['color'];
  italic?: boolean;
  /** Cut off after this many lines with "…". */
  numberOfLines?: number;
};

export function Serif({ children, as = 'p', font = 'title1', color, italic = false, numberOfLines }: Props) {
  return (
    <Text
      as={as}
      font={font}
      color={color}
      numberOfLines={numberOfLines}
      style={{ fontFamily: fonts.serif, fontWeight: 400, letterSpacing: '-0.01em', fontStyle: italic ? 'italic' : 'normal' }}
    >
      {children}
    </Text>
  );
}
