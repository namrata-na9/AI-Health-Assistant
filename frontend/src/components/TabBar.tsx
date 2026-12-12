import { Icon } from '@coinbase/cds-web/icons/Icon';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import type { IconName } from '@coinbase/cds-common/types/IconName';
import { pendingReports, useCircle } from '../services/partner';

/** Space screens leave at the bottom so the floating tab bar never covers content. */
export const TAB_BAR_SPACE = 112;

export type Tab = 'home' | 'trends' | 'checkins' | 'profile';

const tabs: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'trends', label: 'Trends', icon: 'chartLine' },
  { id: 'checkins', label: 'Check-ins', icon: 'chatBubble' },
  { id: 'profile', label: 'Profile', icon: 'profile' },
];

export function TabBar({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  // Small dot on Profile while something from her circle waits for review
  const toReview = pendingReports(useCircle()).length;
  return (
    <nav
      aria-label="Main"
      style={{
        position: 'fixed',
        bottom: 0,
        left: '50%',
        transform: 'translateX(-50%)',
        width: '100%',
        maxWidth: 390,
        padding: '0 16px 16px',
        zIndex: 10,
      }}
    >
      <HStack
        background="bg"
        borderRadius={1000}
        padding={0.5}
        justifyContent="space-between"
        elevation={1}
      >
        {tabs.map((t) => {
          const isActive = t.id === active;
          return (
            <Pressable
              key={t.id}
              aria-current={isActive ? 'page' : undefined}
              aria-label={t.id === 'profile' && toReview ? `${t.label}, ${toReview} to review` : undefined}
              background={isActive ? 'bgAlternate' : 'bg'}
              borderRadius={1000}
              onClick={() => onChange(t.id)}
              style={{ flex: 1 }}
            >
              <VStack alignItems="center" gap={0.5} paddingY={1} width="100%">
                <span style={{ position: 'relative', display: 'inline-flex' }}>
                  <Icon name={t.icon} size="s" active={isActive} color={isActive ? 'fg' : 'fgMuted'} />
                  {t.id === 'profile' && toReview > 0 && (
                    <span
                      aria-hidden="true"
                      style={{ position: 'absolute', top: -2, right: -5, width: 8, height: 8, borderRadius: 8, background: '#FF6A1A' }}
                    />
                  )}
                </span>
                <Text font="label1" color={isActive ? 'fg' : 'fgMuted'}>
                  {t.label}
                </Text>
              </VStack>
            </Pressable>
          );
        })}
      </HStack>
    </nav>
  );
}
