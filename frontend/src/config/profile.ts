// "About you" options on her Profile. Optional, her choice; never inferred.
// Ethnicity: one optional choice. Shown to her doctor only on the summary she prints.

export const ethnicityNote = 'Midlife changes can show up differently across backgrounds. This helps your doctor see the full picture.';

export const ethnicityOptions = [
  'Asian',
  'Black or African American',
  'Hispanic or Latina',
  'Middle Eastern or North African',
  'Native American or Alaska Native',
  'Native Hawaiian or Pacific Islander',
  'White',
  'More than one',
  'Another background',
];

export const PREFER_NOT = 'prefer_not';
export const NOT_SHARED = 'Not shared';

export const ethnicityWords = (v: string | null | undefined) =>
  v === PREFER_NOT ? 'Prefer not to say' : v ? v : NOT_SHARED;
