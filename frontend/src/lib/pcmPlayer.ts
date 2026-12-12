// Plays Sol's voice as it streams in: raw 16-bit mono PCM at 24 kHz (Snehal's Cartesia endpoint,
// content type audio/x-hercircle-pcm). Chunks are queued back to back so playback starts with the
// first bytes instead of waiting for the whole reply.
export const PCM_TYPE = 'audio/x-hercircle-pcm';
const SAMPLE_RATE = 24000;
const MIN_BLOCK = 4800; // 100 ms; smaller pieces are held until there's enough to schedule

let shared: AudioContext | null = null;
function context() {
  shared ??= new AudioContext({ sampleRate: SAMPLE_RATE });
  return shared;
}

export type Playback = {
  /** Resolves when the last sample has played, or after stop(). */
  done: Promise<void>;
  stop: () => void;
  /** Milliseconds from the call to the first sound (null until then). */
  firstSoundMs: () => number | null;
};

export function playPcmStream(response: Response): Playback {
  const ctx = context();
  const t0 = performance.now();
  let first: number | null = null;
  let stopped = false;
  const sources = new Set<AudioBufferSourceNode>();
  const reader = response.body!.getReader();
  let finish!: () => void;
  const done = new Promise<void>((r) => (finish = r));
  let next = 0;
  let pending = new Uint8Array(0);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    void reader.cancel().catch(() => undefined);
    sources.forEach((s) => s.stop());
    finish();
  };

  const schedule = (bytes: Uint8Array) => {
    const samples = bytes.byteLength >> 1;
    if (!samples) return;
    const buffer = ctx.createBuffer(1, samples, SAMPLE_RATE);
    const out = buffer.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, samples * 2);
    for (let i = 0; i < samples; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const at = Math.max(next, ctx.currentTime + 0.05);
    src.start(at);
    if (first === null) first = performance.now() - t0 + (at - ctx.currentTime) * 1000;
    next = at + buffer.duration;
    sources.add(src);
    src.onended = () => sources.delete(src);
  };

  (async () => {
    try {
      // Browsers block sound until the page has been tapped. Don't hang: skip the audio instead.
      if (ctx.state === 'suspended') {
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
        if ((ctx.state as AudioContextState) !== 'running') return stop();
      }
      for (;;) {
        const { value, done: end } = await reader.read();
        if (stopped) return;
        if (value) {
          const joined = new Uint8Array(pending.byteLength + value.byteLength);
          joined.set(pending);
          joined.set(value, pending.byteLength);
          pending = joined;
          if (pending.byteLength >= MIN_BLOCK) {
            const even = pending.byteLength & ~1;
            schedule(pending.subarray(0, even));
            pending = pending.slice(even);
          }
        }
        if (end) break;
      }
      schedule(pending);
      const left = Math.max(0, next - ctx.currentTime) * 1000;
      setTimeout(() => !stopped && stop(), left + 50);
    } catch {
      stop();
    }
  })();

  return { done, stop, firstSoundMs: () => first };
}
