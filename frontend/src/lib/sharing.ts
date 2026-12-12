// Words for sharing settings, used on her side and in the supporter's view.
import type { ShareLevel, Supporter, SupporterChannel } from '../data/circleTypes';

export const levelName: Record<ShareLevel, string> = {
  dashboard: 'Share dashboard',
  overview: 'Share overview',
};

export const levelDescription: Record<ShareLevel, string> = {
  dashboard: 'They see your trends, plus ideas for how to support you.',
  overview: 'They get a simple overview of how you’ve been, plus ideas for how to support you.',
};

export const channelName: Record<SupporterChannel, string> = {
  link: 'Their link only',
  sms: 'Weekly text from Sol',
};

/** One line under each channel choice. */
export const channelDescription: Record<SupporterChannel, string> = {
  link: 'They open their link whenever they like.',
  sms: 'I also text them once a week with a short update and one idea. They add their number when they join.',
};

export const neverShared = 'Your words or your conversations with me';

/** Short form for list rows. */
export const levelShort: Record<ShareLevel, string> = { dashboard: 'Dashboard', overview: 'Overview' };

/** "Connected", "Invited", "Paused". */
export function statusWord(p: Supporter): string {
  if (p.status === 'pending') return 'Invited';
  if (p.paused) return 'Paused';
  return 'Connected';
}

export const shortDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
