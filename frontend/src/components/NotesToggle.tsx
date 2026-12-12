// "Add to notes" / "Added to notes" button, plus who picked it: "Sol suggested" or "You added".
import { Button } from '@coinbase/cds-web/buttons/Button';
import { HStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';
import { trendLabel, type TrendCode } from '../lib/trends';
import { byPhrase, byWords } from '../lib/useDoctorNotes';

export function NotesToggle({
  code,
  by,
  onToggle,
}: {
  code: TrendCode;
  by: 'sol' | 'you' | null;
  onToggle: () => void;
}) {
  const added = by !== null;
  return (
    <HStack gap={1.5} alignItems="center">
      <Button
        variant={added ? 'primary' : 'secondary'}
        compact
        startIcon={added ? 'checkmark' : 'add'}
        onClick={onToggle}
        aria-pressed={added}
        accessibilityLabel={`${trendLabel[code]}: ${added ? `added to your doctor notes, ${byPhrase[by]}. Tap to remove.` : 'add to your doctor notes.'}`}
      >
        {added ? 'Added to notes' : 'Add to notes'}
      </Button>
      {by && (
        <Text font="label2" color="fgMuted" aria-hidden="true">
          {byWords[by]}
        </Text>
      )}
    </HStack>
  );
}
