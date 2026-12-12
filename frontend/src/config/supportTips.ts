// ============================================================================
// SUPPORT IDEAS for her circle. Practical, everyday help; no medical advice.
// [needs clinician check] for the "Learn" text. Tips: team to review the wording.
// Supporters only see ideas for areas she has chosen to share (see lib/supportView.ts).
// ============================================================================

/** Plain areas a supporter can know about. Sex, vaginal and bladder topics are never shared. */
export type SupportArea = 'sleep' | 'energy' | 'mood' | 'body';

export const areaWord: Record<SupportArea, string> = {
  sleep: 'sleep',
  energy: 'energy',
  mood: 'mood',
  body: 'how her body feels',
};

export const tipsByArea: Record<SupportArea, string[]> = {
  sleep: [
    'Offer to take the early morning one day so she can sleep in.',
    'Ask if a cooler bedroom would help on warm nights, like a fan or a lighter blanket.',
  ],
  energy: [
    'Keep plans simple this week, and check with her before adding new ones.',
    'Pick up one chore without being asked.',
  ],
  mood: ['Give her some time to herself, no explanation needed.', 'Let small things slide this week.'],
  body: ['Offer a walk together, at her pace.'],
};

/** When nothing stands out. */
export const generalTips = [
  'Ask how her week is going, and just listen.',
  'Take one regular chore off her list this week, without being asked.',
];

export const conversationStarters = [
  'What would make this week easier?',
  'Is there one thing I could take off your plate?',
  'Do you want company tonight, or some quiet time?',
];

/** [needs clinician check] General education only; never about her specifically. */
export const learnCard = {
  title: 'Midlife changes, in short',
  body: 'In their 40s, many women notice changes in sleep, body temperature, mood and focus. They can come and go for a few years. Feeling supported at home makes a real difference.',
};
