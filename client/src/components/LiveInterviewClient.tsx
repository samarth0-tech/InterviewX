"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import ResumeUploadPanel from "@/components/ResumeUploadPanel";
import CameraPreviewPanel from "@/components/CameraPreviewPanel";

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

  // Tabs, diagnostics collapse, save & evaluation state
  const [activeTab, setActiveTab] = useState<"live" | "history">("live");
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedSessionId, setSavedSessionId] = useState<string | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evaluationReport, setEvaluationReport] = useState<EvaluationReport | null>(null);
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0);
  const [cameraStopSignal, setCameraStopSignal] = useState(0);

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
        captionsRef.current.finalizeAll();
        syncTranscript();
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
      const remoteStream = transport?.remoteMediaStream;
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
              captionsRef.current.stopTranscript(serverEvent.transcript_id);
              syncTranscript();
              break;
            }
            case "output.interrupted": {
              console.debug("[InterviewX] output.interrupted");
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
    [endInterview, syncTranscript]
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
              // Give InteractionWebRTCTransport.syncMediaElements a tick to attach srcObject,
              // then verify playback and surface any autoplay rejection.
              window.setTimeout(() => {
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

  const displayTurns = mergeCaptionTurns(transcript);
  const hasSubstantiveUserTurn = displayTurns.some(
    (turn) => turn.speaker === "user" && turn.text.trim().length >= 5
  );
  const showDiagnosticsBody =
    diagnosticsExpanded ||
    Boolean(micEndedReason) ||
    Boolean(audioDiagnostics.playError);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800/80 bg-zinc-950/90">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              InterviewX
            </h1>
            <p className="text-sm text-zinc-400">
              Live WebRTC AI Voice Interview Simulator
            </p>
          </div>

          <div className="flex items-center gap-3">
            {(status === "Live" || status === "Ended") && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                  mode === "RESUME"
                    ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                    : "border-zinc-700 bg-zinc-800/80 text-zinc-300"
                }`}
              >
                {mode === "RESUME"
                  ? `Resume${resumeFileName ? `: ${resumeFileName}` : ""}`
                  : "Topic"}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${getStatusBadgeClasses(
                status
              )}`}
              aria-live="polite"
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  status === "Live"
                    ? "animate-pulse bg-emerald-400"
                    : status === "Error"
                      ? "bg-rose-400"
                      : status === "Ended"
                        ? "bg-sky-400"
                        : status === "Idle"
                          ? "bg-zinc-400"
                          : "bg-amber-400"
                }`}
              />
              {status}
            </span>

            <span
              className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-300"
              aria-label={`Session duration ${formatDuration(elapsedSeconds)}`}
            >
              {formatDuration(elapsedSeconds)} / 10:00
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-6">
        {/* View Tabs */}
        <div
          role="tablist"
          aria-label="InterviewX views"
          className="inline-flex w-fit rounded-lg border border-zinc-800 bg-zinc-900/70 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "live"}
            onClick={() => setActiveTab("live")}
            className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
              activeTab === "live"
                ? "bg-zinc-800 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Live Session
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "history"}
            onClick={() => setActiveTab("history")}
            className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
              activeTab === "history"
                ? "bg-zinc-800 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Past Interviews
          </button>
        </div>

        <div className={activeTab === "history" ? "hidden" : "flex flex-col gap-6"}>
        {/* Privacy & Audio Notice */}
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Audio-only PoC — headphones recommended to reduce echo. Free-tier Gemini audio may be used by Google to improve its products.
        </p>

        {/* Pre-call Configuration */}
        <section
          aria-labelledby="session-setup-heading"
          className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2
                id="session-setup-heading"
                className="text-sm font-semibold uppercase tracking-wider text-zinc-300"
              >
                Interview Setup
              </h2>

              <div
                role="group"
                aria-label="Interview mode"
                className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5"
              >
                <button
                  type="button"
                  disabled={isBusyOrActive}
                  aria-pressed={mode === "TOPIC"}
                  onClick={() => setMode("TOPIC")}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    mode === "TOPIC"
                      ? "bg-zinc-800 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Topic-Based
                </button>
                <button
                  type="button"
                  disabled={isBusyOrActive}
                  aria-pressed={mode === "RESUME"}
                  onClick={() => setMode("RESUME")}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    mode === "RESUME"
                      ? "bg-sky-500/20 text-sky-200"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Resume-Based
                </button>
              </div>
            </div>
            {activeModel && (
              <span className="font-mono text-xs text-zinc-400">
                Model: {activeModel}
              </span>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="role-input"
                className="text-sm font-medium text-zinc-300"
              >
                Role / Track
              </label>
              <input
                id="role-input"
                type="text"
                value={role}
                disabled={isBusyOrActive}
                maxLength={120}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Software Engineering Intern"
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={mode === "RESUME" ? "resume-focus-input" : "topic-select"}
                className="text-sm font-medium text-zinc-300"
              >
                {mode === "RESUME" ? "Focus Area (optional)" : "Topic"}
              </label>
              {mode === "RESUME" ? (
                <div className="relative flex items-center">
                  <input
                    id="resume-focus-input"
                    type="text"
                    value={resumeFocusArea}
                    disabled={isBusyOrActive}
                    maxLength={120}
                    onChange={(e) => setResumeFocusArea(e.target.value)}
                    placeholder="e.g., CodeMentor AI & System Design (optional)"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 pr-12 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  {resumeFocusArea.length > 0 && !isBusyOrActive && (
                    <button
                      type="button"
                      onClick={() => setResumeFocusArea("")}
                      aria-label="Clear focus area"
                      className="absolute right-2 rounded px-1.5 py-0.5 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                    >
                      Clear
                    </button>
                  )}
                </div>
              ) : (
                <select
                  id="topic-select"
                  value={topic}
                  disabled={isBusyOrActive}
                  onChange={(e) => setTopic(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {TOPIC_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="style-select"
                className="text-sm font-medium text-zinc-300"
              >
                Style
              </label>
              <select
                id="style-select"
                value={style}
                disabled={isBusyOrActive}
                onChange={(e) => setStyle(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {STYLE_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {mode === "RESUME" && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-medium text-zinc-500">
                Presets:
              </span>
              {TOPIC_OPTIONS.map((option) => {
                const isSelected = resumeFocusArea.trim() === option;
                return (
                  <button
                    key={option}
                    type="button"
                    disabled={isBusyOrActive}
                    onClick={() => setResumeFocusArea(option)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      isSelected
                        ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                        : "border-zinc-700/80 bg-zinc-950 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          )}

          {mode === "RESUME" && (
            <ResumeUploadPanel
              resumeFileName={resumeFileName}
              resumeText={resumeText}
              saveResumeText={saveResumeText}
              disabled={isBusyOrActive}
              onResumeChange={(fileName, text) => {
                setResumeFileName(fileName);
                setResumeText(text);
              }}
              onSaveResumeTextChange={setSaveResumeText}
            />
          )}

          {mode === "RESUME" && !resumeReady && !isBusyOrActive && (
            <p className="mt-3 text-xs text-amber-300">
              Upload a resume PDF or paste at least 100 characters of resume text to start a Resume-Based interview.
            </p>
          )}

          {/* Primary Call Controls */}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleStartInterview()}
              disabled={!canStart}
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {status === "Requesting Mic"
                ? "Requesting Mic..."
                : status === "Connecting"
                  ? "Connecting..."
                  : "Start Interview"}
            </button>

            <button
              type="button"
              onClick={handleToggleMute}
              disabled={status !== "Live"}
              aria-pressed={isMuted}
              className={`inline-flex min-h-10 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:border-zinc-800 disabled:bg-zinc-900 disabled:text-zinc-600 ${
                isMuted
                  ? "border-amber-500/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                  : "border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
              }`}
            >
              {isMuted ? "Unmute Mic" : "Mute Mic"}
            </button>

            <button
              type="button"
              onClick={() => void endInterview({ targetStatus: "Ended" })}
              disabled={!canEnd}
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {status === "Ending" ? "Ending..." : "End Interview"}
            </button>

            <button
              type="button"
              onClick={() => void handleToggleTestMic()}
              disabled={isBusyOrActive}
              aria-pressed={isTestingMic}
              className={`inline-flex min-h-10 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:cursor-not-allowed disabled:border-zinc-800 disabled:bg-zinc-900 disabled:text-zinc-600 ${
                isTestingMic
                  ? "border-sky-500/60 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30"
                  : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
              }`}
            >
              {isTestingMic ? "Stop Mic Test" : "Test Mic (Local Only)"}
            </button>
          </div>

          {status === "Live" && activeModel === "gemini-live-duplex-1" && (
            <p className="mt-3 text-xs text-zinc-400">
              Say &apos;Hi, I&apos;m ready&apos; to begin if the interviewer doesn&apos;t speak first.
            </p>
          )}
        </section>

        {/* Collapsible Audio Diagnostics Strip */}
        <section
          aria-labelledby="audio-diagnostics-heading"
          className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={showDiagnosticsBody}
                onClick={() => setDiagnosticsExpanded((prev) => !prev)}
                className="inline-flex min-h-8 items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-zinc-200 hover:bg-zinc-800"
              >
                <span id="audio-diagnostics-heading">Audio Diagnostics</span>
                <span className="font-mono text-[10px] text-zinc-400">
                  {showDiagnosticsBody ? "Hide" : "Show"}
                </span>
              </button>

              <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 font-mono text-[11px] text-zinc-300">
                {micDiagnostics?.label ?? "Default Mic"}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                  webrtcCounters.connectionState === "connected"
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-zinc-700 bg-zinc-950 text-zinc-400"
                }`}
              >
                {webrtcCounters.connectionState === "new"
                  ? "idle"
                  : webrtcCounters.connectionState}
              </span>
              {(micEndedReason || audioDiagnostics.playError) && (
                <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-300">
                  Warning
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestSpeaker()}
                className="inline-flex min-h-8 items-center rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
              >
                Test Speaker (Local Beep)
              </button>
              <button
                type="button"
                onClick={() => void attemptRemoteAudioPlay("manual-fallback")}
                className="inline-flex min-h-8 items-center rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
              >
                Unmute / Play Audio
              </button>
            </div>
          </div>

          <div className={showDiagnosticsBody ? "mt-3" : "hidden"}>

          {speakerTestStatus && (
            <p className="mb-3 font-mono text-[11px] text-sky-300">
              Speaker test: {speakerTestStatus}
            </p>
          )}

          {micEndedReason && (
            <div
              role="alert"
              className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200"
            >
              <strong>Microphone track ended unexpectedly:</strong> {micEndedReason}. If using Bluetooth earbuds on Windows, try selecting your built-in microphone array below.
            </div>
          )}

          {/* Audio Device Picker */}
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="mic-device-select"
                className="text-xs font-medium text-zinc-400"
              >
                Microphone Device
              </label>
              <select
                id="mic-device-select"
                value={selectedMicId}
                disabled={isBusyOrActive}
                onChange={(e) => setSelectedMicId(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="">System Default Microphone</option>
                {micDevices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label}
                  </option>
                ))}
              </select>
            </div>

            {supportsSinkId && speakerDevices.length > 0 && (
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="speaker-device-select"
                  className="text-xs font-medium text-zinc-400"
                >
                  Speaker Output Device
                </label>
                <select
                  id="speaker-device-select"
                  value={selectedSpeakerId}
                  onChange={(e) => void handleSpeakerDeviceChange(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                >
                  <option value="">System Default Speaker</option>
                  {speakerDevices.map((dev) => (
                    <option key={dev.deviceId} value={dev.deviceId}>
                      {dev.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Live Mic Input Level Bar */}
          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between text-xs text-zinc-400">
              <span>
                Mic Input Level{" "}
                {micDiagnostics ? `(${micDiagnostics.label})` : "(inactive)"}
              </span>
              <span className="font-mono">{micLevelPercent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full bg-emerald-400 transition-[width] duration-75"
                style={{ width: `${micLevelPercent}%` }}
              />
            </div>
          </div>

          <div className="grid gap-3 text-xs text-zinc-300 sm:grid-cols-2">
            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1 font-semibold text-zinc-200">Local Mic</p>
              {micDiagnostics ? (
                <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                  <dt>device:</dt>
                  <dd className="truncate text-zinc-200">{micDiagnostics.label}</dd>
                  <dt>readyState:</dt>
                  <dd className="text-zinc-200">{micDiagnostics.readyState}</dd>
                  <dt>enabled:</dt>
                  <dd className="text-zinc-200">{String(micDiagnostics.enabled)}</dd>
                  <dt>muted:</dt>
                  <dd className="text-zinc-200">{String(micDiagnostics.muted)}</dd>
                  <dt>micEndedReason:</dt>
                  <dd className="break-words text-amber-300">
                    {micEndedReason ?? "none"}
                  </dd>
                </dl>
              ) : (
                <p className="font-mono text-[11px] text-zinc-500">
                  No active mic stream (click &quot;Test Mic (Local Only)&quot; to verify).
                </p>
              )}
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1 font-semibold text-zinc-200">Remote &lt;audio&gt;</p>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                <dt>hasSrcObject:</dt>
                <dd className="text-zinc-200">{String(audioDiagnostics.hasSrcObject)}</dd>
                <dt>paused:</dt>
                <dd className="text-zinc-200">{String(audioDiagnostics.paused)}</dd>
                <dt>muted / vol:</dt>
                <dd className="text-zinc-200">
                  {String(audioDiagnostics.muted)} / {audioDiagnostics.volume}
                </dd>
                <dt>remoteTracks:</dt>
                <dd className="text-zinc-200">{audioDiagnostics.remoteAudioTracks}</dd>
                <dt>play() error:</dt>
                <dd className="break-words text-rose-300">
                  {audioDiagnostics.playError ?? "none"}
                </dd>
              </dl>
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1 font-semibold text-zinc-200">WebRTC Counters</p>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                <dt>pc / ice:</dt>
                <dd className="text-zinc-200">
                  {webrtcCounters.connectionState} / {webrtcCounters.iceConnectionState}
                </dd>
                <dt>outbound bytes / pkts:</dt>
                <dd className="text-zinc-200">
                  {webrtcCounters.outboundBytesSent ?? "N/A"} /{" "}
                  {webrtcCounters.outboundPacketsSent ?? "N/A"}
                </dd>
                <dt>inbound bytesRecv:</dt>
                <dd className="text-zinc-200">
                  {webrtcCounters.inboundBytesReceived ?? "N/A"}
                </dd>
                <dt>audioSender:</dt>
                <dd className="break-words text-zinc-200">
                  count={webrtcCounters.audioSenderCount}, state=
                  {webrtcCounters.audioSenderTrackState}, enabled=
                  {webrtcCounters.audioSenderTrackEnabled}, muted=
                  {webrtcCounters.audioSenderTrackMuted}
                </dd>
                <dt>audioTransceiver:</dt>
                <dd className="break-words text-zinc-200">
                  dir={webrtcCounters.audioTransceiverDirection}, currentDir=
                  {webrtcCounters.audioTransceiverCurrentDirection}
                </dd>
              </dl>
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3">
              <p className="mb-1 font-semibold text-zinc-200">Event Counters</p>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[11px] text-zinc-400">
                <dt>aiTranscriptEvents:</dt>
                <dd className="text-zinc-200">{eventCounters.aiTranscriptEvents}</dd>
                <dt>userTranscriptEvents:</dt>
                <dd className="text-zinc-200">{eventCounters.userTranscriptEvents}</dd>
                <dt>lastEventType:</dt>
                <dd className="break-words text-zinc-200">
                  {eventCounters.lastEventType ?? "none"}
                </dd>
                <dt>lastError:</dt>
                <dd className="break-words text-rose-300">
                  {eventCounters.lastError ?? "none"}
                </dd>
              </dl>
            </div>
          </div>

          {/* Always-mounted remote WebRTC audio playback element (temporarily visible with controls) */}
          <div className="mt-3 flex items-center gap-3">
            <span className="text-xs text-zinc-400">Remote AI Audio Player:</span>
            <audio
              ref={audioRef}
              autoPlay
              playsInline
              muted={false}
              controls
              className="h-8 flex-1"
            />
          </div>
          </div>
        </section>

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

        {/* Camera Preview (Local Only) & Live Captions / Transcript Panel */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <CameraPreviewPanel stopSignal={cameraStopSignal} />
          </div>

          <section
            aria-labelledby="transcript-heading"
            className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/60 lg:col-span-8"
          >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3.5">
            <div>
              <h2
                id="transcript-heading"
                className="text-sm font-semibold uppercase tracking-wider text-zinc-300"
              >
                Live Captions &amp; Transcript
              </h2>
              <p className="text-xs text-zinc-400">
                Two-sided rolling captions — speak anytime to interrupt naturally.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyTranscript()}
                disabled={transcript.length === 0}
                className="inline-flex min-h-9 items-center rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {copied ? "Copied!" : "Copy Transcript"}
              </button>

              <button
                type="button"
                onClick={handleNewSession}
                disabled={isBusyOrActive}
                className="inline-flex min-h-9 items-center rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                New Session
              </button>
            </div>
          </div>

          <div
            ref={transcriptContainerRef}
            className="h-80 overflow-y-auto px-5 py-4"
          >
            {displayTurns.length === 0 ? (
              <p className="py-12 text-center text-sm text-zinc-500">
                {status === "Live"
                  ? "Connected — listening for speech captions..."
                  : "Captions will appear here once the interview begins."}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {displayTurns.map((entry) => {
                  const isAi = entry.speaker === "ai";
                  return (
                    <li
                      key={entry.id}
                      className={`rounded-lg border px-4 py-3 ${
                        isAi
                          ? "border-zinc-800 bg-zinc-950/90"
                          : "border-emerald-500/25 bg-emerald-950/25"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-semibold ${
                            isAi ? "text-sky-300" : "text-emerald-300"
                          }`}
                        >
                          {isAi ? "Interviewer (AI)" : "You (Candidate)"}
                        </span>
                        <span className="font-mono text-zinc-500">
                          {new Date(entry.timestamp).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                          {!entry.isFinal ? " · live" : ""}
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

        {/* Post-Interview Save & Evaluation Bar */}
        {status === "Ended" && displayTurns.length > 0 && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 px-5 py-4">
            <div className="flex flex-col gap-0.5 text-sm">
              {saveState === "saving" && (
                <span className="text-amber-300">Saving interview to history...</span>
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
              {saveState === "idle" && (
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
                  className="inline-flex min-h-9 items-center rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  Retry Save
                </button>
              )}

              {savedSessionId && hasSubstantiveUserTurn && !evaluationReport && (
                <button
                  type="button"
                  onClick={() => void handleGenerateEvaluation()}
                  disabled={isEvaluating}
                  className="inline-flex min-h-10 items-center rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isEvaluating ? "Evaluating with Groq..." : "Generate AI Evaluation"}
                </button>
              )}
            </div>
          </section>
        )}

        {evaluationReport && <EvaluationReportCard report={evaluationReport} />}
        </div>

        {activeTab === "history" && (
          <InterviewHistoryPanel refreshSignal={historyRefreshSignal} />
        )}
      </main>
    </div>
  );
}
