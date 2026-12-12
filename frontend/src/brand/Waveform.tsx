// Voice motif: a small row of rounded sound-wave bars ("talk to us").
// Bars ripple gently a couple of times on load, then rest. Static under reduced motion.
import { m, useReducedMotion } from 'framer-motion';

const heights = [6, 12, 18, 12, 16, 8];

export function Waveform({ color = 'currentColor' }: { color?: string }) {
  const reduce = useReducedMotion();
  return (
    <span aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, height: 18 }}>
      {heights.map((h, i) => (
        <m.span
          key={i}
          style={{ width: 3, height: h, borderRadius: 2, background: color, display: 'block', transformOrigin: 'center' }}
          initial={reduce ? undefined : { scaleY: 0.3 }}
          animate={reduce ? undefined : { scaleY: [0.3, 1, 0.55, 1] }}
          transition={{ duration: 1.4, delay: 0.3 + i * 0.07, ease: 'easeInOut' }}
        />
      ))}
    </span>
  );
}
