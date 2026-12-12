// Calls to Snehal's voice backend, through our dev-only bridge (frontend/dev/voiceProxy.ts).
// The browser never sees keys or tokens: the bridge adds them. Works only under `npm run dev`.
import { PCM_TYPE } from '../lib/pcmPlayer';
import type { VoiceCheckin } from './voiceTypes';

/** Sol's spoken voice (text-to-speech). On: her backend streams it from Cartesia (falls back to WAV). */
export const SPEAK_REPLIES = true;

export class VoiceError extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/${path}`, init);
  } catch {
    throw new VoiceError("I can't reach the voice service. Check your connection and try again.");
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    const body = type.includes('json') ? ((await res.json()) as { error?: { message?: string } }) : null;
    if (res.status === 429) throw new VoiceError("We've hit the voice service's limit for now. Try again in a minute, or type instead.");
    throw new VoiceError(body?.error?.message ?? "Something went wrong with the voice service. Try again.");
  }
  return (type.includes('json') ? res.json() : res.blob()) as Promise<T>;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export type VoiceStatus = { ready: boolean; reason: string | null };

/** Is the bridge configured and her backend up? Never throws. */
export async function voiceStatus(): Promise<VoiceStatus> {
  try {
    const res = await fetch('/api/sol/status');
    if (!res.ok || !res.headers.get('content-type')?.includes('json'))
      return { ready: false, reason: 'Live voice only runs from the dev server (npm run dev).' };
    const s = (await res.json()) as { configured: boolean; missing: string[]; backend: boolean };
    if (!s.configured) return { ready: false, reason: `Missing in .env: ${s.missing.join(', ')}` };
    if (!s.backend) return { ready: false, reason: `The voice backend isn't running (see "Run locally" in the README).` };
    return { ready: true, reason: null };
  } catch {
    return { ready: false, reason: "I can't reach the dev server." };
  }
}

export const startConversation = () => call<VoiceCheckin>('conversations', json({}));

export function transcribe(audio: Blob): Promise<{ text: string }> {
  const form = new FormData();
  const ext = audio.type.includes('mp4') ? 'm4a' : 'webm';
  form.append('audio', audio, `turn.${ext}`);
  return call('voice/transcriptions', { method: 'POST', body: form });
}

export const sendTurn = (id: string, text: string, spoken: boolean) =>
  call<VoiceCheckin>(`conversations/${id}/turns`, json({ text, source: spoken ? 'reviewed_transcript' : 'typed' }));

export const finishConversation = (id: string) => call<VoiceCheckin>(`conversations/${id}/finish`, json({}));

/** Sol's reply as audio: a streamed PCM response (Cartesia) or a WAV, decided by her backend. */
export async function replySpeech(id: string, turnId: string, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/conversations/${id}/turns/${turnId}/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: `${PCM_TYPE}, audio/wav;q=0.5` },
      body: '{}',
      signal,
    });
  } catch {
    throw new VoiceError("I can't reach the voice service.");
  }
  if (!res.ok) throw new VoiceError('Sol’s voice is unavailable right now.');
  return res;
}

/** Save the reviewed check-in to her health history (needs at least one observation). */
export const confirmDraft = (id: string, version: number, observations: unknown[]) =>
  call<VoiceCheckin>(`drafts/${id}/confirm`, json({ version, observations }));

/** Throw the draft away (204, no body). */
export async function discardDraft(id: string) {
  await fetch(`/api/v1/drafts/${id}/discard`, { method: 'POST' });
}
