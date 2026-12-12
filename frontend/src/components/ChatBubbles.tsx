// Conversation bubbles shared by the live check-in and Check-in detail.
// Sol: outlined, DM Sans, muted, left. Maya: white, Newsreader serif, right.
import type { ReactNode } from 'react';
import { Text } from '@coinbase/cds-web/typography/Text';
import { m, useReducedMotion } from 'framer-motion';
import { Serif } from '../brand/Serif';
import { colors, fonts } from '../brand/tokens';
import { FadeIn } from './FadeIn';

/** appear: fade in when added (live check-in). */
const Appear = ({ on, delay = 0, children }: { on?: boolean; delay?: number; children: ReactNode }) =>
  on ? <FadeIn delay={delay}>{children}</FadeIn> : <>{children}</>;

export function SolBubble({ children, appear, delay }: { children: ReactNode; appear?: boolean; delay?: number }) {
  return (
    <li style={{ alignSelf: 'flex-start', maxWidth: '82%' }}>
      <span className="sr-only">Sol: </span>
      <Appear on={appear} delay={delay}>
      <div style={{ border: '1px solid rgba(17,17,17,0.1)', borderRadius: '18px 18px 18px 6px', padding: '8px 12px' }}>
        <Text font="label2" color="fgMuted" style={{ fontFamily: fonts.sans, fontSize: 14, fontWeight: 400, lineHeight: 1.4 }}>
          {children}
        </Text>
      </div>
      </Appear>
    </li>
  );
}

export function HerBubble({ children, note, appear }: { children: ReactNode; note?: string; appear?: boolean }) {
  return (
    <li style={{ alignSelf: 'flex-end', maxWidth: '86%' }}>
      <span className="sr-only">{'You: '}</span>
      <Appear on={appear}>
      <div style={{ background: colors.paper, borderRadius: '20px 20px 6px 20px', padding: '10px 14px' }}>
        <Serif font="body">{children}</Serif>
        {note && (
          <Text font="legal" color="fgMuted" style={{ display: 'block', marginTop: 2 }}>
            {note}
          </Text>
        )}
      </div>
      </Appear>
    </li>
  );
}

/** Someone is about to say something: three soft dots. */
export function PendingBubble({ side, label }: { side: 'sol' | 'her'; label: string }) {
  const reduce = useReducedMotion();
  const her = side === 'her';
  return (
    <li style={{ alignSelf: her ? 'flex-end' : 'flex-start' }} aria-label={label}>
      <div
        style={{
          display: 'inline-flex',
          gap: 5,
          alignItems: 'center',
          padding: '12px 14px',
          borderRadius: her ? '20px 20px 6px 20px' : '18px 18px 18px 6px',
          background: her ? colors.paper : 'transparent',
          border: her ? 'none' : '1px solid rgba(17,17,17,0.1)',
        }}
      >
        {[0, 1, 2].map((i) => (
          <m.span
            key={i}
            aria-hidden="true"
            style={{ width: 6, height: 6, borderRadius: 6, background: her ? colors.accent : colors.muted, display: 'block' }}
            animate={reduce ? undefined : { opacity: [0.25, 1, 0.25] }}
            transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.18 }}
          />
        ))}
      </div>
    </li>
  );
}
