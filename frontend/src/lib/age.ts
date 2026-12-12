// Her age as a specific number: "44 yrs", or "44 yrs, 8 months" when she's given her birth month.
// With only a birth year, it's the years since that year (it can't know if her birthday has passed).
import type { Profile } from '../data/types';

export function ageWords(p: Pick<Profile, 'birth_year' | 'birth_month'>, today = new Date()): string {
  const m = p.birth_month;
  if (!m || m < 1 || m > 12) return `${today.getFullYear() - p.birth_year} yrs`;
  const total = (today.getFullYear() - p.birth_year) * 12 + (today.getMonth() + 1 - m);
  const years = Math.floor(total / 12);
  const months = total % 12;
  return months ? `${years} yrs, ${months} month${months > 1 ? 's' : ''}` : `${years} yrs`;
}
