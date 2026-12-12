// Live check-in (#/start, from "Start" on Home). Hands-free, like a call: after Sol's line (and her
// spoken voice, when that's on) the mic opens, and a long pause ends her turn. She can tap to stop
// early, tap to jump in while Sol is talking, or type. "Finish" (or saying "I'm done") pulls out what
// she mentioned. It's saved to her history right away, like a call ("Saved to your check-ins", with
// View and Undo for 8 seconds); topics appear one by one and she can rate any without a rating.
// Her backend only extracts at the end, so topics can't appear during the call.
//
// Runs live (Snehal's backend) or as a replay of one recorded session (services/voiceEngine.ts).
// Hidden demo switch: press and hold "Check-in" in the header, or open #/start/live or #/start/replay.
// Filled dot = live, hollow dot = replay.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@coinbase/cds-web/buttons/Button';
import { IconButton } from '@coinbase/cds-web/buttons/IconButton';
import { HStack, VStack } from '@coinbase/cds-web/layout';
import { Pressable } from '@coinbase/cds-web/system/Pressable';
import { Text } from '@coinbase/cds-web/typography/Text';
import { useReducedMotion } from 'framer-motion';
import { AccentDot, Label } from '../brand/Label';
import { Serif } from '../brand/Serif';
import { colors, fonts } from '../brand/tokens';
import { HerBubble, PendingBubble, SolBubble } from '../components/ChatBubbles';
import { FadeIn } from '../components/FadeIn';
import type { Bother, TopicCode } from '../data/types';
import { botherWords, capitalize, topicLabel } from '../lib/labels';
import { addLiveCheckIn, findLiveCheckIn, mergeFollowUp, removeLiveCheckIn } from '../lib/liveCheckIns';
import type { CheckIn } from '../data/types';
import { isFinishCommand, MicError, type Recording } from '../lib/recorder';
import { SPEAK_REPLIES, voiceStatus, VoiceError } from '../services/voice';
import { PCM_TYPE, playPcmStream } from '../lib/pcmPlayer';
import { applyTappedRatings, toCheckIn, type Adapted } from '../services/voiceAdapter';
import { getVoiceMode, liveEngine, replayEngine, setVoiceMode, type Engine, type VoiceMode } from '../services/voiceEngine';
import type { VoiceCheckin } from '../services/voiceTypes';

type Phase =
  | 'checking'
  | 'unavailable'
  | 'starting'
  | 'ready'
  | 'recording'
  | 'transcribing'
  | 'thinking'
  | 'speaking'
  | 'finishing'
  | 'review';

type Rated = TopicCode | 'D1';
const ratingLabel = (code: Rated) => (code === 'D1' ? 'Getting in the way of your days' : topicLabel[code]);

/** How long "Undo" stays available after the auto-save. */
const UNDO_MS = 8000;

/** Hands-free listening: a 2-second pause ends her turn; stop listening if she says nothing for 10 seconds. */
const LISTEN = { pauseMs: 2000, idleMs: 10_000 };

const message = (e: unknown) =>
  e instanceof VoiceError || e instanceof MicError ? e.message : 'Something went wrong. Try again, or type instead.';

/** Her backend's check-in flow ends at step "review" (branch sol-conversation-flow used `ends`). */
const isEnd = (row: VoiceCheckin) => {
  const last = row.turns[row.turns.length - 1];
  return !!last && (last.ends === true || last.step === 'review');
};

export function LiveCheckIn({
  mode: forced,
  continueOf,
  onExit,
  onSaved,
  onMore,
}: {
  /** From #/start/live or #/start/replay: switch to this mode and remember it. */
  mode?: VoiceMode;
  /** "I have more to add": the check-in (today's) this one is added to. */
  continueOf?: string;
  onExit: () => void;
  onSaved: (id: string) => void;
  /** Start a follow-up check-in added to the given one. */
  onMore: (id: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [mode, setMode] = useState<VoiceMode>('live');
  const [reason, setReason] = useState<string | null>(null);
  const [row, setRow] = useState<VoiceCheckin | null>(null);
  const [heard, setHeard] = useState<string | null>(null); // her latest line, before Sol answers
  const [error, setError] = useState<string | null>(null);
  const [idle, setIdle] = useState(false); // stopped listening because she didn't talk
  const [level, setLevel] = useState(0);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [result, setResult] = useState<Adapted | null>(null);
  const [taps, setTaps] = useState<Partial<Record<Rated, Bother>>>({});
  const [saved, setSaved] = useState<'no' | 'saved' | 'undone'>('no');
  const [undoOpen, setUndoOpen] = useState(false);

  const engine = useRef<Engine>(liveEngine);
  const rowRef = useRef<VoiceCheckin | null>(null);
  const recording = useRef<Recording | null>(null);
  const handsFree = useRef(true); // off once she chooses to type
  const alive = useRef(true);
  const micOpening = useRef(false); // waiting on the mic (or her permission): don't open it twice
  const audio = useRef<{ stop: () => void } | null>(null);
  const startedAt = useRef(0);
  const began = useRef(false); // React dev mode runs effects twice; start only one conversation
  const endRef = useRef<HTMLDivElement>(null);
  const ended = useRef(false); // the conversation is over: never send it another turn
  // Saved to her backend once Undo has passed (Undo then discards the draft instead)
  const pendingSave = useRef<{ id: string; version: number; observations: unknown[]; timer: ReturnType<typeof setTimeout> } | null>(null);
  const before = useRef<CheckIn | null>(null); // today's check-in before this follow-up was added (for Undo)
  const reduce = useReducedMotion();

  const keep = (next: VoiceCheckin) => {
    rowRef.current = next;
    setRow(next);
  };

  // Pick the engine, connect, get Sol's opening line, then listen
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    (async () => {
      if (forced) setVoiceMode(forced);
      let chosen: Engine = getVoiceMode() === 'replay' ? replayEngine() : liveEngine;
      if (chosen.mode === 'live') {
        const status = await voiceStatus();
        if (!status.ready) {
          console.info(`Live check-in: using the recorded replay (${status.reason})`);
          chosen = replayEngine();
        }
      }
      engine.current = chosen;
      setMode(chosen.mode);
      setPhase('starting');
      try {
        const first = await chosen.start();
        keep(first);
        startedAt.current = Date.now();
        await afterSol(first);
      } catch (e) {
        setReason(message(e));
        setPhase('unavailable');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      recording.current?.cancel();
      audio.current?.stop();
      void flushSave(); // leaving early: keep it, as the screen promised
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-scroll: follow new lines while she's at the bottom. If she has scrolled up to reread,
  // leave her there and show "New message ↓" instead. No smooth scrolling under reduced motion.
  const atBottom = useRef(true);
  const following = useRef(false); // our own smooth scroll is moving; ignore its scroll events
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    const onScroll = () => {
      const page = document.scrollingElement ?? document.documentElement;
      const near = page.scrollHeight - page.scrollTop - window.innerHeight < 100;
      if (following.current) {
        if (near) following.current = false;
        return;
      }
      atBottom.current = near;
      if (near) setUnseen(false);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const toLatest = useCallback(() => {
    const page = document.scrollingElement ?? document.documentElement;
    atBottom.current = true;
    setUnseen(false);
    if (page.scrollHeight - page.scrollTop - window.innerHeight < 2) return;
    following.current = !reduce;
    window.scrollTo({ top: page.scrollHeight, behavior: reduce ? 'auto' : 'smooth' });
    setTimeout(() => (following.current = false), 900);
  }, [reduce]);
  // Lines on screen: each turn is her line (if any) + Sol's reply, plus her line waiting for a reply
  const lineCount = (row?.turns.reduce((n, t) => n + (t.text ? 2 : 1), 0) ?? 0) + (heard ? 1 : 0);
  useEffect(() => {
    if (atBottom.current) toLatest();
    else if (lineCount > 1) setUnseen(true);
  }, [lineCount, toLatest]);
  useEffect(() => {
    if (atBottom.current) toLatest(); // pending dots and the review follow too, without a pill
  }, [phase, toLatest]);

  /** Sol's latest line is on screen: say it (if her voice is on), then open the mic. */
  async function afterSol(next: VoiceCheckin) {
    await speak(next);
    if (!alive.current) return;
    setPhase('ready');
    if (handsFree.current && engine.current.hasMore()) {
      await new Promise((r) => setTimeout(r, 500)); // a beat, so it doesn't feel rushed
      if (alive.current && handsFree.current) void listen();
    }
  }

  /** Plays Sol's reply; resolves when it ends, fails, or she taps to jump in. Live replies stream
   *  as PCM (Cartesia) and start with the first bytes; WAV replies (fallback, replay) play whole. */
  async function speak(next: VoiceCheckin) {
    if (!SPEAK_REPLIES) return;
    const last = next.turns[next.turns.length - 1];
    let url: string | null = null;
    const abort = new AbortController();
    try {
      setPhase('speaking');
      const t0 = performance.now();
      const res = await engine.current.speech(next.id, last.id, abort.signal);
      if (!alive.current) return abort.abort();
      if ((res.headers.get('content-type') ?? '').includes(PCM_TYPE)) {
        const headersMs = performance.now() - t0;
        const play = playPcmStream(res);
        audio.current = { stop: () => { abort.abort(); play.stop(); } };
        await play.done;
        const firstMs = play.firstSoundMs();
        if (firstMs !== null) console.info(`Sol's voice: first sound ${Math.round(headersMs + firstMs)} ms after asking (streamed)`);
        return;
      }
      url = URL.createObjectURL(await res.blob());
      if (!alive.current) return;
      const el = new Audio(url);
      await new Promise<void>((resolve) => {
        audio.current = { stop: () => { el.pause(); resolve(); } };
        el.onended = () => resolve();
        el.onerror = () => resolve();
        el.play().catch(() => resolve());
      });
    } catch {
      // Sol's words are on screen either way
    } finally {
      audio.current = null;
      if (url) URL.revokeObjectURL(url);
    }
  }

  async function listen() {
    if (micOpening.current || recording.current) return;
    micOpening.current = true;
    setError(null);
    setIdle(false);
    let rec: Recording;
    try {
      rec = await engine.current.record(setLevel, LISTEN);
    } catch (e) {
      micOpening.current = false;
      handsFree.current = false;
      setError(message(e));
      setTyping(true);
      setPhase('ready');
      return;
    }
    micOpening.current = false;
    if (!alive.current) return rec.cancel();
    recording.current = rec;
    setPhase('recording');
    const clip = await rec.done;
    if (recording.current !== rec) return; // cancelled for Finish or typing
    recording.current = null;
    if (!alive.current) return;
    if (!clip) {
      setIdle(true);
      setPhase('ready');
      return;
    }
    setPhase('transcribing');
    try {
      const { text } = await engine.current.transcribe(clip);
      if (!text.trim()) {
        setError("I didn't catch that. Tap to try again, or type instead.");
        setPhase('ready');
        return;
      }
      await submit(text.trim(), true);
    } catch (e) {
      setError(message(e));
      setPhase('ready');
    }
  }

  /** Stop listening without sending anything. */
  function hushMic() {
    const rec = recording.current;
    recording.current = null;
    rec?.cancel();
  }

  /** Save the draft to her backend now (after Undo has passed, or when she moves on). */
  async function flushSave() {
    const p = pendingSave.current;
    if (!p) return;
    pendingSave.current = null;
    clearTimeout(p.timer);
    try {
      await engine.current.confirm(p.id, p.version, p.observations);
    } catch {
      console.warn('Live check-in: saving to the health history failed; kept on this device.');
    }
  }

  async function finish() {
    const current = rowRef.current;
    if (!current || ended.current) return;
    ended.current = true;
    hushMic();
    setError(null);
    setPhase('finishing');
    try {
      const done = await engine.current.finish(current.id);
      if (!alive.current) return;
      keep(done);
      const own = toCheckIn(done, { durationSec: Math.max(1, Math.round((Date.now() - startedAt.current) / 1000)) });
      // A follow-up joins today's check-in, so the day stays one entry
      const base = continueOf ? findLiveCheckIn(continueOf) : null;
      before.current = base;
      const adapted = base ? { ...own, checkIn: mergeFollowUp(base, own.checkIn) } : own;
      // Saved as soon as the conversation ends, like a call; she can undo for a few seconds
      addLiveCheckIn(adapted.checkIn);
      const observations = done.observations ?? [];
      if (observations.length) {
        pendingSave.current = {
          id: done.id,
          version: done.version,
          observations,
          timer: setTimeout(() => void flushSave(), UNDO_MS),
        };
      }
      setResult(adapted);
      setSaved('saved');
      setUndoOpen(true);
      setTimeout(() => alive.current && setUndoOpen(false), UNDO_MS);
      setPhase('review');
    } catch (e) {
      ended.current = false;
      setError(message(e));
      setPhase('ready');
    }
  }

  async function submit(text: string, spoken: boolean) {
    const current = rowRef.current;
    if (!current || ended.current) return;
    // Live: her backend recognizes "I'm done" and says goodbye. Replay: no backend, so end here.
    if (engine.current.mode === 'replay' && isFinishCommand(text)) return finish();
    setError(null);
    setHeard(text);
    setPhase('thinking');
    try {
      const next = await engine.current.sendTurn(current.id, text, spoken);
      if (!alive.current) return;
      keep(next);
      setHeard(null);
      if (isEnd(next)) {
        // Sol said goodbye: no more listening; show what she picked up
        await speak(next);
        if (alive.current) await finish();
        return;
      }
      await afterSol(next);
    } catch (e) {
      setHeard(null);
      setError(message(e));
      setDraft(text); // nothing she said is lost: it's waiting in the text box
      setTyping(true);
      handsFree.current = false;
      setPhase('ready');
    }
  }

  const talk = () => {
    if (phase === 'recording') return recording.current?.stop(); // done talking: send now
    if (phase === 'speaking') return audio.current?.stop(); // jump in; the mic opens next
    handsFree.current = true;
    setTyping(false);
    void listen();
  };

  const toggleTyping = () => {
    if (typing) {
      setTyping(false);
      return;
    }
    handsFree.current = false;
    hushMic();
    setTyping(true);
    if (phase === 'recording') setPhase('ready');
  };

  const sendTyped = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    void submit(text, false);
  };

  // Ratings she taps after the auto-save update the saved check-in
  useEffect(() => {
    if (saved === 'saved' && result) addLiveCheckIn(applyTappedRatings(result.checkIn, taps));
  }, [taps, saved, result]);

  const undo = () => {
    if (!result) return;
    const p = pendingSave.current;
    if (p) {
      clearTimeout(p.timer);
      pendingSave.current = null;
      void engine.current.discard(p.id).catch(() => undefined);
    }
    if (before.current) addLiveCheckIn(before.current); // a follow-up: today's check-in goes back as it was
    else removeLiveCheckIn(result.checkIn.id);
    setSaved('undone');
    setUndoOpen(false);
  };

  const exit = () => {
    hushMic();
    onExit();
  };

  // Hidden demo switch: press and hold the title
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStart = () => {
    hold.current = setTimeout(() => {
      setVoiceMode(mode === 'live' ? 'replay' : 'live');
      window.location.reload();
    }, 800);
  };
  const holdEnd = () => {
    if (hold.current) clearTimeout(hold.current);
  };

  // --- Not connected ---
  if (phase === 'unavailable') {
    return (
      <VStack as="main" gap={3} paddingX={2} paddingTop={2} paddingBottom={6}>
        <HStack>
          <IconButton name="close" accessibilityLabel="Close check-in" variant="secondary" onClick={exit} />
        </HStack>
        <VStack background="bg" borderRadius={600} padding={3} gap={1}>
          <Serif as="h1" font="title2">Live check-in isn't connected right now.</Serif>
          {reason && <Text font="label2" color="fgMuted">{reason}</Text>}
        </VStack>
        <Button variant="secondary" block onClick={exit}>Back</Button>
      </VStack>
    );
  }

  const herTurns = row?.turns.filter((t) => t.text).length ?? 0;
  const busy = phase === 'transcribing' || phase === 'thinking' || phase === 'finishing' || phase === 'starting';
  const hint: Record<Phase, string> = {
    checking: 'Connecting…',
    starting: 'Connecting…',
    unavailable: '',
    ready: idle ? "I stopped listening. Tap when you're ready." : herTurns ? 'Tap to talk' : 'Tap to start talking',
    recording: "Listening… I'll reply when you pause",
    transcribing: 'Writing down what you said…',
    thinking: 'Sol is thinking…',
    speaking: 'Sol is talking. Tap to jump in.',
    finishing: 'Pulling out what you mentioned…',
    review: '',
  };

  return (
    <VStack as="main" gap={0} style={{ minHeight: '100dvh' }}>
      {/* Header */}
      <HStack gap={1.5} alignItems="center" paddingX={2} paddingTop={2} paddingBottom={1}>
        <IconButton name="close" accessibilityLabel="Close check-in" variant="secondary" onClick={exit} />
        <div
          onPointerDown={holdStart}
          onPointerUp={holdEnd}
          onPointerLeave={holdEnd}
          onContextMenu={(e) => e.preventDefault()}
          style={{ flexGrow: 1, userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}
        >
        <VStack gap={0}>
          <Text as="h1" font="headline">Check-in</Text>
          <HStack gap={0.5} alignItems="center">
            {mode === 'live' ? (
              <AccentDot size={7} />
            ) : (
              <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 7, border: `1.5px solid ${colors.accent}`, boxSizing: 'border-box', display: 'inline-block' }} />
            )}
            <Text font="label2" color="fgMuted">{phase === 'review' ? 'Finished' : continueOf ? 'Adding to today’s check-in' : 'Live with Sol'}</Text>
          </HStack>
        </VStack>
        </div>
      </HStack>

      {/* Conversation */}
      <VStack gap={3} paddingX={2} paddingTop={2} paddingBottom={4} flexGrow={1}>
        <VStack as="ol" aria-label="The conversation" aria-live="polite" gap={1.5} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {row?.turns.flatMap((t) => [
            t.text ? (
              <HerBubble key={`${t.id}-her`} appear note={t.source === 'typed' ? 'Typed' : undefined}>
                {t.text}
              </HerBubble>
            ) : null,
            <SolBubble key={`${t.id}-sol`} appear delay={t.text ? 0.1 : 0}>
              {t.reply}
            </SolBubble>,
          ])}
          {phase === 'starting' && <PendingBubble side="sol" label="Sol is getting ready" />}
          {phase === 'recording' && <PendingBubble side="her" label="Listening" />}
          {phase === 'transcribing' && <PendingBubble side="her" label="Writing down what you said" />}
          {heard && <HerBubble appear>{heard}</HerBubble>}
          {(phase === 'thinking' || phase === 'finishing') && <PendingBubble side="sol" label="Sol is thinking" />}
        </VStack>

        {phase === 'review' && result && (
          <Review
            result={result}
            taps={taps}
            rateable={saved === 'saved'}
            onTap={(code, b) => setTaps((t) => ({ ...t, [code]: b }))}
          />
        )}
        <div ref={endRef} />
      </VStack>

      {/* Controls */}
      <div style={{ position: 'sticky', bottom: 0, background: colors.page, padding: '12px 16px 20px', boxShadow: '0 -1px 0 rgba(17,17,17,0.06)' }}>
        {unseen && (
          <button
            type="button"
            onClick={toLatest}
            aria-label="New message. Jump to the latest."
            style={{
              position: 'absolute',
              top: -44,
              left: '50%',
              transform: 'translateX(-50%)',
              fontFamily: fonts.sans,
              fontSize: 13,
              fontWeight: 500,
              padding: '7px 14px',
              borderRadius: 999,
              border: 'none',
              background: colors.ink,
              color: colors.paper,
              boxShadow: '0 2px 8px rgba(17,17,17,0.18)',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            New message ↓
          </button>
        )}
        {error && (
          <Text font="label2" role="alert" style={{ color: colors.accentText, display: 'block', marginBottom: 8 }}>
            {error}
          </Text>
        )}
        {phase === 'review' ? (
          <VStack gap={1.5}>
            <HStack
              role="status"
              gap={1}
              alignItems="center"
              justifyContent="space-between"
              style={{ background: colors.ink, color: colors.paper, borderRadius: 14, padding: '10px 8px 10px 14px', minHeight: 48 }}
            >
              <span style={{ fontFamily: fonts.sans, fontSize: 14 }}>
                {saved === 'undone'
                  ? continueOf
                    ? 'Removed what you just added.'
                    : "Removed. This check-in wasn't kept."
                  : continueOf
                    ? 'Added to today’s check-in'
                    : 'Saved to your check-ins'}
              </span>
              {saved === 'saved' && result && (
                <HStack gap={0.5}>
                  {undoOpen && (
                    <button type="button" onClick={undo} style={toastButton}>
                      Undo
                    </button>
                  )}
                  <button type="button" onClick={() => onSaved(result.checkIn.id)} style={{ ...toastButton, color: colors.accent }}>
                    View
                  </button>
                </HStack>
              )}
            </HStack>
            {saved === 'saved' && result && (
              <Button
                variant="secondary"
                block
                onClick={async () => {
                  await flushSave(); // her backend keeps this part before the next one starts
                  onMore(result.checkIn.id);
                }}
              >
                I have more to add
              </Button>
            )}
            <Button variant="secondary" block onClick={exit}>Done</Button>
          </VStack>
        ) : (
          <VStack gap={1.5} alignItems="center">
            {typing && (
              <HStack gap={1} width="100%" alignItems="flex-end">
                <label htmlFor="live-type" className="sr-only">Type your answer</label>
                <textarea
                  id="live-type"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendTyped();
                    }
                  }}
                  rows={2}
                  maxLength={2000}
                  placeholder="Type how your week's been"
                  disabled={busy}
                  style={{
                    flex: 1,
                    fontFamily: fonts.serif,
                    fontSize: 16,
                    padding: '10px 12px',
                    borderRadius: 16,
                    border: '1px solid rgba(17,17,17,0.2)',
                    resize: 'none',
                    background: colors.paper,
                    color: colors.ink,
                  }}
                />
                <IconButton
                  name="arrowUp"
                  accessibilityLabel="Send"
                  variant="primary"
                  onClick={sendTyped}
                  disabled={!draft.trim() || busy}
                />
              </HStack>
            )}
            <TalkButton
              recording={phase === 'recording'}
              speaking={phase === 'speaking'}
              disabled={busy || phase === 'checking'}
              level={level}
              onClick={talk}
            />
            <Text font="label2" color="fgMuted" aria-live="polite">{hint[phase]}</Text>
            <HStack gap={1} justifyContent="center">
              <Button variant="tertiary" compact onClick={toggleTyping} disabled={busy}>
                {typing ? 'Hide keyboard' : 'Type instead'}
              </Button>
              <Button variant="secondary" compact onClick={finish} disabled={!herTurns || busy}>
                Finish
              </Button>
            </HStack>
          </VStack>
        )}
      </div>
    </VStack>
  );
}

/** Big orange button; its bars follow her voice while recording. */
function TalkButton({
  recording,
  speaking,
  disabled,
  level,
  onClick,
}: {
  recording: boolean;
  speaking: boolean;
  disabled: boolean;
  level: number;
  onClick: () => void;
}) {
  const bars = [0.5, 0.8, 1, 0.75, 0.55];
  return (
    <Pressable
      onClick={onClick}
      disabled={disabled}
      aria-label={recording ? "Stop. I'm done talking" : speaking ? 'Interrupt Sol and talk' : 'Talk to Sol'}
      aria-pressed={recording}
      borderRadius={1000}
      style={{
        width: 76,
        height: 76,
        borderRadius: 76,
        background: disabled ? 'rgba(255,106,26,0.35)' : colors.accent,
        boxShadow: recording ? `0 0 0 ${6 + Math.min(10, level * 120)}px rgba(255,106,26,0.18)` : 'none',
        transition: 'box-shadow 120ms linear',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <span aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 28 }}>
        {bars.map((b, i) => (
          <span
            key={i}
            style={{
              width: 4,
              borderRadius: 2,
              background: colors.ink,
              height: recording ? 6 + Math.min(22, level * 300 * b) : 8 + b * 10,
              transition: 'height 90ms linear',
            }}
          />
        ))}
      </span>
    </Pressable>
  );
}

/** After Finish: what Sol picked up, one by one, then ratings for anything still unrated. */
const toastButton = {
  fontFamily: fonts.sans,
  fontSize: 14,
  fontWeight: 600,
  padding: '6px 10px',
  border: 'none',
  borderRadius: 10,
  background: 'transparent',
  color: colors.paper,
  cursor: 'pointer',
} as const;

function Review({
  result,
  taps,
  rateable,
  onTap,
}: {
  result: Adapted;
  taps: Partial<Record<Rated, Bother>>;
  /** False after Undo: nothing is saved, so nothing to rate. */
  rateable: boolean;
  onTap: (code: Rated, b: Bother) => void;
}) {
  const c = result.checkIn;
  const found = (['F1', 'F2', 'F3', 'F4', 'F5', 'F6'] as TopicCode[]).filter((k) => c.topics[k].present === true);

  if (!found.length && !c.D1.areas.length) {
    return (
      <FadeIn>
        <VStack background="bg" borderRadius={600} padding={3} gap={1}>
          <Label dot>What I picked up</Label>
          <Text font="body">Nothing to track from this one, and that's fine. I've kept your words.</Text>
        </VStack>
      </FadeIn>
    );
  }

  return (
    <VStack gap={2}>
      <VStack as="section" aria-label="What I picked up" gap={1}>
        <FadeIn>
          <Label dot>What I picked up</Label>
        </FadeIn>
        {found.map((code, i) => (
          <FadeIn key={code} delay={0.15 + i * 0.18}>
            <VStack background="bg" borderRadius={500} padding={2} gap={0.5}>
              <Text font="headline">{topicLabel[code]}</Text>
              <Serif font="body" color="fgMuted">{`“${c.topics[code].evidence[0]}”`}</Serif>
            </VStack>
          </FadeIn>
        ))}
        {c.D1.areas.length > 0 && (
          <FadeIn delay={0.15 + found.length * 0.18}>
            <VStack background="bg" borderRadius={500} padding={2} gap={0.5}>
              <Text font="headline">Getting in the way of your days</Text>
              <Text font="label2" color="fgMuted">{`Mostly ${c.D1.areas.map((a) => (a === 'social' ? 'plans with friends' : a)).join(' and ')}`}</Text>
            </VStack>
          </FadeIn>
        )}
      </VStack>

      {rateable && result.needsRating.length > 0 && (
        <FadeIn delay={0.3 + found.length * 0.18}>
          <VStack as="section" aria-labelledby="live-rate" background="bg" borderRadius={600} padding={3} gap={2}>
            <VStack gap={0.5}>
              <Text as="h2" font="title3" id="live-rate">How much has each bothered you this week?</Text>
              <Text font="label2" color="fgMuted">Optional. Skip any you're not sure about.</Text>
            </VStack>
            {result.needsRating.map((code) => (
              <VStack key={code} gap={1} role="radiogroup" aria-label={ratingLabel(code)}>
                <Text font="label1">{ratingLabel(code)}</Text>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 4 }}>
                  {([0, 1, 2, 3, 4] as Bother[]).map((b) => {
                    const on = taps[code] === b;
                    return (
                      <button
                        key={b}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => onTap(code, b)}
                        style={{
                          fontFamily: fonts.sans,
                          fontSize: 13,
                          lineHeight: 1.2,
                          padding: '8px 2px',
                          borderRadius: 14,
                          border: on ? `1px solid ${colors.ink}` : '1px solid rgba(17,17,17,0.15)',
                          background: on ? colors.ink : colors.paper,
                          color: on ? colors.paper : colors.ink,
                          cursor: 'pointer',
                        }}
                      >
                        {capitalize(botherWords[b])}
                      </button>
                    );
                  })}
                </div>
              </VStack>
            ))}
          </VStack>
        </FadeIn>
      )}
    </VStack>
  );
}
