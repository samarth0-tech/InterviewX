"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  GoogleGenAI,
  InteractionWebRTCTransport,
  type InteractionWebRTCConnection,
  type ServerEvent,
} from "@google/genai";
import {
  createInterviewSession,
  evaluateInterview,
  saveInterview,
  type EvaluationReport,
  type InterviewMode,
} from "@/lib/interviewApi";
import {
  formatTranscriptForClipboard,
  mergeCaptionTurns,
  RollingCaptionsManager,
  type TranscriptEntry,
} from "@/lib/captions";
import EvaluationReportCard from "@/components/EvaluationReportCard";
import InterviewHistoryPanel from "@/components/InterviewHistoryPanel";
import CameraPreviewPanel from "@/components/CameraPreviewPanel";
import AiAudioOrb from "@/components/AiAudioOrb";
import SpeechCoachingHud from "@/components/SpeechCoachingHud";
import SidebarNav, { type WorkspaceView } from "@/components/SidebarNav";
import TopHeader from "@/components/TopHeader";
import NewInterviewWorkspace from "@/components/NewInterviewWorkspace";
import LiveStudioCallBar from "@/components/LiveStudioCallBar";
import AudioDevicesPanel from "@/components/AudioDevicesPanel";
import { useAudioActivity } from "@/hooks/useAudioActivity";
import { computeSpeechTextMetrics } from "@/lib/speechMetrics";

type SessionStatus =
  | "Idle"
  | "Requesting Mic"
  | "Connecting"
  | "Live"
  | "Ending"
  | "Ended"
  | "Error";

interface MicDiagnostics {
  label: string;
  enabled: boolean;
  muted: boolean;
  readyState: string;
}

interface AudioDiagnosticsState {
  hasSrcObject: boolean;
  paused: boolean;
  muted: boolean;
  volume: number;
  remoteAudioTracks: number;
  playError: string | null;
}

interface WebRtcCounters {
  connectionState: string;
  iceConnectionState: string;
  outboundBytesSent: number | null;
  outboundPacketsSent: number | null;
  inboundBytesReceived: number | null;
  audioSenderCount: number;
  audioSenderTrackState: string;
  audioSenderTrackEnabled: string;
  audioSenderTrackMuted: string;
  audioTransceiverDirection: string;
  audioTransceiverCurrentDirection: string;
}

interface EventCounters {
  aiTranscriptEvents: number;
  userTranscriptEvents: number;
  lastEventType: string | null;
  lastError: string | null;
}

const TOPIC_OPTIONS = [
  "General Software Engineering",
  "DSA & Problem Solving",
  "DBMS & SQL",
  "Operating Systems",
  "HR & Behavioral",
] as const;

const STYLE_OPTIONS = [
  "Friendly Coach",
  "Standard Technical",
  "Tough Panelist",
] as const;

const MAX_SESSION_SECONDS = 600; // 10-minute safety cap

const INITIAL_AUDIO_DIAGNOSTICS: AudioDiagnosticsState = {
  hasSrcObject: false,
  paused: true,
  muted: false,
  volume: 1,
  remoteAudioTracks: 0,
  playError: null,
};

const INITIAL_WEBRTC_COUNTERS: WebRtcCounters = {
  connectionState: "new",
  iceConnectionState: "new",
  outboundBytesSent: null,
  outboundPacketsSent: null,
  inboundBytesReceived: null,
  audioSenderCount: 0,
  audioSenderTrackState: "N/A",
  audioSenderTrackEnabled: "N/A",
  audioSenderTrackMuted: "N/A",
  audioTransceiverDirection: "N/A",
  audioTransceiverCurrentDirection: "N/A",
};

const INITIAL_EVENT_COUNTERS: EventCounters = {
  aiTranscriptEvents: 0,
  userTranscriptEvents: 0,
  lastEventType: null,
  lastError: null,
};

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function getMicErrorMessage(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      return "Microphone permission was denied. Allow microphone access in your browser settings and try again.";
    }
    if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
      return "No microphone was found on this device. Connect a microphone or headset and try again.";
    }
    if (err.name === "NotReadableError") {
      return "Your microphone is currently in use by another application.";
    }
  }
  return err instanceof Error ? err.message : "Failed to access microphone.";
}

function getStatusBadgeClasses(status: SessionStatus): string {
  switch (status) {
    case "Live":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    case "Requesting Mic":
    case "Connecting":
    case "Ending":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    case "Error":
      return "border-rose-500/40 bg-rose-500/15 text-rose-300";
    case "Ended":
      return "border-sky-500/40 bg-sky-500/15 text-sky-300";
    default:
      return "border-zinc-700 bg-zinc-800/80 text-zinc-300";
  }
}

interface AudioDeviceOption {
  deviceId: string;
  label: string;
}

interface SinkIdAudioContext extends AudioContext {
  setSinkId?: (sinkId: string) => Promise<void>;
}

function stopTracksWithReason(
  stream: MediaStream | null,
  reason: string
): void {
  if (!stream) return;
  const tracks = stream.getTracks();
  console.debug("[InterviewX] stopping tracks:", reason, {
    count: tracks.length,
  });
  for (const track of tracks) {
    track.stop();
  }
}

async function fetchAudioDeviceSnapshot(): Promise<{
  inputs: AudioDeviceOption[];
  outputs: AudioDeviceOption[];
  canSetSinkId: boolean;
} | null> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== "function"
  ) {
    return null;
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  const inputs: AudioDeviceOption[] = [];
  const outputs: AudioDeviceOption[] = [];
  let micIdx = 1;
  let spkIdx = 1;
  for (const dev of devices) {
    if (dev.kind === "audioinput") {
      inputs.push({
        deviceId: dev.deviceId,
        label: dev.label || `Microphone ${micIdx++}`,
      });
    } else if (dev.kind === "audiooutput") {
      outputs.push({
        deviceId: dev.deviceId,
        label: dev.label || `Speaker ${spkIdx++}`,
      });
    }
  }
  const audioProto =
    typeof HTMLMediaElement !== "undefined"
      ? (HTMLMediaElement.prototype as unknown as { setSinkId?: unknown })
      : undefined;
  return {
    inputs,
    outputs,
    canSetSinkId: typeof audioProto?.setSinkId === "function",
  };
}

function readMicTrackInfo(stream: MediaStream | null): MicDiagnostics | null {
  const track = stream?.getAudioTracks()[0];
  if (!track) return null;
  return {
    label: track.label || "Default Microphone",
    enabled: track.enabled,
    muted: track.muted,
    readyState: track.readyState,
  };
}

export default function LiveInterviewClient() {
  const [mode, setMode] = useState<InterviewMode>("TOPIC");
  const [role, setRole] = useState("Software Engineering Intern");
  const [topic, setTopic] = useState<string>(TOPIC_OPTIONS[0]);
  const [resumeFocusArea, setResumeFocusArea] = useState<string>("");
  const [style, setStyle] = useState<string>(STYLE_OPTIONS[0]);
  const [resumeFileName, setResumeFileName] = useState<string | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [saveResumeText, setSaveResumeText] = useState(true);

  const [status, setStatus] = useState<SessionStatus>("Idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [copied, setCopied] = useState(false);

  // Shell navigation, diagnostics collapse, save & evaluation state
  const [activeView, setActiveView] = useState<WorkspaceView>("new");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedSessionId, setSavedSessionId] = useState<string | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evaluationReport, setEvaluationReport] = useState<EvaluationReport | null>(null);
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0);
  const [cameraStopSignal, setCameraStopSignal] = useState(0);
  const [liveMicStream, setLiveMicStream] = useState<MediaStream | null>(null);
  const [testMicStream, setTestMicStream] = useState<MediaStream | null>(null);
  const [remoteAiStream, setRemoteAiStream] = useState<MediaStream | null>(null);

  // Audio Diagnostics state
  const [isTestingMic, setIsTestingMic] = useState(false);
  const [micLevelPercent, setMicLevelPercent] = useState(0);
  const [micDiagnostics, setMicDiagnostics] = useState<MicDiagnostics | null>(null);
  const [micEndedReason, setMicEndedReason] = useState<string | null>(null);
  const [speakerTestStatus, setSpeakerTestStatus] = useState<string | null>(null);
  const [micDevices, setMicDevices] = useState<AudioDeviceOption[]>([]);
  const [speakerDevices, setSpeakerDevices] = useState<AudioDeviceOption[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>("");
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string>("");
  const [supportsSinkId, setSupportsSinkId] = useState(false);
  const [audioDiagnostics, setAudioDiagnostics] = useState<AudioDiagnosticsState>(
    INITIAL_AUDIO_DIAGNOSTICS
  );
  const [webrtcCounters, setWebrtcCounters] = useState<WebRtcCounters>(
    INITIAL_WEBRTC_COUNTERS
  );
  const [eventCounters, setEventCounters] = useState<EventCounters>(
    INITIAL_EVENT_COUNTERS
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const testMicStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const transportRef = useRef<InteractionWebRTCTransport | null>(null);
  const connectionRef = useRef<InteractionWebRTCConnection | null>(null);
  const captionsRef = useRef<RollingCaptionsManager>(new RollingCaptionsManager());

  const audioContextRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const diagnosticsIntervalRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const safetyTimeoutRef = useRef<number | null>(null);
  const endingPromiseRef = useRef<Promise<void> | null>(null);
  const cancelledBeforeConnectRef = useRef(false);
  const stoppingLiveTrackRef = useRef(false);
  const statusRef = useRef<SessionStatus>("Idle");
  const autoSavedRef = useRef(false);
  const elapsedSecondsRef = useRef(0);
  const activeModelRef = useRef<string | null>(null);
  const sessionStartedRef = useRef(false);
  const transcriptSourceRef = useRef<Map<string, "user" | "ai">>(new Map());

  const audioActivity = useAudioActivity({
    sessionStatus: status,
    localMicStream: liveMicStream ?? testMicStream,
    remoteAiStream,
    isMicMuted: isMuted,
    isLocalMicTest: status !== "Live" && testMicStream !== null,
  });
  const {
    ensureAudioContextResumed,
    resetMetrics: resetAudioMetrics,
    freezeMetrics: freezeAudioMetrics,
    notifyUserTurnEnded,
    notifyAiOutputStart,
    notifyAiAudioStop,
    notifyInterrupted,
  } = audioActivity;

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    elapsedSecondsRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  useEffect(() => {
    activeModelRef.current = activeModel;
  }, [activeModel]);

  const persistCompletedSession = useCallback(async () => {
    if (autoSavedRef.current) return;
    const mergedTurns = mergeCaptionTurns(captionsRef.current.getEntries());
    if (mergedTurns.length === 0) return;

    autoSavedRef.current = true;
    setSaveState("saving");
    setSaveError(null);

    try {
      const effectiveTopic =
        mode === "RESUME"
          ? resumeFocusArea.trim() || "General Software Engineering"
          : topic;
      const saved = await saveInterview({
        mode,
        role: role.trim() || "Software Engineering Intern",
        topic: effectiveTopic,
        style,
        model: activeModelRef.current || "gemini-live-1",
        resumeFileName: mode === "RESUME" ? resumeFileName : null,
        resumeText:
          mode === "RESUME" && saveResumeText && resumeText.trim().length > 0
            ? resumeText.trim()
            : null,
        durationSeconds: elapsedSecondsRef.current,
        endedAt: new Date().toISOString(),
        turns: mergedTurns.map((turn) => ({
          speaker: turn.speaker === "user" ? "USER" : "AI",
          text: turn.text,
          timestamp: turn.timestamp,
        })),
      });
      setSavedSessionId(saved.id);
      setSaveState("saved");
      setHistoryRefreshSignal((prev) => prev + 1);
    } catch (err) {
      autoSavedRef.current = false;
      setSaveState("error");
      setSaveError(
        err instanceof Error ? err.message : "Failed to save interview session."
      );
    }
  }, [mode, role, topic, resumeFocusArea, style, resumeFileName, resumeText, saveResumeText]);

  const refreshAudioDevices = useCallback(async () => {
    try {
      const snapshot = await fetchAudioDeviceSnapshot();
      if (!snapshot) return;
      setMicDevices(snapshot.inputs);
      setSpeakerDevices(snapshot.outputs);
      setSupportsSinkId(snapshot.canSetSinkId);
    } catch (err) {
      console.debug("[InterviewX] enumerateDevices failed:", err);
    }
  }, []);

  useEffect(() => {
    const mediaDevices =
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.enumerateDevices !== "function") {
      return;
    }

    let cancelled = false;
    const loadDevices = () => {
      void fetchAudioDeviceSnapshot()
        .then((snapshot) => {
          if (cancelled || !snapshot) return;
          setMicDevices(snapshot.inputs);
          setSpeakerDevices(snapshot.outputs);
          setSupportsSinkId(snapshot.canSetSinkId);
        })
        .catch((err) => {
          console.debug("[InterviewX] enumerateDevices failed:", err);
        });
    };

    loadDevices();
    if (typeof mediaDevices.addEventListener !== "function") {
      return () => {
        cancelled = true;
      };
    }
    mediaDevices.addEventListener("devicechange", loadDevices);
    return () => {
      cancelled = true;
      mediaDevices.removeEventListener("devicechange", loadDevices);
    };
  }, []);

  const syncTranscript = useCallback(() => {
    setTranscript(captionsRef.current.getEntries());
  }, []);

  const stopMicMeter = useCallback(async () => {
    if (meterRafRef.current !== null) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    const ctx = audioContextRef.current;
    audioContextRef.current = null;
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // Ignore close errors if context is already closed.
      }
    }
    setMicLevelPercent(0);
  }, []);

  const startMicMeter = useCallback(
    (stream: MediaStream) => {
      void stopMicMeter();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        audioContextRef.current = ctx;
        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        // Connect mic -> analyser ONLY (never to ctx.destination to prevent echo).
        source.connect(analyser);

        const buffer = new Uint8Array(analyser.fftSize);
        const updateLevel = () => {
          if (audioContextRef.current !== ctx) return;
          analyser.getByteTimeDomainData(buffer);
          let sumSquares = 0;
          for (let i = 0; i < buffer.length; i += 1) {
            const normalized = (buffer[i] - 128) / 128;
            sumSquares += normalized * normalized;
          }
          const rms = Math.sqrt(sumSquares / buffer.length);
          const pct = Math.min(100, Math.round(rms * 350));
          setMicLevelPercent(pct);
          meterRafRef.current = window.requestAnimationFrame(updateLevel);
        };
        meterRafRef.current = window.requestAnimationFrame(updateLevel);
      } catch (err) {
        console.debug("[InterviewX] Mic level meter unavailable:", err);
      }
    },
    [stopMicMeter]
  );

  const stopTestMic = useCallback(async () => {
    if (testMicStreamRef.current) {
      stopTracksWithReason(testMicStreamRef.current, "stopTestMic");
      testMicStreamRef.current = null;
    }
    setTestMicStream(null);
    await stopMicMeter();
    setIsTestingMic(false);
    if (!streamRef.current) {
      setMicDiagnostics(null);
    }
  }, [stopMicMeter]);

  const clearTimers = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (safetyTimeoutRef.current !== null) {
      window.clearTimeout(safetyTimeoutRef.current);
      safetyTimeoutRef.current = null;
    }
    if (diagnosticsIntervalRef.current !== null) {
      window.clearInterval(diagnosticsIntervalRef.current);
      diagnosticsIntervalRef.current = null;
    }
  }, []);

  const stopLocalMediaAndAudio = useCallback(() => {
    void stopMicMeter();
    if (streamRef.current) {
      stoppingLiveTrackRef.current = true;
      stopTracksWithReason(streamRef.current, "stopLocalMediaAndAudio");
      streamRef.current = null;
      stoppingLiveTrackRef.current = false;
    }
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
    peerConnectionRef.current = null;
  }, [stopMicMeter]);

  const forceCloseTransport = useCallback(() => {
    if (transportRef.current) {
      try {
        transportRef.current.close();
      } catch {
        // Ignore cleanup errors when transport is already closed.
      }
      transportRef.current = null;
    }
  }, []);

  const attemptRemoteAudioPlay = useCallback(async (sourceLabel: string) => {
    const audioEl = audioRef.current;
    if (!audioEl) return;
    audioEl.muted = false;
    audioEl.volume = 1;

    if (!audioEl.srcObject) {
      if (sourceLabel === "manual-fallback") {
        setAudioDiagnostics((prev) => ({
          ...prev,
          hasSrcObject: false,
          paused: audioEl.paused,
          muted: audioEl.muted,
          volume: audioEl.volume,
          playError: "No remote audio stream attached yet.",
        }));
      }
      return;
    }

    if (!audioEl.paused && sourceLabel !== "manual-fallback") {
      setAudioDiagnostics((prev) => ({
        ...prev,
        paused: audioEl.paused,
        muted: audioEl.muted,
        volume: audioEl.volume,
        hasSrcObject: true,
        playError: null,
      }));
      return;
    }

    try {
      await audioEl.play();
      console.debug(`[InterviewX] audio.play() succeeded (${sourceLabel})`);
      setAudioDiagnostics((prev) => ({
        ...prev,
        paused: audioEl.paused,
        muted: audioEl.muted,
        volume: audioEl.volume,
        hasSrcObject: Boolean(audioEl.srcObject),
        playError: null,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.debug(`[InterviewX] audio.play() rejected (${sourceLabel}): ${msg}`);
      setAudioDiagnostics((prev) => ({
        ...prev,
        paused: audioEl.paused,
        muted: audioEl.muted,
        volume: audioEl.volume,
        hasSrcObject: Boolean(audioEl.srcObject),
        playError: msg,
      }));
    }
  }, []);

  const endInterview = useCallback(
    async (options?: { reason?: string; targetStatus?: "Ended" | "Error" }) => {
      cancelledBeforeConnectRef.current = true;

      if (endingPromiseRef.current) {
        return endingPromiseRef.current;
      }

      const runCleanup = async () => {
        clearTimers();
        const conn = connectionRef.current;
        const nextStatus = options?.targetStatus ?? "Ended";

        if (conn) {
          setStatus("Ending");
          try {
            await Promise.race([
              conn.complete(),
              new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
            ]);
          } catch {
            // Fall back to detach/close below if connection already dropped.
          }
          try {
            conn.detach();
          } catch {
            // Already closed.
          }
          connectionRef.current = null;
        }

        forceCloseTransport();
        stopLocalMediaAndAudio();
        setLiveMicStream(null);
        setRemoteAiStream(null);
        transcriptSourceRef.current.clear();
        captionsRef.current.finalizeAll();
        syncTranscript();
        freezeAudioMetrics();
        setIsMuted(false);

        if (options?.reason) {
          if (nextStatus === "Error") {
            setErrorMessage(options.reason);
            setEventCounters((prev) => ({ ...prev, lastError: options.reason ?? null }));
          } else {
            setNoticeMessage(options.reason);
          }
        }
        setStatus(nextStatus);

        if (nextStatus === "Ended") {
          setCameraStopSignal((prev) => prev + 1);
          if (sessionStartedRef.current) {
            sessionStartedRef.current = false;
            void persistCompletedSession();
          }
        }
      };

      endingPromiseRef.current = runCleanup().finally(() => {
        endingPromiseRef.current = null;
      });

      return endingPromiseRef.current;
    },
    [
      clearTimers,
      forceCloseTransport,
      freezeAudioMetrics,
      persistCompletedSession,
      stopLocalMediaAndAudio,
      syncTranscript,
    ]
  );

  // Auto-scroll captions panel when transcript grows
  useEffect(() => {
    const el = transcriptContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [transcript]);

  // Synchronous best-effort cleanup on true unmount or page close/refresh.
  // Note: Only tear down if active streams/connections actually exist so React Strict Mode
  // initial mount/unmount checks never leave stale flags.
  useEffect(() => {
    const cleanupActiveResources = () => {
      if (
        !connectionRef.current &&
        !transportRef.current &&
        !streamRef.current &&
        !testMicStreamRef.current
      ) {
        return;
      }
      cancelledBeforeConnectRef.current = true;
      clearTimers();
      try {
        void connectionRef.current?.complete();
      } catch {
        // Ignore
      }
      try {
        connectionRef.current?.detach();
      } catch {
        // Ignore
      }
      connectionRef.current = null;
      forceCloseTransport();
      stopLocalMediaAndAudio();
      if (testMicStreamRef.current) {
        stopTracksWithReason(testMicStreamRef.current, "cleanupActiveResources-testMic");
        testMicStreamRef.current = null;
      }
    };

    window.addEventListener("beforeunload", cleanupActiveResources);
    return () => {
      window.removeEventListener("beforeunload", cleanupActiveResources);
      cleanupActiveResources();
    };
  }, [clearTimers, forceCloseTransport, stopLocalMediaAndAudio]);

  const startDiagnosticsPolling = useCallback(() => {
    if (diagnosticsIntervalRef.current !== null) {
      window.clearInterval(diagnosticsIntervalRef.current);
    }
    diagnosticsIntervalRef.current = window.setInterval(() => {
      setMicDiagnostics(readMicTrackInfo(streamRef.current));

      const audioEl = audioRef.current;
      const transport = transportRef.current;
      const remoteStream = (transport?.remoteMediaStream as MediaStream | undefined) ?? null;
      if (remoteStream) {
        setRemoteAiStream((prev) => (prev === remoteStream ? prev : remoteStream));
      }
      const remoteAudioTracks = remoteStream
        ? remoteStream.getAudioTracks().length
        : 0;

      if (audioEl) {
        setAudioDiagnostics((prev) => ({
          ...prev,
          hasSrcObject: Boolean(audioEl.srcObject),
          paused: audioEl.paused,
          muted: audioEl.muted,
          volume: audioEl.volume,
          remoteAudioTracks,
        }));
      }

      const pc = peerConnectionRef.current;
      if (pc) {
        const transceivers =
          typeof pc.getTransceivers === "function" ? pc.getTransceivers() : [];
        const audioTransceivers = transceivers.filter(
          (t) =>
            t.sender?.track?.kind === "audio" ||
            t.receiver?.track?.kind === "audio"
        );
        const primaryAudioTransceiver = audioTransceivers[0];
        const senders =
          typeof pc.getSenders === "function" ? pc.getSenders() : [];
        const audioSenders = audioTransceivers.length > 0
          ? audioTransceivers.map((t) => t.sender)
          : senders.filter((s) => s.track?.kind === "audio");
        const primarySender = audioSenders[0];

        const senderTrack = primarySender?.track ?? null;
        const senderTrackState = senderTrack ? senderTrack.readyState : "null";
        const senderTrackEnabled = senderTrack
          ? String(senderTrack.enabled)
          : "N/A";
        const senderTrackMuted = senderTrack
          ? String(senderTrack.muted)
          : "N/A";
        const transceiverDirection = primaryAudioTransceiver?.direction ?? "N/A";
        const transceiverCurrentDirection =
          primaryAudioTransceiver?.currentDirection ?? "null";

        void pc
          .getStats()
          .then((report) => {
            let outboundBytesSent: number | null = null;
            let outboundPacketsSent: number | null = null;
            let inboundBytesReceived: number | null = null;
            report.forEach((stat) => {
              const statKind =
                (stat as { kind?: string; mediaType?: string }).kind ??
                (stat as { mediaType?: string }).mediaType;
              if (stat.type === "outbound-rtp" && statKind === "audio") {
                const outboundStat = stat as RTCOutboundRtpStreamStats;
                if (typeof outboundStat.bytesSent === "number") {
                  outboundBytesSent =
                    (outboundBytesSent ?? 0) + outboundStat.bytesSent;
                }
                if (typeof outboundStat.packetsSent === "number") {
                  outboundPacketsSent =
                    (outboundPacketsSent ?? 0) + outboundStat.packetsSent;
                }
              } else if (stat.type === "inbound-rtp" && statKind === "audio") {
                const bytes = (stat as RTCInboundRtpStreamStats).bytesReceived;
                if (typeof bytes === "number") {
                  inboundBytesReceived = (inboundBytesReceived ?? 0) + bytes;
                }
              }
            });
            setWebrtcCounters({
              connectionState: pc.connectionState,
              iceConnectionState: pc.iceConnectionState,
              outboundBytesSent,
              outboundPacketsSent,
              inboundBytesReceived,
              audioSenderCount: audioSenders.length,
              audioSenderTrackState: senderTrackState,
              audioSenderTrackEnabled: senderTrackEnabled,
              audioSenderTrackMuted: senderTrackMuted,
              audioTransceiverDirection: transceiverDirection,
              audioTransceiverCurrentDirection: transceiverCurrentDirection,
            });
          })
          .catch(() => {
            setWebrtcCounters((prev) => ({
              ...prev,
              connectionState: pc.connectionState,
              iceConnectionState: pc.iceConnectionState,
              audioSenderCount: audioSenders.length,
              audioSenderTrackState: senderTrackState,
              audioSenderTrackEnabled: senderTrackEnabled,
              audioSenderTrackMuted: senderTrackMuted,
              audioTransceiverDirection: transceiverDirection,
              audioTransceiverCurrentDirection: transceiverCurrentDirection,
            }));
          });
      }
    }, 1000);
  }, []);

  const consumeEvents = useCallback(
    async (connection: InteractionWebRTCConnection) => {
      try {
        for await (const event of connection.receive()) {
          if (connectionRef.current !== connection) {
            break;
          }

          const serverEvent = event as ServerEvent;
          setEventCounters((prev) => ({
            ...prev,
            lastEventType: serverEvent.event_type,
          }));

          switch (serverEvent.event_type) {
            case "output.transcript.start": {
              console.debug("[InterviewX] transcript.start", {
                transcriptId: serverEvent.transcript_id,
                source: serverEvent.source,
              });
              const isUser =
                serverEvent.source?.trim().toLowerCase() === "user";
              if (serverEvent.transcript_id) {
                transcriptSourceRef.current.set(
                  serverEvent.transcript_id,
                  isUser ? "user" : "ai"
                );
              }
              if (!isUser) {
                notifyAiOutputStart();
              }
              setEventCounters((prev) => ({
                ...prev,
                aiTranscriptEvents: prev.aiTranscriptEvents + (isUser ? 0 : 1),
                userTranscriptEvents:
                  prev.userTranscriptEvents + (isUser ? 1 : 0),
              }));
              captionsRef.current.startTranscript(
                serverEvent.transcript_id,
                serverEvent.source
              );
              syncTranscript();
              break;
            }
            case "output.transcript.delta": {
              captionsRef.current.applyDelta({
                transcriptId: serverEvent.transcript_id,
                text: serverEvent.text,
                transcriptionType: serverEvent.transcription_type,
              });
              syncTranscript();
              break;
            }
            case "output.transcript.stop": {
              const sourceRole = serverEvent.transcript_id
                ? transcriptSourceRef.current.get(serverEvent.transcript_id)
                : undefined;
              if (serverEvent.transcript_id) {
                transcriptSourceRef.current.delete(serverEvent.transcript_id);
              }
              if (sourceRole === "user") {
                notifyUserTurnEnded();
              }
              captionsRef.current.stopTranscript(serverEvent.transcript_id);
              syncTranscript();
              break;
            }
            case "output.audio.start": {
              notifyAiOutputStart();
              break;
            }
            case "output.audio.stop": {
              notifyAiAudioStop();
              break;
            }
            case "output.interrupted": {
              console.debug("[InterviewX] output.interrupted");
              notifyInterrupted();
              captionsRef.current.handleInterrupted();
              syncTranscript();
              break;
            }
            case "error": {
              const msg =
                serverEvent.error?.message ||
                "The live interview session encountered an upstream error.";
              setEventCounters((prev) => ({ ...prev, lastError: msg }));
              await endInterview({ reason: msg, targetStatus: "Error" });
              return;
            }
            case "interaction.completed":
            case "interaction.cancelled": {
              await endInterview({ targetStatus: "Ended" });
              return;
            }
            case "interaction.requires_reconnection": {
              await endInterview({
                reason: "Session ended because server requested reconnection.",
                targetStatus: "Ended",
              });
              return;
            }
            default:
              break;
          }
        }

        if (connectionRef.current === connection) {
          await endInterview({ targetStatus: "Ended" });
        }
      } catch (err) {
        if (connectionRef.current === connection && !cancelledBeforeConnectRef.current) {
          const message =
            err instanceof Error
              ? err.message
              : "Live audio connection was interrupted.";
          setEventCounters((prev) => ({ ...prev, lastError: message }));
          await endInterview({ reason: message, targetStatus: "Error" });
        }
      }
    },
    [
      endInterview,
      notifyAiAudioStop,
      notifyAiOutputStart,
      notifyInterrupted,
      notifyUserTurnEnded,
      syncTranscript,
    ]
  );

  const handleToggleTestMic = async () => {
    if (isTestingMic) {
      await stopTestMic();
      return;
    }
    if (
      status === "Requesting Mic" ||
      status === "Connecting" ||
      status === "Live" ||
      status === "Ending"
    ) {
      return;
    }

    setErrorMessage(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setErrorMessage(
        "Microphone capture is not supported in this browser or context (requires localhost or HTTPS)."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(selectedMicId ? { deviceId: { exact: selectedMicId } } : {}),
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      testMicStreamRef.current = stream;
      setTestMicStream(stream);
      void ensureAudioContextResumed();
      setMicDiagnostics(readMicTrackInfo(stream));
      setIsTestingMic(true);
      startMicMeter(stream);
      void refreshAudioDevices();
    } catch (err) {
      setErrorMessage(getMicErrorMessage(err));
    }
  };

  const handleTestSpeaker = async () => {
    setSpeakerTestStatus(null);
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) {
      setSpeakerTestStatus("Web Audio API is not supported in this browser.");
      return;
    }

    try {
      const ctx = new AudioCtx() as SinkIdAudioContext;
      if (selectedSpeakerId && typeof ctx.setSinkId === "function") {
        await ctx.setSinkId(selectedSpeakerId);
      }
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(440, ctx.currentTime);

      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);

      oscillator.connect(gain);
      gain.connect(ctx.destination);

      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.42);

      setSpeakerTestStatus("Played 440 Hz beep (0.4s).");
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 550);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSpeakerTestStatus(`Beep failed: ${msg}`);
    }
  };

  const handleSpeakerDeviceChange = async (nextSinkId: string) => {
    setSelectedSpeakerId(nextSinkId);
    const audioEl = audioRef.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (audioEl && typeof audioEl.setSinkId === "function") {
      try {
        await audioEl.setSinkId(nextSinkId);
        console.debug("[InterviewX] audio.setSinkId succeeded:", nextSinkId || "default");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setAudioDiagnostics((prev) => ({ ...prev, playError: `setSinkId: ${msg}` }));
      }
    }
  };

  const handleStartInterview = async () => {
    if (
      status === "Requesting Mic" ||
      status === "Connecting" ||
      status === "Live" ||
      status === "Ending"
    ) {
      return;
    }

    // Stop local mic test cleanly and await AudioContext close before opening WebRTC mic stream
    if (isTestingMic || testMicStreamRef.current) {
      await stopTestMic();
    }

    // Prepare <audio> element synchronously within user-click gesture
    if (audioRef.current) {
      audioRef.current.muted = false;
      audioRef.current.volume = 1;
      const sinkAudio = audioRef.current as HTMLAudioElement & {
        setSinkId?: (id: string) => Promise<void>;
      };
      if (selectedSpeakerId && typeof sinkAudio.setSinkId === "function") {
        void sinkAudio.setSinkId(selectedSpeakerId).catch(() => {});
      }
    }

    cancelledBeforeConnectRef.current = false;
    stoppingLiveTrackRef.current = false;
    autoSavedRef.current = false;
    sessionStartedRef.current = false;
    transcriptSourceRef.current.clear();
    void ensureAudioContextResumed();
    resetAudioMetrics();
    setLiveMicStream(null);
    setRemoteAiStream(null);
    setErrorMessage(null);
    setNoticeMessage(null);
    setMicEndedReason(null);
    setSaveState("idle");
    setSaveError(null);
    setSavedSessionId(null);
    setEvaluationReport(null);
    setEvalError(null);
    setCopied(false);
    setIsMuted(false);
    setElapsedSeconds(0);
    setAudioDiagnostics(INITIAL_AUDIO_DIAGNOSTICS);
    setWebrtcCounters(INITIAL_WEBRTC_COUNTERS);
    setEventCounters(INITIAL_EVENT_COUNTERS);
    captionsRef.current.reset();
    setTranscript([]);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setStatus("Error");
      setErrorMessage(
        "Microphone capture is not supported in this browser or context (requires localhost or HTTPS)."
      );
      return;
    }

    setStatus("Requesting Mic");
    setActiveView("studio");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(selectedMicId ? { deviceId: { exact: selectedMicId } } : {}),
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      setStatus("Error");
      setErrorMessage(getMicErrorMessage(err));
      return;
    }

    if (cancelledBeforeConnectRef.current) {
      stopTracksWithReason(stream, "cancelledBeforeConnect-after-getUserMedia");
      return;
    }

    const liveAudioTrack = stream.getAudioTracks()[0];
    if (liveAudioTrack) {
      liveAudioTrack.addEventListener("ended", () => {
        if (stoppingLiveTrackRef.current) {
          return;
        }
        const timestamp = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        console.warn("[InterviewX] Local mic track ended unexpectedly", {
          label: liveAudioTrack.label,
          readyState: liveAudioTrack.readyState,
          muted: liveAudioTrack.muted,
          timestamp,
        });
        setMicEndedReason(
          `ended while ${statusRef.current} at ${timestamp} — possible Bluetooth/OS disconnect or code stop()`
        );
        setMicDiagnostics(readMicTrackInfo(stream));
      });
    }

    streamRef.current = stream;
    setLiveMicStream(stream);
    setMicDiagnostics(readMicTrackInfo(stream));
    startMicMeter(stream);
    void refreshAudioDevices();
    setStatus("Connecting");

    try {
      const trimmedResume = resumeText.trim();
      const effectiveTopic =
        mode === "RESUME"
          ? resumeFocusArea.trim() || "General Software Engineering"
          : topic;
      const sessionCreds = await createInterviewSession({
        mode,
        role: role.trim() || "Software Engineering Intern",
        topic: effectiveTopic,
        style,
        ...(mode === "RESUME"
          ? {
              resumeFileName: resumeFileName || undefined,
              resumeText: trimmedResume,
            }
          : {}),
      });

      if (cancelledBeforeConnectRef.current) {
        stopLocalMediaAndAudio();
        return;
      }

      setActiveModel(sessionCreds.model);

      const clientAi = new GoogleGenAI({
        apiKey: sessionCreds.authToken,
        apiVersion: "v1beta",
      });

      const transport = new InteractionWebRTCTransport({
        mediaStream: stream,
        audioElement: audioRef.current,
        onPeerConnection: (pc) => {
          const rtcPc = pc as unknown as RTCPeerConnection;
          peerConnectionRef.current = rtcPc;

          rtcPc.addEventListener("connectionstatechange", () => {
            console.debug(
              "[InterviewX] pc.connectionState:",
              rtcPc.connectionState
            );
            setWebrtcCounters((prev) => ({
              ...prev,
              connectionState: rtcPc.connectionState,
            }));
          });

          rtcPc.addEventListener("iceconnectionstatechange", () => {
            console.debug(
              "[InterviewX] pc.iceConnectionState:",
              rtcPc.iceConnectionState
            );
            setWebrtcCounters((prev) => ({
              ...prev,
              iceConnectionState: rtcPc.iceConnectionState,
            }));
          });

          rtcPc.addEventListener("track", (trackEvent) => {
            console.debug("[InterviewX] remote track arrived:", {
              kind: trackEvent.track?.kind,
              readyState: trackEvent.track?.readyState,
              muted: trackEvent.track?.muted,
              streamCount: trackEvent.streams?.length ?? 0,
            });
            if (trackEvent.track?.kind === "audio") {
              const incomingStream = trackEvent.streams?.[0] ?? null;
              if (incomingStream) {
                setRemoteAiStream((prev) =>
                  prev === incomingStream ? prev : incomingStream
                );
              }
              // Give InteractionWebRTCTransport.syncMediaElements a tick to attach srcObject,
              // then verify playback and surface any autoplay rejection.
              window.setTimeout(() => {
                const fallbackStream =
                  (transportRef.current?.remoteMediaStream as
                    | MediaStream
                    | undefined) ?? null;
                if (fallbackStream) {
                  setRemoteAiStream((prev) =>
                    prev === fallbackStream ? prev : fallbackStream
                  );
                }
                void attemptRemoteAudioPlay("remote-track");
              }, 50);
            }
          });
        },
      });
      transportRef.current = transport;

      const connection = await clientAi.interactions.connect(
        sessionCreds.interactionId,
        {
          transport,
          api_version: "v1beta",
        },
        { timeout_ms: 30_000 }
      );

      if (cancelledBeforeConnectRef.current) {
        try {
          await connection.complete();
        } catch {
          // Ignore
        }
        connection.detach();
        forceCloseTransport();
        stopLocalMediaAndAudio();
        return;
      }

      connectionRef.current = connection;
      sessionStartedRef.current = true;
      setStatus("Live");
      startDiagnosticsPolling();
      void attemptRemoteAudioPlay("post-connect");

      // Start elapsed timer & 10-minute safety auto-stop
      const startedAt = Date.now();
      timerIntervalRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        setElapsedSeconds(secs);
      }, 1000);

      safetyTimeoutRef.current = window.setTimeout(() => {
        void endInterview({
          reason: "Session ended automatically at the 10-minute safety limit.",
          targetStatus: "Ended",
        });
      }, MAX_SESSION_SECONDS * 1000);

      void consumeEvents(connection);

      // Only send a discrete opening text turn on gemini-live-1;
      // gemini-live-duplex-1 does not support mid-session discrete text turns.
      if (sessionCreds.model === "gemini-live-1") {
        try {
          await connection.send(
            "Hello, I am ready for my mock interview. Please greet me briefly and ask your first question."
          );
        } catch (nudgeErr) {
          const reason =
            nudgeErr instanceof Error ? nudgeErr.message : "unknown error";
          console.warn(`[InterviewX] Opening greeting nudge skipped: ${reason}`);
        }
      }
    } catch (err) {
      clearTimers();
      forceCloseTransport();
      stopLocalMediaAndAudio();
      setLiveMicStream(null);
      setRemoteAiStream(null);
      transcriptSourceRef.current.clear();
      freezeAudioMetrics();
      const message =
        err instanceof Error
          ? err.message
          : "Unable to connect to the live interview session.";
      setErrorMessage(message);
      setEventCounters((prev) => ({ ...prev, lastError: message }));
      setStatus("Error");
    }
  };

  const handleToggleMute = () => {
    const transport = transportRef.current;
    if (!transport || status !== "Live") return;
    const nextMuted = !isMuted;
    transport.setAudioEnabled(!nextMuted);
    setIsMuted(nextMuted);
    setMicDiagnostics(readMicTrackInfo(streamRef.current));
  };

  const handleCopyTranscript = async () => {
    if (transcript.length === 0) return;
    try {
      await navigator.clipboard.writeText(formatTranscriptForClipboard(transcript));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMessage("Could not copy transcript to clipboard.");
    }
  };

  const handleNewSession = () => {
    if (
      status === "Live" ||
      status === "Connecting" ||
      status === "Requesting Mic" ||
      status === "Ending"
    ) {
      return;
    }
    captionsRef.current.reset();
    autoSavedRef.current = false;
    sessionStartedRef.current = false;
    transcriptSourceRef.current.clear();
    resetAudioMetrics();
    setLiveMicStream(null);
    setRemoteAiStream(null);
    setTranscript([]);
    setElapsedSeconds(0);
    setErrorMessage(null);
    setNoticeMessage(null);
    setSaveState("idle");
    setSaveError(null);
    setSavedSessionId(null);
    setEvaluationReport(null);
    setEvalError(null);
    setCopied(false);
    setAudioDiagnostics(INITIAL_AUDIO_DIAGNOSTICS);
    setWebrtcCounters(INITIAL_WEBRTC_COUNTERS);
    setEventCounters(INITIAL_EVENT_COUNTERS);
    setStatus("Idle");
    setActiveView("new");
  };

  const handleGenerateEvaluation = async () => {
    if (!savedSessionId || isEvaluating) return;
    setIsEvaluating(true);
    setEvalError(null);
    try {
      const report = await evaluateInterview(savedSessionId);
      setEvaluationReport(report);
      setHistoryRefreshSignal((prev) => prev + 1);
    } catch (err) {
      setEvalError(
        err instanceof Error
          ? err.message
          : "Failed to generate AI evaluation report."
      );
    } finally {
      setIsEvaluating(false);
    }
  };

  const isBusyOrActive =
    status === "Requesting Mic" ||
    status === "Connecting" ||
    status === "Live" ||
    status === "Ending";

  const resumeReady = mode === "TOPIC" || resumeText.trim().length >= 100;
  const canStart =
    (status === "Idle" || status === "Ended" || status === "Error") && resumeReady;
  const canEnd =
    status === "Requesting Mic" ||
    status === "Connecting" ||
    status === "Live";

  const displayTurns = useMemo(() => mergeCaptionTurns(transcript), [transcript]);
  const textMetrics = useMemo(
    () => computeSpeechTextMetrics(displayTurns),
    [displayTurns]
  );
  const hasSubstantiveUserTurn = displayTurns.some(
    (turn) => turn.speaker === "user" && turn.text.trim().length >= 5
  );
  const showDiagnosticsBody =
    diagnosticsExpanded ||
    Boolean(micEndedReason) ||
    Boolean(audioDiagnostics.playError);

  const showActiveCallBar = activeView !== "studio" && isBusyOrActive;
  const showMicTestBar =
    activeView !== "audio" && testMicStream !== null && !isBusyOrActive;

  const sidebarModelLabel = activeModel || "gemini-live-1";
  const selectedMicLabel =
    micDevices.find((dev) => dev.deviceId === selectedMicId)?.label ||
    "System Default Microphone";

  return (
    <div className="flex min-h-screen bg-[#09090b] text-zinc-100">
      {/* Single permanently mounted remote WebRTC audio playback element */}
      <audio
        ref={audioRef}
        autoPlay
        playsInline
        muted={false}
        className="hidden"
      />

      <SidebarNav
        activeView={activeView}
        onSelectView={setActiveView}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        isMobileOpen={isMobileNavOpen}
        onCloseMobile={() => setIsMobileNavOpen(false)}
        menuButtonRef={menuButtonRef}
        sessionStatus={status}
        modelLabel={sidebarModelLabel}
        isCameraActive={isCameraActive}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopHeader
          activeView={activeView}
          mode={mode}
          resumeFileName={resumeFileName}
          status={status}
          elapsedSeconds={elapsedSeconds}
          maxSessionSeconds={MAX_SESSION_SECONDS}
          isMobileNavOpen={isMobileNavOpen}
          onOpenMobileNav={() => setIsMobileNavOpen(true)}
          menuButtonRef={menuButtonRef}
        />

        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 py-5 sm:px-6">
          {/* Persistent Active Interview Control Bar (away from Live Studio) */}
          {showActiveCallBar && (
            <div
              role="region"
              aria-label="Active interview controls"
              className="sticky top-14 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-zinc-900/95 px-4 py-2.5 shadow-lg backdrop-blur-sm"
            >
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span
                  aria-live="polite"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium ${getStatusBadgeClasses(
                    status
                  )}`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      status === "Live"
                        ? "animate-pulse bg-emerald-400 motion-reduce:animate-none"
                        : "bg-amber-400"
                    }`}
                  />
                  {status}
                </span>
                <span className="font-mono text-zinc-300">
                  {formatDuration(elapsedSeconds)} / {formatDuration(MAX_SESSION_SECONDS)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  disabled={status !== "Live"}
                  aria-pressed={isMuted}
                  className={`inline-flex min-h-8 items-center rounded-lg border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 ${
                    isMuted
                      ? "border-amber-500/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                      : "border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
                  }`}
                >
                  {isMuted ? "Unmute" : "Mute"}
                </button>
                <button
                  type="button"
                  onClick={() => void endInterview({ targetStatus: "Ended" })}
                  disabled={status === "Ending"}
                  className="inline-flex min-h-8 items-center rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {status === "Ending" ? "Ending..." : "End Interview"}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("studio")}
                  className="inline-flex min-h-8 items-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  Return to Live Studio
                </button>
              </div>
            </div>
          )}

          {/* Persistent Local Mic Test Bar (away from Audio & Devices) */}
          {showMicTestBar && (
            <div
              role="region"
              aria-label="Local microphone test controls"
              className="sticky top-14 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-zinc-900/95 px-4 py-2.5 shadow-lg backdrop-blur-sm"
            >
              <span className="inline-flex items-center gap-2 text-xs font-medium text-sky-200">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-sky-400"
                />
                Mic Test Active (Local Only)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleTestMic()}
                  className="inline-flex min-h-8 items-center rounded-lg border border-sky-500/40 bg-sky-500/20 px-3 py-1 text-xs font-semibold text-sky-100 hover:bg-sky-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  Stop Test Mic
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("audio")}
                  className="inline-flex min-h-8 items-center rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-300"
                >
                  Audio &amp; Devices
                </button>
              </div>
            </div>
          )}

          {/* SLOT 1: New Interview */}
          <div className={activeView === "new" ? "flex flex-col gap-5" : "hidden"}>
            <NewInterviewWorkspace
              mode={mode}
              onModeChange={setMode}
              role={role}
              onRoleChange={setRole}
              topic={topic}
              onTopicChange={setTopic}
              topicOptions={TOPIC_OPTIONS}
              resumeFocusArea={resumeFocusArea}
              onResumeFocusAreaChange={setResumeFocusArea}
              style={style}
              onStyleChange={setStyle}
              styleOptions={STYLE_OPTIONS}
              resumeFileName={resumeFileName}
              resumeText={resumeText}
              saveResumeText={saveResumeText}
              onResumeChange={(fileName, text) => {
                setResumeFileName(fileName);
                setResumeText(text);
              }}
              onSaveResumeTextChange={setSaveResumeText}
              selectedMicLabel={selectedMicLabel}
              maxSessionSeconds={MAX_SESSION_SECONDS}
              modelLabel={sidebarModelLabel}
              status={status}
              isBusyOrActive={isBusyOrActive}
              resumeReady={resumeReady}
              canStart={canStart}
              errorMessage={errorMessage}
              onStartInterview={() => void handleStartInterview()}
              onOpenAudioDevices={() => setActiveView("audio")}
              onReturnToLiveStudio={() => setActiveView("studio")}
            />
          </div>

          {/* SLOT 4: Audio & Devices */}
          <div className={activeView === "audio" ? "flex flex-col gap-5" : "hidden"}>
            <AudioDevicesPanel
              micDevices={micDevices}
              selectedMicId={selectedMicId}
              onSelectMicId={setSelectedMicId}
              supportsSinkId={supportsSinkId}
              speakerDevices={speakerDevices}
              selectedSpeakerId={selectedSpeakerId}
              onSelectSpeakerId={(deviceId) =>
                void handleSpeakerDeviceChange(deviceId)
              }
              isBusyOrActive={isBusyOrActive}
              isTestingMic={isTestingMic}
              onToggleTestMic={() => void handleToggleTestMic()}
              micLevelPercent={micLevelPercent}
              micEndedReason={micEndedReason}
              onTestSpeaker={() => void handleTestSpeaker()}
              speakerTestStatus={speakerTestStatus}
              onUnmutePlayAudio={() =>
                void attemptRemoteAudioPlay("manual-fallback")
              }
              diagnosticsExpanded={showDiagnosticsBody}
              onToggleDiagnostics={() => setDiagnosticsExpanded((prev) => !prev)}
              micDiagnostics={micDiagnostics}
              audioDiagnostics={audioDiagnostics}
              webrtcCounters={webrtcCounters}
              eventCounters={eventCounters}
              activeModel={sidebarModelLabel}
              isMuted={isMuted}
              errorMessage={errorMessage}
            />
          </div>

          {/* SLOT 2: Live Studio (persistently mounted so CameraPreviewPanel stays alive across nav) */}
          <div className={activeView === "studio" ? "flex flex-col gap-4" : "hidden"}>
            {/* Error / Status Alerts */}
            {errorMessage && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200"
              >
                {errorMessage}
              </div>
            )}

            {noticeMessage && (
              <div
                role="status"
                className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-sm text-sky-200"
              >
                {noticeMessage}
              </div>
            )}

            {/* Balanced Meeting-Room Grid (stacked at 1024px, split at 1280px/1440px) */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              {/* Left / Main Stage Column */}
              <div className="flex min-w-0 flex-col gap-4 xl:col-span-7">
                {/* Visual Stage Row: AI Audio Orb + Local-Only Camera Preview */}
                <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2">
                  <AiAudioOrb
                    orbState={audioActivity.orbState}
                    isUserSpeaking={audioActivity.isUserSpeaking}
                    sessionStatus={status}
                    micLevelRef={audioActivity.micLevelRef}
                    aiLevelRef={audioActivity.aiLevelRef}
                    micBandsRef={audioActivity.micBandsRef}
                    aiBandsRef={audioActivity.aiBandsRef}
                    isMicMuted={isMuted}
                    isLocalMicTest={status !== "Live" && testMicStream !== null}
                    audioUnavailable={audioActivity.audioUnavailable}
                  />

                  <CameraPreviewPanel
                    stopSignal={cameraStopSignal}
                    onActiveChange={setIsCameraActive}
                  />
                </div>

                {/* Docked Call-Control Bar */}
                <LiveStudioCallBar
                  mode={mode}
                  role={role}
                  activeFocusLabel={
                    mode === "RESUME"
                      ? resumeFocusArea.trim() || "General Software Engineering"
                      : topic
                  }
                  status={status}
                  elapsedSeconds={elapsedSeconds}
                  maxSessionSeconds={MAX_SESSION_SECONDS}
                  isMuted={isMuted}
                  canStart={canStart}
                  canEnd={canEnd}
                  isBusyOrActive={isBusyOrActive}
                  activeModel={activeModel}
                  onStartInterview={() => void handleStartInterview()}
                  onToggleMute={handleToggleMute}
                  onEndInterview={() => void endInterview({ targetStatus: "Ended" })}
                  onNewSession={handleNewSession}
                  onConfigureSetup={() => setActiveView("new")}
                  onOpenAudioDevices={() => setActiveView("audio")}
                />

                {/* Live Speech Coaching HUD */}
                <SpeechCoachingHud
                  textMetrics={textMetrics}
                  userTalkMs={audioActivity.metrics.userTalkMs}
                  aiTalkMs={audioActivity.metrics.aiTalkMs}
                  currentAnswerMs={audioActivity.metrics.currentAnswerMs}
                  lastAnswerMs={audioActivity.metrics.lastAnswerMs}
                  sessionStatus={status}
                  audioUnavailable={audioActivity.audioUnavailable}
                />
              </div>

              {/* Right Column: Live Captions & Transcript */}
              <div className="flex min-w-0 flex-col gap-4 xl:col-span-5">
                <section
                  aria-labelledby="transcript-heading"
                  className="flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-800 px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <h2
                        id="transcript-heading"
                        className="truncate text-sm font-semibold uppercase tracking-wider text-zinc-200"
                      >
                        Live Transcript
                      </h2>
                      <span className="inline-flex shrink-0 items-center rounded-full border border-zinc-700/80 bg-zinc-800/80 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-300">
                        {displayTurns.length}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleCopyTranscript()}
                      disabled={transcript.length === 0}
                      className="inline-flex min-h-8 items-center rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {copied ? "Copied!" : "Copy Transcript"}
                    </button>
                  </div>

                  <div
                    ref={transcriptContainerRef}
                    className="h-[420px] overflow-y-auto px-4 py-4 xl:h-[540px]"
                  >
                    {displayTurns.length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
                        {status === "Requesting Mic" || status === "Connecting" ? (
                          <>
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 24 24"
                              fill="none"
                              className="h-5 w-5 animate-spin text-amber-400 motion-reduce:animate-none"
                            >
                              <circle
                                cx="12"
                                cy="12"
                                r="9"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                className="opacity-25"
                              />
                              <path
                                d="M21 12a9 9 0 0 0-9-9"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                              />
                            </svg>
                            <p className="text-sm text-zinc-300">
                              {status === "Requesting Mic"
                                ? "Waiting for microphone permission..."
                                : "Connecting to live voice session..."}
                            </p>
                          </>
                        ) : status === "Live" ? (
                          <>
                            <span
                              aria-hidden="true"
                              className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400 motion-reduce:animate-none"
                            />
                            <p className="text-sm text-zinc-300">
                              Connected — listening for speech captions...
                            </p>
                            <p className="text-xs text-zinc-500">
                              Speak anytime to answer or interrupt naturally.
                            </p>
                          </>
                        ) : status === "Ended" || status === "Error" ? (
                          <p className="text-sm text-zinc-400">
                            No speech captions were captured for this session.
                          </p>
                        ) : (
                          <>
                            <p className="text-sm text-zinc-400">
                              Captions will appear here once the interview begins.
                            </p>
                            <p className="text-xs text-zinc-500">
                              Two-sided rolling captions stay visible after the call ends.
                            </p>
                          </>
                        )}
                      </div>
                    ) : (
                      <ul className="flex flex-col gap-3">
                        {displayTurns.map((entry) => {
                          const isAi = entry.speaker === "ai";
                          return (
                            <li
                              key={entry.id}
                              className={`rounded-lg border px-3.5 py-2.5 transition-colors ${
                                isAi
                                  ? entry.isFinal
                                    ? "border-emerald-500/20 bg-emerald-950/15"
                                    : "border-dashed border-emerald-500/35 bg-emerald-950/25"
                                  : entry.isFinal
                                    ? "border-sky-500/25 bg-sky-950/20"
                                    : "border-dashed border-sky-500/40 bg-sky-950/30"
                              }`}
                            >
                              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                                <span
                                  className={`font-semibold ${
                                    isAi ? "text-emerald-300" : "text-sky-300"
                                  }`}
                                >
                                  {isAi ? "Interviewer" : "You"}
                                </span>
                                <span className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                                  {!entry.isFinal && (
                                    <span className="rounded bg-zinc-800/90 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-zinc-300">
                                      live
                                    </span>
                                  )}
                                  {new Date(entry.timestamp).toLocaleTimeString([], {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    second: "2-digit",
                                  })}
                                </span>
                              </div>
                              <p className="text-sm leading-relaxed text-zinc-100">
                                {entry.text}
                              </p>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </section>
              </div>
            </div>

            {/* Post-Interview Save & Evaluation Bar (full width below grid) */}
            {((status === "Ended" && displayTurns.length > 0) ||
              saveState === "error" ||
              Boolean(evalError)) && (
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 px-5 py-4">
                <div className="flex flex-col gap-0.5 text-sm">
                  {saveState === "saving" && (
                    <span className="inline-flex items-center gap-2 text-amber-300">
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        className="h-4 w-4 animate-spin motion-reduce:animate-none"
                      >
                        <circle
                          cx="12"
                          cy="12"
                          r="9"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          className="opacity-25"
                        />
                        <path
                          d="M21 12a9 9 0 0 0-9-9"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                        />
                      </svg>
                      Saving interview to history...
                    </span>
                  )}
                  {saveState === "saved" && (
                    <span className="text-emerald-300">
                      Saved to history ({displayTurns.length} merged turns).
                    </span>
                  )}
                  {saveState === "error" && (
                    <span className="text-rose-300">
                      Save failed: {saveError ?? "Unknown error."}
                    </span>
                  )}
                  {saveState === "idle" && status === "Ended" && displayTurns.length > 0 && (
                    <span className="text-zinc-400">Ready to save session.</span>
                  )}
                  {evalError && (
                    <span className="text-xs text-rose-300">{evalError}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {saveState === "error" && (
                    <button
                      type="button"
                      onClick={() => void persistCompletedSession()}
                      className="inline-flex min-h-9 items-center rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      Retry Save
                    </button>
                  )}

                  {savedSessionId && hasSubstantiveUserTurn && !evaluationReport && (
                    <button
                      type="button"
                      onClick={() => void handleGenerateEvaluation()}
                      disabled={isEvaluating}
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isEvaluating && (
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          fill="none"
                          className="h-4 w-4 animate-spin motion-reduce:animate-none"
                        >
                          <circle
                            cx="12"
                            cy="12"
                            r="9"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            className="opacity-25"
                          />
                          <path
                            d="M21 12a9 9 0 0 0-9-9"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                        </svg>
                      )}
                      {isEvaluating ? "Evaluating with Groq..." : "Generate AI Evaluation"}
                    </button>
                  )}
                </div>
              </section>
            )}

            {evaluationReport && <EvaluationReportCard report={evaluationReport} />}
          </div>

          {/* SLOT 3: Past Interviews (persistently mounted, lazy-loaded via isActive) */}
          <div className={activeView === "history" ? "flex flex-col gap-5" : "hidden"}>
            <InterviewHistoryPanel
              refreshSignal={historyRefreshSignal}
              isActive={activeView === "history"}
              onNewInterview={() => setActiveView("new")}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
