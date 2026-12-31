"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ActivitySessionStatus =
  | "Idle"
  | "Requesting Mic"
  | "Connecting"
  | "Live"
  | "Ending"
  | "Ended"
  | "Error";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

export interface AudioActivityMetrics {
  userTalkMs: number;
  aiTalkMs: number;
  currentAnswerMs: number;
  lastAnswerMs: number | null;
}

export interface UseAudioActivityOptions {
  sessionStatus: ActivitySessionStatus;
  localMicStream: MediaStream | null;
  remoteAiStream: MediaStream | null;
  isMicMuted: boolean;
  isLocalMicTest?: boolean;
}

export interface UseAudioActivityResult {
  orbState: OrbState;
  isUserSpeaking: boolean;
  audioUnavailable: boolean;
  metrics: AudioActivityMetrics;
  micLevelRef: React.RefObject<number>;
  aiLevelRef: React.RefObject<number>;
  micBandsRef: React.RefObject<number[]>;
  aiBandsRef: React.RefObject<number[]>;
  ensureAudioContextResumed: () => Promise<void>;
  resetMetrics: () => void;
  freezeMetrics: () => void;
  notifyUserTurnEnded: () => void;
  notifyAiOutputStart: () => void;
  notifyAiAudioStop: () => void;
  notifyInterrupted: () => void;
}

export const ORB_BAND_COUNT = 16;

const FFT_SIZE = 256;
const SMOOTHING_TIME_CONSTANT = 0.78;
const LEVEL_SMOOTH_FACTOR = 0.25;
const BAND_SMOOTH_FACTOR = 0.3;

const MIC_RMS_THRESHOLD = 0.03;
const AI_RMS_THRESHOLD = 0.025;
const AI_HANGOVER_MS = 320;
const USER_HANGOVER_MS = 320;
const AI_EVENT_HOLD_MS = 900;

const THINKING_MIN_USER_SPEECH_MS = 1000;
const THINKING_FALLBACK_SILENCE_MS = 1800;
const THINKING_MAX_HOLD_MS = 7000;
const ANSWER_PAUSE_BRIDGE_MS = 1800;

const VAD_TICK_MS = 100;
const HUD_SYNC_MS = 250;

const INITIAL_METRICS: AudioActivityMetrics = {
  userTalkMs: 0,
  aiTalkMs: 0,
  currentAnswerMs: 0,
  lastAnswerMs: null,
};

function createEmptyBands(): number[] {
  return new Array<number>(ORB_BAND_COUNT).fill(0);
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function computeRms(timeData: Uint8Array<ArrayBuffer>): number {
  let sumSquares = 0;
  for (let i = 0; i < timeData.length; i += 1) {
    const normalized = (timeData[i] - 128) / 128;
    sumSquares += normalized * normalized;
  }
  return Math.sqrt(sumSquares / timeData.length);
}

function updateBands(
  freqData: Uint8Array<ArrayBuffer>,
  target: number[]
): void {
  // Focus on lower/mid speech-relevant frequency bins
  const usableBins = Math.max(ORB_BAND_COUNT, Math.floor(freqData.length * 0.65));
  const binsPerBand = Math.max(1, Math.floor(usableBins / ORB_BAND_COUNT));

  for (let b = 0; b < ORB_BAND_COUNT; b += 1) {
    const start = b * binsPerBand;
    const end = Math.min(usableBins, start + binsPerBand);
    let sum = 0;
    let count = 0;
    for (let i = start; i < end; i += 1) {
      sum += freqData[i];
      count += 1;
    }
    const avg = count > 0 ? sum / count / 255 : 0;
    target[b] = target[b] + (avg - target[b]) * BAND_SMOOTH_FACTOR;
  }
}

function decayBands(target: number[], factor = 0.82): void {
  for (let i = 0; i < target.length; i += 1) {
    const next = target[i] * factor;
    target[i] = next < 0.005 ? 0 : next;
  }
}

function disconnectPipeline(
  source: MediaStreamAudioSourceNode | null,
  analyser: AnalyserNode | null
): void {
  if (source) {
    try {
      source.disconnect();
    } catch {
      // Already disconnected.
    }
  }
  if (analyser) {
    try {
      analyser.disconnect();
    } catch {
      // Already disconnected.
    }
  }
}

/**
 * Monitors local microphone and remote AI WebRTC audio streams using separate
 * read-only Web Audio AnalyserNode pipelines (never routed to speakers and
 * completely independent from HTML media element playback).
 */
export function useAudioActivity({
  sessionStatus,
  localMicStream,
  remoteAiStream,
  isMicMuted,
  isLocalMicTest = false,
}: UseAudioActivityOptions): UseAudioActivityResult {
  const [orbState, setOrbState] = useState<OrbState>("idle");
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [audioUnavailable, setAudioUnavailable] = useState(false);
  const [metrics, setMetrics] = useState<AudioActivityMetrics>(INITIAL_METRICS);

  // High-frequency refs read directly inside AiAudioOrb's rAF loop (zero 60 FPS setState).
  const micLevelRef = useRef(0);
  const aiLevelRef = useRef(0);
  const micBandsRef = useRef<number[]>(createEmptyBands());
  const aiBandsRef = useRef<number[]>(createEmptyBands());

  // Latest prop mirrors for rAF loop
  const sessionStatusRef = useRef<ActivitySessionStatus>(sessionStatus);
  const isMicMutedRef = useRef(isMicMuted);
  const isLocalMicTestRef = useRef(isLocalMicTest);
  const orbStateRef = useRef<OrbState>("idle");
  const isUserSpeakingRef = useRef(false);

  // AudioContext & strictly isolated analyser nodes
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const aiSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const aiAnalyserRef = useRef<AnalyserNode | null>(null);

  // Turn / VAD internal timing refs
  const frozenRef = useRef(false);
  const userTalkMsRef = useRef(0);
  const aiTalkMsRef = useRef(0);
  const currentAnswerMsRef = useRef(0);
  const lastAnswerMsRef = useRef<number | null>(null);
  const lastUserSpeechAtRef = useRef<number | null>(null);
  const lastAiSpeechAtRef = useRef<number | null>(null);
  const activeUserBurstMsRef = useRef(0);

  // Event-driven AI / thinking coordination refs
  const userTurnEndedAtRef = useRef<number | null>(null);
  const aiOutputEventUntilRef = useRef<number>(0);
  const thinkingStartedAtRef = useRef<number | null>(null);
  const thinkingFromEventRef = useRef(false);

  const lastVadTickAtRef = useRef<number>(0);
  const lastHudSyncAtRef = useRef<number>(0);

  useEffect(() => {
    sessionStatusRef.current = sessionStatus;
  }, [sessionStatus]);

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
  }, [isMicMuted]);

  useEffect(() => {
    isLocalMicTestRef.current = isLocalMicTest;
  }, [isLocalMicTest]);

  const getOrCreateAudioContext = useCallback((): AudioContext | null => {
    if (audioCtxRef.current) {
      return audioCtxRef.current;
    }
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      queueMicrotask(() => {
        setAudioUnavailable(true);
      });
      return null;
    }
    try {
      const ctx = new Ctor();
      audioCtxRef.current = ctx;
      return ctx;
    } catch {
      queueMicrotask(() => {
        setAudioUnavailable(true);
      });
      return null;
    }
  }, []);

  const ensureAudioContextResumed = useCallback(async () => {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // Ignore autoplay resume rejections safely.
      }
    }
  }, [getOrCreateAudioContext]);

  const flushMetricsSnapshot = useCallback(() => {
    setMetrics({
      userTalkMs: Math.round(userTalkMsRef.current),
      aiTalkMs: Math.round(aiTalkMsRef.current),
      currentAnswerMs: Math.round(currentAnswerMsRef.current),
      lastAnswerMs:
        lastAnswerMsRef.current !== null
          ? Math.round(lastAnswerMsRef.current)
          : null,
    });
  }, []);

  const latchCurrentAnswerIfSubstantive = useCallback(() => {
    if (currentAnswerMsRef.current >= 400) {
      lastAnswerMsRef.current = currentAnswerMsRef.current;
    }
    currentAnswerMsRef.current = 0;
    activeUserBurstMsRef.current = 0;
  }, []);

  const resetMetrics = useCallback(() => {
    frozenRef.current = false;
    userTalkMsRef.current = 0;
    aiTalkMsRef.current = 0;
    currentAnswerMsRef.current = 0;
    lastAnswerMsRef.current = null;
    lastUserSpeechAtRef.current = null;
    lastAiSpeechAtRef.current = null;
    activeUserBurstMsRef.current = 0;
    userTurnEndedAtRef.current = null;
    aiOutputEventUntilRef.current = 0;
    thinkingStartedAtRef.current = null;
    thinkingFromEventRef.current = false;
    setMetrics(INITIAL_METRICS);
    orbStateRef.current = "idle";
    isUserSpeakingRef.current = false;
    setOrbState("idle");
    setIsUserSpeaking(false);
  }, []);

  const freezeMetrics = useCallback(() => {
    frozenRef.current = true;
    latchCurrentAnswerIfSubstantive();
    userTurnEndedAtRef.current = null;
    aiOutputEventUntilRef.current = 0;
    thinkingStartedAtRef.current = null;
    thinkingFromEventRef.current = false;
    flushMetricsSnapshot();
    orbStateRef.current = "idle";
    isUserSpeakingRef.current = false;
    setOrbState("idle");
    setIsUserSpeaking(false);
  }, [flushMetricsSnapshot, latchCurrentAnswerIfSubstantive]);

  const notifyUserTurnEnded = useCallback(() => {
    if (sessionStatusRef.current !== "Live") return;
    const now = performance.now();
    userTurnEndedAtRef.current = now;
    if (thinkingStartedAtRef.current === null) {
      thinkingStartedAtRef.current = now;
      thinkingFromEventRef.current = true;
    }
  }, []);

  const notifyAiOutputStart = useCallback(() => {
    if (sessionStatusRef.current !== "Live") return;
    const now = performance.now();
    aiOutputEventUntilRef.current = now + AI_EVENT_HOLD_MS;
    userTurnEndedAtRef.current = null;
    thinkingStartedAtRef.current = null;
    thinkingFromEventRef.current = false;
    latchCurrentAnswerIfSubstantive();
  }, [latchCurrentAnswerIfSubstantive]);

  const notifyAiAudioStop = useCallback(() => {
    aiOutputEventUntilRef.current = 0;
  }, []);

  const notifyInterrupted = useCallback(() => {
    aiOutputEventUntilRef.current = 0;
    lastAiSpeechAtRef.current = null;
    userTurnEndedAtRef.current = null;
    thinkingStartedAtRef.current = null;
    thinkingFromEventRef.current = false;
  }, []);

  // Attach/detach local microphone read-only pipeline
  useEffect(() => {
    disconnectPipeline(micSourceRef.current, micAnalyserRef.current);
    micSourceRef.current = null;
    micAnalyserRef.current = null;

    if (!localMicStream || localMicStream.getAudioTracks().length === 0) {
      return;
    }

    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    try {
      const source = ctx.createMediaStreamSource(localMicStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = SMOOTHING_TIME_CONSTANT;
      // Read-only tap: source connects ONLY to analyser.
      source.connect(analyser);
      micSourceRef.current = source;
      micAnalyserRef.current = analyser;
    } catch {
      // Gracefully skip analysis if stream cannot be attached.
    }

    return () => {
      disconnectPipeline(micSourceRef.current, micAnalyserRef.current);
      micSourceRef.current = null;
      micAnalyserRef.current = null;
    };
  }, [getOrCreateAudioContext, localMicStream]);

  // Attach/detach remote AI read-only pipeline
  useEffect(() => {
    disconnectPipeline(aiSourceRef.current, aiAnalyserRef.current);
    aiSourceRef.current = null;
    aiAnalyserRef.current = null;

    if (!remoteAiStream || remoteAiStream.getAudioTracks().length === 0) {
      return;
    }

    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    try {
      const source = ctx.createMediaStreamSource(remoteAiStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = SMOOTHING_TIME_CONSTANT;
      // Read-only tap: strictly separate from the HTML audio element.
      source.connect(analyser);
      aiSourceRef.current = source;
      aiAnalyserRef.current = analyser;
    } catch {
      // Gracefully skip analysis if remote stream cannot be attached.
    }

    return () => {
      disconnectPipeline(aiSourceRef.current, aiAnalyserRef.current);
      aiSourceRef.current = null;
      aiAnalyserRef.current = null;
    };
  }, [getOrCreateAudioContext, remoteAiStream]);

  // Close shared AudioContext cleanly on unmount
  useEffect(() => {
    return () => {
      disconnectPipeline(micSourceRef.current, micAnalyserRef.current);
      disconnectPipeline(aiSourceRef.current, aiAnalyserRef.current);
      micSourceRef.current = null;
      micAnalyserRef.current = null;
      aiSourceRef.current = null;
      aiAnalyserRef.current = null;
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  // Main requestAnimationFrame sampling loop
  useEffect(() => {
    let rafId = 0;
    const micTimeBuf = new Uint8Array(FFT_SIZE);
    const micFreqBuf = new Uint8Array(FFT_SIZE / 2);
    const aiTimeBuf = new Uint8Array(FFT_SIZE);
    const aiFreqBuf = new Uint8Array(FFT_SIZE / 2);

    lastVadTickAtRef.current = performance.now();
    lastHudSyncAtRef.current = performance.now();

    const tick = (now: number) => {
      const status = sessionStatusRef.current;
      const isLive = status === "Live";
      const testingMic = isLocalMicTestRef.current;
      const muted = isMicMutedRef.current;

      // 1. Sample local microphone energy
      let rawMicRms = 0;
      const micAnalyser = micAnalyserRef.current;
      if (micAnalyser && (isLive || testingMic) && !muted) {
        micAnalyser.getByteTimeDomainData(micTimeBuf);
        micAnalyser.getByteFrequencyData(micFreqBuf);
        rawMicRms = computeRms(micTimeBuf);
        const boostedLevel = Math.min(1, rawMicRms * 5.2);
        micLevelRef.current =
          micLevelRef.current + (boostedLevel - micLevelRef.current) * LEVEL_SMOOTH_FACTOR;
        updateBands(micFreqBuf, micBandsRef.current);
      } else {
        micLevelRef.current *= 0.8;
        if (micLevelRef.current < 0.005) micLevelRef.current = 0;
        decayBands(micBandsRef.current);
      }

      // 2. Sample remote AI energy
      let rawAiRms = 0;
      const aiAnalyser = aiAnalyserRef.current;
      if (aiAnalyser && isLive) {
        aiAnalyser.getByteTimeDomainData(aiTimeBuf);
        aiAnalyser.getByteFrequencyData(aiFreqBuf);
        rawAiRms = computeRms(aiTimeBuf);
        const boostedLevel = Math.min(1, rawAiRms * 5.0);
        aiLevelRef.current =
          aiLevelRef.current + (boostedLevel - aiLevelRef.current) * LEVEL_SMOOTH_FACTOR;
        updateBands(aiFreqBuf, aiBandsRef.current);
      } else {
        aiLevelRef.current *= 0.8;
        if (aiLevelRef.current < 0.005) aiLevelRef.current = 0;
        decayBands(aiBandsRef.current);
      }

      // 3. Detect speaking flags with hangover
      const userAbove = (isLive || testingMic) && !muted && rawMicRms > MIC_RMS_THRESHOLD;
      if (userAbove) {
        lastUserSpeechAtRef.current = now;
      }
      const userSpeakingNow =
        lastUserSpeechAtRef.current !== null &&
        now - lastUserSpeechAtRef.current <= USER_HANGOVER_MS &&
        !muted &&
        (isLive || testingMic);

      const aiAbove = isLive && rawAiRms > AI_RMS_THRESHOLD;
      if (aiAbove) {
        lastAiSpeechAtRef.current = now;
      }
      const aiRmsSpeaking =
        lastAiSpeechAtRef.current !== null &&
        now - lastAiSpeechAtRef.current <= AI_HANGOVER_MS &&
        isLive;
      const aiSpeakingNow =
        isLive && (aiRmsSpeaking || now < aiOutputEventUntilRef.current);

      // 4. Accumulate VAD timers on ~100 ms cadence strictly while Live & unfrozen
      const vadElapsed = now - lastVadTickAtRef.current;
      if (vadElapsed >= VAD_TICK_MS) {
        lastVadTickAtRef.current = now;
        const dt = Math.min(250, vadElapsed);

        if (isLive && !frozenRef.current) {
          if (userAbove) {
            userTalkMsRef.current += dt;
            activeUserBurstMsRef.current += dt;
            currentAnswerMsRef.current += dt;
            // User barge-in clears pending thinking state immediately
            userTurnEndedAtRef.current = null;
            thinkingStartedAtRef.current = null;
            thinkingFromEventRef.current = false;
          } else if (currentAnswerMsRef.current > 0) {
            const silentMs =
              lastUserSpeechAtRef.current !== null
                ? now - lastUserSpeechAtRef.current
                : Number.POSITIVE_INFINITY;
            if (!aiSpeakingNow && silentMs <= ANSWER_PAUSE_BRIDGE_MS) {
              currentAnswerMsRef.current += dt;
            } else if (aiSpeakingNow || silentMs > ANSWER_PAUSE_BRIDGE_MS) {
              latchCurrentAnswerIfSubstantive();
            }
          }

          if (aiAbove) {
            aiTalkMsRef.current += dt;
            userTurnEndedAtRef.current = null;
            thinkingStartedAtRef.current = null;
            thinkingFromEventRef.current = false;
          }
        }
      }

      // 5. Resolve orb state machine
      let nextOrbState: OrbState = "idle";
      if (!isLive) {
        nextOrbState = "idle";
      } else if (aiSpeakingNow) {
        nextOrbState = "speaking";
        thinkingStartedAtRef.current = null;
        thinkingFromEventRef.current = false;
      } else {
        // Check event-driven thinking trigger first
        const eventThinking =
          userTurnEndedAtRef.current !== null && !userSpeakingNow;
        if (eventThinking && thinkingStartedAtRef.current === null) {
          thinkingStartedAtRef.current = now;
          thinkingFromEventRef.current = true;
        }

        // Generous fallback thinking rule (never triggered by brief 350-400 ms pauses)
        if (!eventThinking && thinkingStartedAtRef.current === null && !userSpeakingNow) {
          const silentMs =
            lastUserSpeechAtRef.current !== null
              ? now - lastUserSpeechAtRef.current
              : 0;
          if (
            activeUserBurstMsRef.current >= THINKING_MIN_USER_SPEECH_MS &&
            silentMs >= THINKING_FALLBACK_SILENCE_MS
          ) {
            thinkingStartedAtRef.current = now;
            thinkingFromEventRef.current = false;
          }
        }

        if (thinkingStartedAtRef.current !== null) {
          const heldMs = now - thinkingStartedAtRef.current;
          if (userSpeakingNow || heldMs > THINKING_MAX_HOLD_MS) {
            thinkingStartedAtRef.current = null;
            thinkingFromEventRef.current = false;
            userTurnEndedAtRef.current = null;
            nextOrbState = "listening";
          } else {
            nextOrbState = "thinking";
          }
        } else {
          nextOrbState = "listening";
        }
      }

      if (nextOrbState !== orbStateRef.current) {
        orbStateRef.current = nextOrbState;
        setOrbState(nextOrbState);
      }

      if (userSpeakingNow !== isUserSpeakingRef.current) {
        isUserSpeakingRef.current = userSpeakingNow;
        setIsUserSpeaking(userSpeakingNow);
      }

      // 6. Throttled HUD metrics sync (~250 ms while Live)
      if (isLive && !frozenRef.current && now - lastHudSyncAtRef.current >= HUD_SYNC_MS) {
        lastHudSyncAtRef.current = now;
        flushMetricsSnapshot();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [flushMetricsSnapshot, latchCurrentAnswerIfSubstantive]);

  return {
    orbState,
    isUserSpeaking,
    audioUnavailable,
    metrics,
    micLevelRef,
    aiLevelRef,
    micBandsRef,
    aiBandsRef,
    ensureAudioContextResumed,
    resetMetrics,
    freezeMetrics,
    notifyUserTurnEnded,
    notifyAiOutputStart,
    notifyAiAudioStop,
    notifyInterrupted,
  };
}
