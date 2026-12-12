// Shape of the mock data in maya.json. The engineer's agent output should match this.
// Topic codes come from our clinician (see CLAUDE.md, Product rules). Unknown = null, never invented.

export type TopicCode = 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6';

/** Hidden 0–4 scale: 0 not at all, 1 a little, 2 some, 3 a lot, 4 extremely. */
export type Bother = 0 | 1 | 2 | 3 | 4;

/** "inferred" = the AI read it from her words. "tapped" = she used the fallback scale. */
export type Source = 'inferred' | 'tapped';

export type Topic = {
  /** true = she mentioned it, false = she said it wasn't a problem, null = not discussed */
  present: boolean | null;
  bother: Bother | null;
  bother_source: Source | null;
  /** Short plain-language details, e.g. "night sweats" */
  specifics: string[];
  /** Exact phrases from her_words this came from. Never reworded. */
  evidence: string[];
};

/** Parts of her life a change got in the way of (for D1). */
export type ImpactArea = 'work' | 'family' | 'social' | 'exercise' | 'home';

export type CheckIn = {
  id: string;
  date: string; // YYYY-MM-DD
  channel: 'voice' | 'text' | 'app';
  /** Call length in seconds; null for text. */
  duration_sec: number | null;
  /** Her own words: the primary record. */
  her_words: string;
  /** An exact quote from her_words. Stored, but not shown by default. */
  highlight: string | null;
  transcript: { speaker: 'agent' | 'user'; text: string }[];
  topics: Record<TopicCode, Topic>;
  /** Do symptoms come and go with her period? */
  F7: { value: 'yes' | 'no' | 'not_sure' | null; source: Source | null };
  /** How much these get in the way of daily life (0–4), with her exact words and the areas affected. */
  D1: { value: Bother | null; source: Source | null; evidence: string[]; areas: ImpactArea[] };
  period: {
    started_since_last: boolean | null;
    start_date: string | null;
    flow: 'spotting' | 'light' | 'normal' | 'heavy' | null;
  };
  context: {
    stress: Bother | null;
    sleep_hours: number | null;
    alcohol_drinks: number | null;
    caffeine_cups: number | null;
    activity: string | null;
    weight_or_eating: string | null;
  };
};

export type CareType = 'doctor' | 'dietitian' | 'gym' | 'therapist' | 'physical_therapist' | 'other';

export type CareEntry = {
  id: string;
  type: CareType;
  /** Optional, e.g. "Primary care" */
  name: string | null;
  /** Her words, e.g. "2x a week" */
  frequency: string | null;
  /** YYYY-MM */
  since: string | null;
  /** Hidden from the doctor summary */
  hidden?: boolean;
};

export type Profile = {
  id: string;
  name: string;
  birth_year: number;
  /** Optional 1–12; with it, age shows years and months. */
  birth_month?: number | null;
  period_status: 'regular' | 'irregular' | 'stopped' | 'not_sure';
  birth_control: { hormonal: boolean | null; method: string | null };
  surgery: { hysterectomy: boolean | null; ovaries_removed: boolean | null; other: string | null };
  health_history: string[];
  medications: {
    name: string;
    kind: 'medication' | 'supplement';
    dose: string | null;
    started: string | null;
    /** Where it came from: synced from her pharmacy (mock) or added by her. */
    source?: 'pharmacy' | 'you';
  }[];
  goals: string[];
  /** Her wider care: other doctors, dietitian, gym… (Payal's feedback). */
  care_team?: CareEntry[];
  /** Whether "Other care and support" goes in the doctor summary. Default true. */
  care_in_notes?: boolean;
  /** Optional, her own choice from config/profile.ts, or 'prefer_not'. null = not answered. */
  ethnicity?: string | null;
};

export type HealthHistory = {
  schema_version: string;
  note: string;
  profile: Profile;
  check_ins: CheckIn[];
};
