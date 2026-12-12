// Doctor notes for the current check-ins: Sol's suggestions plus her changes.
import { useMemo } from 'react';
import type { CheckIn } from '../data/types';
import { doctorNotes, toggleDoctorNote, useDoctorNoteChoices } from './doctorNotes';
import { suggestedForDoctor } from './insight';
import type { TrendCode } from './trends';

/** Who put a topic in her notes, in words. */
export const byWords = { sol: 'Sol suggested', you: 'You added' } as const;
/** Same, for use mid-sentence. */
export const byPhrase = { sol: 'suggested by Sol', you: 'added by you' } as const;

export function useDoctorNotes(checkIns: CheckIn[]) {
  const choices = useDoctorNoteChoices();
  const suggested = useMemo<TrendCode[]>(() => suggestedForDoctor(checkIns), [checkIns]);
  const notes = useMemo(() => doctorNotes(suggested, choices), [suggested, choices]);
  return {
    notes,
    /** "sol" | "you" if it's in her notes, null if not. */
    byOf: (code: TrendCode) => notes.find((n) => n.code === code)?.by ?? null,
    toggle: (code: TrendCode) => toggleDoctorNote(code, suggested),
  };
}
