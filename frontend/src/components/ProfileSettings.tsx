// Profile: Notifications and Privacy & data. Toggles are saved on the device but nothing is sent yet.
// "Connect calendar", "Download my data" and "Delete my data" aren't built: tapping one opens a small
// sheet with one honest line. No tags, and nothing pretends to work.
import { useState } from 'react';
import { Switch } from '@coinbase/cds-web/controls/Switch';
import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import type { IconName } from '@coinbase/cds-common/types/IconName';
import { notifyItems, setNotify, useNotify } from '../lib/notifications';
import { OnItsWaySheet } from './Sheet';

/** A row for something not built yet: opens a one-line sheet. */
function LaterRow({ icon, title, line, bordered = true }: { icon: IconName; title: string; line: string; bordered?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onClick={() => setOpen(true)} background="bg" style={{ width: '100%' }} aria-haspopup="dialog">
        <HStack gap={1.5} alignItems="center" paddingY={2} width="100%" borderedTop={bordered}>
          <Icon name={icon} size="s" color="fg" />
          <Text font="headline" style={{ flex: 1, textAlign: 'left' }}>{title}</Text>
          <Icon name="caretRight" size="s" color="fgMuted" />
        </HStack>
      </Pressable>
      {open && <OnItsWaySheet title={title} line={line} onClose={() => setOpen(false)} />}
    </>
  );
}

export function Notifications() {
  const on = useNotify();
  return (
    <VStack as="section" aria-labelledby="notify-title" background="bg" borderRadius={600} paddingX={3} paddingY={2}>
      <Text as="h2" font="title3" id="notify-title" style={{ paddingBottom: 4 }}>Notifications</Text>
      {notifyItems.map((n) => (
        <VStack key={n.key} borderedTop gap={0}>
          <HStack justifyContent="space-between" alignItems="center" gap={2} paddingY={1}>
            <VStack gap={0}>
              <Text font="headline" id={`notify-${n.key}`}>{n.label}</Text>
              <Text font="label2" color="fgMuted">{n.description}</Text>
            </VStack>
            <span className="switch-std">
              <Switch checked={on[n.key]} onChange={() => setNotify(n.key, !on[n.key])} aria-labelledby={`notify-${n.key}`} />
            </span>
          </HStack>
          {n.key === 'appointments' && (
            <LaterRow bordered={false} icon="calendar" title="Connect calendar" line="Calendar sync is on its way. Nothing is connected yet." />
          )}
        </VStack>
      ))}
    </VStack>
  );
}

export function PrivacyData() {
  return (
    <VStack as="section" aria-labelledby="privacy-title" background="bg" borderRadius={600} paddingX={3} paddingY={2}>
      <Text as="h2" font="title3" id="privacy-title" style={{ paddingBottom: 4 }}>Privacy & data</Text>
      <Text font="label2" color="fgMuted" style={{ paddingBottom: 8 }}>Your data is yours, to take with you or erase.</Text>
      <LaterRow icon="download" title="Download my data" line="Downloading your data is on its way. Nothing has been downloaded." />
      <LaterRow icon="trashCan" title="Delete my data" line="Deleting your data from here is on its way. Nothing has been deleted." />
    </VStack>
  );
}
