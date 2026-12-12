// Signature visual: a geometric half sun rising over a horizon line, with two thin rings.
// Clean shapes only. Rises once on load; static under reduced motion.
import { m, useReducedMotion } from 'framer-motion';
import { useId } from 'react';
import { colors } from './tokens';

export function RisingSun({ height = 104 }: { height?: number }) {
  const reduce = useReducedMotion();
  const id = useId().replace(/:/g, '');
  const horizon = 104;
  const rise = reduce ? undefined : { initial: { y: 28 }, animate: { y: 0 } };
  const fade = (delay: number) =>
    reduce ? undefined : { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.8, delay } };

  return (
    <svg viewBox="0 0 320 112" width="100%" height={height} role="presentation" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`sun-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={colors.accentSoft} />
          <stop offset="55%" stopColor={colors.accent} />
          <stop offset="100%" stopColor={colors.accentDeep} />
        </linearGradient>
        <clipPath id={`above-${id}`}>
          <rect x="0" y="0" width="320" height={horizon} />
        </clipPath>
      </defs>

      <g clipPath={`url(#above-${id})`}>
        <m.circle cx="160" cy={horizon} r="98" fill="none" stroke={colors.accent} strokeOpacity="0.18" strokeWidth="1.5" {...fade(0.5)} />
        <m.circle cx="160" cy={horizon} r="78" fill="none" stroke={colors.accent} strokeOpacity="0.35" strokeWidth="1.5" {...fade(0.35)} />
        <m.circle
          cx="160"
          cy={horizon}
          r="58"
          fill={`url(#sun-${id})`}
          {...rise}
          transition={{ duration: 1.1, ease: [0.2, 0.8, 0.2, 1] }}
        />
      </g>
      <line x1="0" y1={horizon} x2="320" y2={horizon} stroke={colors.accent} strokeOpacity="0.55" strokeWidth="1.5" />
    </svg>
  );
}
