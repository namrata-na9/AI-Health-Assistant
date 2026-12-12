// The live check-in runs on one of two engines with the same shape:
// - live: Snehal's backend through our dev bridge (services/voice.ts) and the real microphone
// - replay: one recorded live session (data/recorded-session.json) played back with realistic
//   timing. The on-stage backup: no network, no microphone, same screens.
// The mode is a hidden demo switch, remembered in this browser. Live falls back to replay
// when the backend can't be reached.
import { startRecording, type Recording, type RecordOptions } from '../lib/recorder';
import recorded from '../data/recorded-session.json';
import * as live from './voice';
import type { VoiceCheckin } from './voiceTypes';

export type VoiceMode = 'live' | 'replay';

const MODE_KEY = 'sol.voiceMode.v1';
export const getVoiceMode = (): VoiceMode => (localStorage.getItem(MODE_KEY) === 'replay' ? 'replay' : 'live');
export const setVoiceMode = (mode: VoiceMode) => localStorage.setItem(MODE_KEY, mode);

export type Engine = {
  mode: VoiceMode;
  start: () => Promise<VoiceCheckin>;
  record: (onLevel: (level: number) => void, options?: RecordOptions) => Promise<Recording>;
  transcribe: (audio: Blob) => Promise<{ text: string }>;
  sendTurn: (id: string, text: string, spoken: boolean) => Promise<VoiceCheckin>;
  finish: (id: string) => Promise<VoiceCheckin>;
  /** Sol's reply as audio: streamed PCM (live, Cartesia) or a WAV file. */
  speech: (id: string, turnId: string, signal?: AbortSignal) => Promise<Response>;
  /** Save the reviewed draft to her backend's health history (replay: nothing to save). */
  confirm: (id: string, version: number, observations: unknown[]) => Promise<unknown>;
  /** Throw the draft away (after Undo). */
  discard: (id: string) => Promise<void>;
  /** Replay only: are there recorded lines left to "hear"? */
  hasMore: () => boolean;
};

export const liveEngine: Engine = {
  mode: 'live',
  start: live.startConversation,
  record: startRecording,
  transcribe: live.transcribe,
  sendTurn: live.sendTurn,
  finish: live.finishConversation,
  speech: live.replySpeech,
  confirm: live.confirmDraft,
  discard: live.discardDraft,
  hasMore: () => true,
};

type RecordedSession = VoiceCheckin & {
  _note: string;
  /** What she said to end it, e.g. "That's all for today." */
  finish_phrase: string;
  /** How long she spoke for each line, in ms. */
  listen_ms: number[];
  /** Sol's spoken replies were saved as public/replay/sol-<turn index>.wav (any missing one is skipped) */
  has_audio: boolean;
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function replayEngine(): Engine {
  const session = recorded as unknown as RecordedSession;
  const all = session.turns; // [0] is Sol's opening
  const lines = [...all.slice(1).map((t) => t.text), session.finish_phrase];
  const createdAt = new Date().toISOString(); // shows as today's check-in
  let heard = 0; // lines "heard" so far
  let sent = 0; // her turns sent so far

  const upTo = (n: number): VoiceCheckin => ({
    id: session.id,
    created_at: createdAt,
    state: 'active',
    version: n + 1,
    turns: all.slice(0, n + 1),
  });

  return {
    mode: 'replay',
    hasMore: () => heard < lines.length,
    start: async () => {
      await wait(900);
      return upTo(0);
    },
    // Pretend to listen while she "speaks" the next recorded line; the bars still move.
    record: async (onLevel) => {
      const i = heard;
      let resolve!: (b: Blob | null) => void;
      const done = new Promise<Blob | null>((r) => (resolve = r));
      if (i >= lines.length) {
        resolve(null);
        return { stop: () => {}, cancel: () => {}, done };
      }
      const ms = session.listen_ms[i] ?? 1200 + lines[i].split(/\s+/).length * 330;
      const t0 = performance.now();
      let frame = 0;
      let over = false;
      const tick = () => {
        const t = (performance.now() - t0) / 1000;
        onLevel(t < 0.5 ? 0 : 0.02 + 0.05 * Math.abs(Math.sin(t * 6.3) * Math.sin(t * 2.1)));
        frame = requestAnimationFrame(tick);
      };
      const end = (keep: boolean) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        onLevel(0);
        if (keep) heard = i + 1;
        resolve(keep ? new Blob(['replay'], { type: 'audio/webm' }) : null);
      };
      const timer = setTimeout(() => end(true), ms + 900); // + the pause that ends her turn
      frame = requestAnimationFrame(tick);
      return { stop: () => end(true), cancel: () => end(false), done };
    },
    transcribe: async () => {
      await wait(700);
      return { text: lines[heard - 1] ?? '' };
    },
    sendTurn: async () => {
      await wait(1300);
      sent = Math.min(sent + 1, all.length - 1);
      return upTo(sent);
    },
    finish: async () => {
      await wait(1800);
      const { _note, finish_phrase, listen_ms, has_audio, ...done } = session;
      void [_note, finish_phrase, listen_ms, has_audio];
      return { ...done, created_at: createdAt, turns: all.slice(0, sent + 1) };
    },
    confirm: async () => undefined,
    discard: async () => undefined,
    speech: async (_id, turnId) => {
      const index = all.findIndex((t) => t.id === turnId);
      if (!session.has_audio || index < 0) throw new Error('No recorded audio');
      const res = await fetch(`${import.meta.env.BASE_URL}replay/sol-${index}.wav`);
      if (!res.ok || !res.headers.get('content-type')?.includes('audio')) throw new Error('No recorded audio');
      return res;
    },
  };
}
