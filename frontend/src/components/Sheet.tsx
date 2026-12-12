// Bottom sheet inside the phone frame: a title, content and a close button. Escape or a tap on
// the dim backdrop closes it; focus moves into the sheet and back to what opened it on close.
// Motion is a short slide up, off under reduced motion (index.css).
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { VStack } from '@coinbase/cds-web/layout';
import { Text } from '@coinbase/cds-web/typography/Text';

export function Sheet({ title, onClose, children, closeLabel = 'Close' }: { title: string; onClose: () => void; children?: ReactNode; closeLabel?: string }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [onClose]);

  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div ref={ref} className="sheet" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <span className="sheet-grip" aria-hidden="true" />
        <VStack gap={2}>
          <Text as="h2" font="title3" id={id}>{title}</Text>
          {children}
          <Button variant="secondary" block onClick={onClose}>{closeLabel}</Button>
        </VStack>
      </div>
    </div>,
    document.getElementById('sheet-root') ?? document.body,
  );
}

/** A sheet for something that isn't built yet: one honest line, nothing pretends to work. */
export function OnItsWaySheet({ title, line, onClose, children }: { title: string; line: string; onClose: () => void; children?: ReactNode }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <Text font="body" color="fgMuted">{line}</Text>
      {children}
    </Sheet>
  );
}
