// Demo only: put every phone back to a fresh load (Maya's mock data, the starting circle with
// Sam's one pending note). Clears what this browser saved: live check-ins, deleted check-ins,
// doctor-notes choices, circle changes, how Sol reaches her, profile edits and notifications. The live/replay voice switch is kept.
import { STORAGE_KEY as NOTES_KEY } from './doctorNotes';
import { clearLiveCheckIns } from './liveCheckIns';
import { STORAGE_KEY as NOTIFY_KEY } from './notifications';
import { STORAGE_KEY as PROFILE_KEY } from './profileEdits';
import { STORAGE_KEY as REACH_KEY } from './reach';
import { resetCircle } from '../services/partner';

export function resetDemo() {
  clearLiveCheckIns();
  resetCircle();
  try {
    window.localStorage.removeItem(NOTES_KEY);
    window.localStorage.removeItem(REACH_KEY);
    window.localStorage.removeItem(PROFILE_KEY);
    window.localStorage.removeItem(NOTIFY_KEY);
  } catch {
    // ignore
  }
  window.location.replace('#/home');
  window.location.reload();
}
