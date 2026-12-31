"use client";

import { useEffect, useRef } from "react";
import {
  ORB_BAND_COUNT,
  type ActivitySessionStatus,
  type OrbState,
} from "@/hooks/useAudioActivity";

interface AiAudioOrbProps {
  orbState: OrbState;
  isUserSpeaking: boolean;
  sessionStatus: ActivitySessionStatus;
  micLevelRef: React.RefObject<number>;
  aiLevelRef: React.RefObject<number>;
  micBandsRef: React.RefObject<number[]>;
  aiBandsRef: React.RefObject<number[]>;
  isMicMuted?: boolean;
  isLocalMicTest?: boolean;
  audioUnavailable?: boolean;
}

function getDisplayMeta(params: {
  orbState: OrbState;
  isUserSpeaking: boolean;
  sessionStatus: ActivitySessionStatus;
  isMicMuted: boolean;
  isLocalMicTest: boolean;
  audioUnavailable: boolean;
}): {
  pillLabel: string;
  pillClasses: string;
  dotClasses: string;
  caption: string;
  barColorClass: string;
} {
  const {
    orbState,
    isUserSpeaking,
    sessionStatus,
    isMicMuted,
    isLocalMicTest,
    audioUnavailable,
  } = params;

  if (audioUnavailable) {
    return {
      pillLabel: "Audio Visuals Off",
      pillClasses: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
      dotClasses: "bg-zinc-400",
      caption: "Web Audio API unavailable in this browser.",
      barColorClass: "bg-zinc-600",
    };
  }

  if (isLocalMicTest && sessionStatus !== "Live") {
    return {
      pillLabel: isUserSpeaking ? "You're Speaking" : "Mic Test Active",
      pillClasses: isUserSpeaking
        ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-200"
        : "border-sky-500/40 bg-sky-500/15 text-sky-300",
      dotClasses: isUserSpeaking ? "bg-cyan-300" : "bg-sky-400",
      caption: "Mic check active — local only",
      barColorClass: isUserSpeaking ? "bg-cyan-400" : "bg-sky-500/70",
    };
  }

  if (orbState === "speaking") {
    return {
      pillLabel: "AI Speaking",
      pillClasses: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      dotClasses: "bg-emerald-400",
      caption: "Interviewer speaking",
      barColorClass: "bg-emerald-400",
    };
  }

  if (orbState === "thinking") {
    return {
      pillLabel: "Thinking",
      pillClasses: "border-violet-500/40 bg-violet-500/15 text-violet-300",
      dotClasses: "bg-violet-400",
      caption: "Processing response...",
      barColorClass: "bg-violet-400/80",
    };
  }

  if (orbState === "listening") {
    if (isMicMuted) {
      return {
        pillLabel: "Mic Muted",
        pillClasses: "border-amber-500/40 bg-amber-500/15 text-amber-300",
        dotClasses: "bg-amber-400",
        caption: "Unmute mic to continue speaking",
        barColorClass: "bg-zinc-600",
      };
    }
    if (isUserSpeaking) {
      return {
        pillLabel: "You're Speaking",
        pillClasses: "border-cyan-400/50 bg-cyan-500/20 text-cyan-200",
        dotClasses: "bg-cyan-300",
        caption: "Listening actively",
        barColorClass: "bg-cyan-400",
      };
    }
    return {
      pillLabel: "Listening",
      pillClasses: "border-sky-500/40 bg-sky-500/15 text-sky-300",
      dotClasses: "bg-sky-400",
      caption: "Listening for your answer",
      barColorClass: "bg-sky-500/70",
    };
  }

  switch (sessionStatus) {
    case "Requesting Mic":
      return {
        pillLabel: "Mic Check",
        pillClasses: "border-amber-500/40 bg-amber-500/15 text-amber-300",
        dotClasses: "bg-amber-400",
        caption: "Waiting for microphone permission...",
        barColorClass: "bg-zinc-600",
      };
    case "Connecting":
      return {
        pillLabel: "Connecting",
        pillClasses: "border-amber-500/40 bg-amber-500/15 text-amber-300",
        dotClasses: "bg-amber-400",
        caption: "Connecting live audio session...",
        barColorClass: "bg-zinc-600",
      };
    case "Ending":
      return {
        pillLabel: "Ending",
        pillClasses: "border-amber-500/40 bg-amber-500/15 text-amber-300",
        dotClasses: "bg-amber-400",
        caption: "Closing live session...",
        barColorClass: "bg-zinc-600",
      };
    case "Ended":
      return {
        pillLabel: "Ended",
        pillClasses: "border-sky-500/40 bg-sky-500/15 text-sky-300",
        dotClasses: "bg-sky-400",
        caption: "Session ended",
        barColorClass: "bg-zinc-600",
      };
    case "Error":
      return {
        pillLabel: "Error",
        pillClasses: "border-rose-500/40 bg-rose-500/15 text-rose-300",
        dotClasses: "bg-rose-400",
        caption: "Session interrupted",
        barColorClass: "bg-rose-500/50",
      };
    default:
      return {
        pillLabel: "Idle",
        pillClasses: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
        dotClasses: "bg-zinc-400",
        caption: "Ready to start",
        barColorClass: "bg-zinc-600",
      };
  }
}

const BAR_INDICES = Array.from({ length: ORB_BAND_COUNT }, (_, i) => i);

export default function AiAudioOrb({
  orbState,
  isUserSpeaking,
  sessionStatus,
  micLevelRef,
  aiLevelRef,
  micBandsRef,
  aiBandsRef,
  isMicMuted = false,
  isLocalMicTest = false,
  audioUnavailable = false,
}: AiAudioOrbProps) {
  const coreRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const reducedMotionRef = useRef(false);

  const meta = getDisplayMeta({
    orbState,
    isUserSpeaking,
    sessionStatus,
    isMicMuted,
    isLocalMicTest,
    audioUnavailable,
  });

  // Track prefers-reduced-motion safely inside effect
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches;
    const handleChange = (event: MediaQueryListEvent) => {
      reducedMotionRef.current = event.matches;
    };
    mq.addEventListener("change", handleChange);
    return () => {
      mq.removeEventListener("change", handleChange);
    };
  }, []);

  // Direct DOM ref animation loop (zero 60 FPS setState)
  useEffect(() => {
    let rafId = 0;

    const renderFrame = (now: number) => {
      const reduced = reducedMotionRef.current;
      const t = now * 0.002;

      const aiLevel = aiLevelRef.current ?? 0;
      const micLevel = micLevelRef.current ?? 0;
      const aiBands = aiBandsRef.current;
      const micBands = micBandsRef.current;

      let activeLevel = 0;
      let activeBands: number[] | null = null;

      if (orbState === "speaking") {
        activeLevel = aiLevel;
        activeBands = aiBands;
      } else if (
        (orbState === "listening" && !isMicMuted) ||
        (isLocalMicTest && sessionStatus !== "Live")
      ) {
        activeLevel = micLevel;
        activeBands = micBands;
      }

      const breathe = reduced ? 0 : Math.sin(t) * 0.025;
      const scale = reduced
        ? 1
        : orbState === "speaking"
          ? 1 + activeLevel * 0.24 + breathe
          : orbState === "thinking"
            ? 1 + Math.sin(t * 1.4) * 0.04
            : isUserSpeaking
              ? 1 + activeLevel * 0.18 + breathe
              : 1 + breathe * 0.6;

      const haloScale = reduced ? 1 : scale * (1.06 + activeLevel * 0.22);
      const haloOpacity = reduced
        ? 0.45
        : Math.min(0.95, 0.35 + activeLevel * 0.55 + (orbState === "thinking" ? 0.15 : 0));

      if (coreRef.current) {
        coreRef.current.style.transform = `scale(${scale.toFixed(3)})`;
      }
      if (haloRef.current) {
        haloRef.current.style.transform = `scale(${haloScale.toFixed(3)})`;
        haloRef.current.style.opacity = haloOpacity.toFixed(3);
      }

      const center = (ORB_BAND_COUNT - 1) / 2;
      for (let i = 0; i < ORB_BAND_COUNT; i += 1) {
        const barEl = barRefs.current[i];
        if (!barEl) continue;

        const distFromCenter = Math.abs(i - center) / center;
        const symmetricEnvelope = 1 - distFromCenter * 0.45;
        let energy = 0;

        if (activeBands) {
          // Mirror low-to-mid speech energy symmetrically from center outward
          const bandIndex = Math.min(
            ORB_BAND_COUNT - 1,
            Math.round(distFromCenter * (ORB_BAND_COUNT * 0.65))
          );
          energy = (activeBands[bandIndex] ?? 0) * symmetricEnvelope;
        }

        const idleWave = reduced
          ? 0.14
          : 0.14 + Math.max(0, Math.sin(t * 1.8 + i * 0.45)) * 0.1;

        const value =
          orbState === "thinking"
            ? reduced
              ? 0.28
              : 0.22 + Math.max(0, Math.sin(t * 2.6 + i * 0.55)) * 0.28 * symmetricEnvelope
            : Math.max(idleWave, Math.min(1, energy * 1.35 + activeLevel * 0.25));

        barEl.style.transform = `scaleY(${value.toFixed(3)})`;
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [
    aiBandsRef,
    aiLevelRef,
    isLocalMicTest,
    isMicMuted,
    isUserSpeaking,
    micBandsRef,
    micLevelRef,
    orbState,
    sessionStatus,
  ]);

  const orbCoreGradient =
    orbState === "speaking"
      ? "radial-gradient(circle at 35% 30%, #6ee7b7 0%, #10b981 42%, #0f766e 78%, #042f2e 100%)"
      : orbState === "thinking"
        ? "radial-gradient(circle at 35% 30%, #ddd6fe 0%, #8b5cf6 46%, #78350f 85%, #1e1b4b 100%)"
        : isUserSpeaking && (!isMicMuted || isLocalMicTest)
          ? "radial-gradient(circle at 35% 30%, #67e8f9 0%, #06b6d4 45%, #0e7490 80%, #083344 100%)"
          : orbState === "listening"
            ? "radial-gradient(circle at 35% 30%, #7dd3fc 0%, #0284c7 48%, #0c4a6e 82%, #082f49 100%)"
            : "radial-gradient(circle at 35% 30%, #52525b 0%, #27272a 55%, #064e3b 100%)";

  const haloGradient =
    orbState === "speaking"
      ? "radial-gradient(circle, rgba(16,185,129,0.55) 0%, rgba(20,184,166,0.18) 55%, transparent 75%)"
      : orbState === "thinking"
        ? "radial-gradient(circle, rgba(139,92,246,0.5) 0%, rgba(245,158,11,0.2) 55%, transparent 75%)"
        : isUserSpeaking && (!isMicMuted || isLocalMicTest)
          ? "radial-gradient(circle, rgba(34,211,238,0.55) 0%, rgba(14,165,233,0.18) 55%, transparent 75%)"
          : orbState === "listening"
            ? "radial-gradient(circle, rgba(56,189,248,0.35) 0%, rgba(16,185,129,0.12) 55%, transparent 75%)"
            : "radial-gradient(circle, rgba(16,185,129,0.22) 0%, rgba(63,63,70,0.12) 55%, transparent 75%)";

  return (
    <section
      aria-labelledby="ai-orb-heading"
      className="flex h-full flex-col rounded-xl border border-zinc-800 bg-zinc-900/60"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
        <h2
          id="ai-orb-heading"
          className="text-sm font-semibold uppercase tracking-wider text-zinc-300"
        >
          AI Voice Orb
        </h2>
        <span
          aria-live="polite"
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${meta.pillClasses}`}
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${meta.dotClasses}`}
          />
          {meta.pillLabel}
        </span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-5">
        {/* Glowing Circular Orb */}
        <div className="relative flex h-28 w-28 items-center justify-center">
          {/* Outer soft halo */}
          <div
            ref={haloRef}
            aria-hidden="true"
            className="absolute inset-0 rounded-full blur-md transition-opacity duration-200 motion-reduce:transition-none"
            style={{ background: haloGradient }}
          />

          {/* Orbiting thinking ring */}
          {orbState === "thinking" && (
            <div
              aria-hidden="true"
              className="absolute inset-1 animate-spin rounded-full border border-transparent border-t-violet-300/80 border-r-amber-300/60 motion-reduce:animate-none"
              style={{ animationDuration: "2.4s" }}
            />
          )}

          {/* Core orb */}
          <div
            ref={coreRef}
            aria-hidden="true"
            className="relative h-20 w-20 rounded-full border border-white/15 shadow-[inset_0_2px_14px_rgba(255,255,255,0.28),0_0_28px_rgba(0,0,0,0.45)] transition-[background] duration-300 motion-reduce:transition-none"
            style={{ background: orbCoreGradient }}
          >
            <div className="absolute left-3 top-2.5 h-5 w-7 rounded-full bg-white/25 blur-sm" />
          </div>
        </div>

        {/* Symmetric Reactive Frequency Waveform Bars */}
        <div
          aria-hidden="true"
          className="flex h-8 w-full max-w-[220px] items-center justify-between gap-1"
        >
          {BAR_INDICES.map((idx) => (
            <span
              key={idx}
              ref={(el) => {
                barRefs.current[idx] = el;
              }}
              className={`h-full flex-1 origin-center rounded-full transition-colors duration-200 ${meta.barColorClass}`}
              style={{ transform: "scaleY(0.14)" }}
            />
          ))}
        </div>

        {/* Micro-caption */}
        <p className="text-center text-xs text-zinc-400">{meta.caption}</p>
      </div>
    </section>
  );
}
