// Shapes returned by Snehal's voice backend (branch mvp_1, backend/voice_schemas.py and
// backend/conversations.py). Only what our front-end reads. Their output, not ours:
// voiceAdapter.ts converts it into our CheckIn.

export type VoiceTurn = {
  id: string;
  /** Her words for this turn; "" for Sol's opening. */
  text: string;
  source: 'intro' | 'typed' | 'reviewed_transcript';
  /** Sol's reply to this turn (always one question). */
  reply: string;
  kind: 'ordinary' | 'urgent' | 'restricted';
  /** Where the conversation is (branch sol-conversation-flow): question, break_offer, anything_else, closing, safety. */
  step?: string;
  /** True on Sol's closing line: the conversation is over. */
  ends?: boolean;
};

export type VoiceCategory =
  | 'symptom'
  | 'cycle'
  | 'sleep'
  | 'mood'
  | 'cognition'
  | 'treatment'
  | 'daily_activity'
  | 'work'
  | 'relationships'
  | 'support';

export type VoiceObservation = {
  category: VoiceCategory;
  /** Free text, e.g. "night sweats" */
  label: string;
  presence: 'present' | 'absent' | 'unknown';
  timing: 'current' | 'historical' | 'unknown';
  frequency: string | null;
  /** Only set when she says a number; scale in severity_scale, e.g. "0-10". */
  severity: number | null;
  severity_scale: string | null;
  duration: string | null;
  onset: string | null;
  details: string | null;
  /** Exact quote from the turn named by turn_id (checked by their backend). */
  evidence: string | null;
  turn_id: string | null;
  /** 0–4 rating their backend inferred from her words (branch sol-conversation-flow); null if unclear. */
  bother?: number | null;
};

/** A check-in row: GET/POST /api/v1/conversations/... and /finish. */
export type VoiceCheckin = {
  id: string;
  created_at: string;
  state: 'active' | 'review' | 'confirmed';
  version: number;
  turns: VoiceTurn[];
  /** Filled by /finish. */
  observations?: VoiceObservation[];
};
