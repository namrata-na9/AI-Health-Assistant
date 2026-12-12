// Shared look for every screen: colors, fonts, gradients. Change them here, not in screens.
// Contrast notes: white text on `cardDarkGradient` ≥ 12:1 everywhere; black text on
// `accent` ≈ 7:1; `accentText` on white ≈ 5.5:1. White text on `accent` fails: don't use it.

export const colors = {
  ink: 'rgb(17,17,17)',
  paper: 'rgb(255,255,255)',
  page: 'rgb(244,243,241)', // warm off-white page background
  muted: 'rgb(92,92,92)',
  accent: '#FF6A1A', // warm orange: fills, dots, lines, chart strokes
  accentText: 'rgb(184,67,0)', // orange text on white
  accentSoft: '#FFB15C', // light end of the sun gradient
  accentDeep: '#D9480F', // dark end of the sun gradient
  burnt: 'rgb(92,35,8)', // dark burnt orange at the bottom of dark cards
};

export const fonts = {
  sans: "'DM Sans Variable', system-ui, -apple-system, sans-serif",
  /** Her own words and big headline questions. */
  serif: "'Newsreader Variable', Georgia, serif",
};

export const gradients = {
  /** Dark cards: black most of the way down, warming into burnt orange at the bottom. */
  cardDark: `linear-gradient(180deg, ${colors.ink} 0%, ${colors.ink} 45%, ${colors.burnt} 100%)`,
};

/** Use when an animation should be skipped. */
export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
