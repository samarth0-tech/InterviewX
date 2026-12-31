"use client";

import {
  computeApproxWpm,
  computeTalkRatio,
  formatDurationMs,
  type SpeechTextMetrics,
} from "@/lib/speechMetrics";
import type { ActivitySessionStatus } from "@/hooks/useAudioActivity";

interface SpeechCoachingHudProps {
  textMetrics: SpeechTextMetrics;
  userTalkMs: number;
  aiTalkMs: number;
  currentAnswerMs: number;
  lastAnswerMs: number | null;
  sessionStatus: ActivitySessionStatus;
  audioUnavailable?: boolean;
}

export default function SpeechCoachingHud({
  textMetrics,
  userTalkMs,
  aiTalkMs,
  currentAnswerMs,
  lastAnswerMs,
  sessionStatus,
  audioUnavailable = false,
}: SpeechCoachingHudProps) {
  const wpm = computeApproxWpm(textMetrics.userWordCount, userTalkMs);
  const ratio = computeTalkRatio(userTalkMs, aiTalkMs);

  const hasAnyActivity =
    textMetrics.userTurnCount > 0 ||
    userTalkMs > 0 ||
    aiTalkMs > 0 ||
    lastAnswerMs !== null;

  const isFinalSnapshot =
    (sessionStatus === "Ended" || sessionStatus === "Error") && hasAnyActivity;

  const showFillerDash =
    sessionStatus === "Idle" && textMetrics.userTurnCount === 0;

  return (
    <section
      aria-labelledby="speech-coaching-heading"
      className="flex h-full flex-col rounded-xl border border-zinc-800 bg-zinc-900/60"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
        <h2
          id="speech-coaching-heading"
          className="text-sm font-semibold uppercase tracking-wider text-zinc-300"
        >
          Speech Coaching
        </h2>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
            isFinalSnapshot
              ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
              : "border-zinc-700 bg-zinc-800/80 text-zinc-300"
          }`}
        >
          {isFinalSnapshot ? "Final Snapshot" : "Local Estimates"}
        </span>
      </div>

      {/* 4 Responsive Metric Tiles */}
      <div className="grid flex-1 grid-cols-1 gap-3 p-4 sm:grid-cols-2">
        {/* 1. Filler Words (est.) */}
        <div className="flex flex-col justify-between gap-2 rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Filler Words (est.)
              </p>
              <p className="mt-1 font-mono text-2xl font-semibold text-zinc-100">
                {showFillerDash ? "—" : textMetrics.totalEstimated}
              </p>
            </div>
            <span
              className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400"
              title={`Simple text rules exclude common verb/comparison uses of "like" (${textMetrics.likeExcludedCount} excluded); captions may omit spoken fillers.`}
            >
              {textMetrics.likeExcludedCount} &ldquo;like&rdquo; excl.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["um", textMetrics.counts.um],
                ["uh", textMetrics.counts.uh],
                ["like*", textMetrics.counts.like],
                ["basically", textMetrics.counts.basically],
              ] as const
            ).map(([label, count]) => (
              <span
                key={label}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-300"
              >
                <span className="text-zinc-500">{label}</span>
                <span>{showFillerDash ? "—" : count}</span>
              </span>
            ))}
          </div>

          <p
            className="text-[11px] text-zinc-500"
            title={`Simple text rules exclude common verb/comparison uses of "like" (${textMetrics.likeExcludedCount} excluded); captions may omit spoken fillers.`}
          >
            *Excludes common verb/comparison uses of &ldquo;like&rdquo; (
            {textMetrics.likeExcludedCount} excluded); captions may omit spoken
            fillers.
          </p>
        </div>

        {/* 2. Speaking Pace */}
        <div className="flex flex-col justify-between gap-2 rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3.5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Speaking Pace
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-zinc-100">
              {wpm !== null ? `~${wpm} WPM` : "—"}
            </p>
          </div>
          <p className="text-[11px] text-zinc-500">
            {audioUnavailable
              ? "Audio analysis unavailable in this browser."
              : wpm !== null
                ? "Typical conversation: ~120–160 WPM"
                : "Needs ~5s of speech & 10 words"}
          </p>
        </div>

        {/* 3. Answer Duration */}
        <div className="flex flex-col justify-between gap-2 rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Answer Duration
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] text-zinc-500">Current</p>
              <p className="mt-0.5 font-mono text-xl font-semibold text-zinc-100">
                {formatDurationMs(currentAnswerMs)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-zinc-500">Last</p>
              <p className="mt-0.5 font-mono text-xl font-semibold text-zinc-100">
                {lastAnswerMs !== null ? formatDurationMs(lastAnswerMs) : "—"}
              </p>
            </div>
          </div>
          <p className="text-[11px] text-zinc-500">
            Bridges natural pauses up to ~1.8s
          </p>
        </div>

        {/* 4. Talk-Time Ratio */}
        <div className="flex flex-col justify-between gap-2 rounded-lg border border-zinc-800/90 bg-zinc-950/70 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Talk-Time Ratio
            </p>
            <span className="font-mono text-xs text-zinc-200">
              {ratio
                ? `You ${ratio.userPercent}% · AI ${ratio.aiPercent}%`
                : "— / —"}
            </span>
          </div>

          <div
            className="flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-800"
            role="img"
            aria-label={
              ratio
                ? `Talk-time ratio: You ${ratio.userPercent} percent, AI ${ratio.aiPercent} percent`
                : "Talk-time ratio not yet available"
            }
          >
            {ratio ? (
              <>
                <div
                  className="h-full bg-sky-500/80 transition-[width] duration-300"
                  style={{ width: `${ratio.userPercent}%` }}
                />
                <div
                  className="h-full bg-emerald-500/80 transition-[width] duration-300"
                  style={{ width: `${ratio.aiPercent}%` }}
                />
              </>
            ) : null}
          </div>

          <div className="flex items-center justify-between text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-sky-500/80"
              />
              You ({formatDurationMs(userTalkMs)})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-emerald-500/80"
              />
              AI ({formatDurationMs(aiTalkMs)})
            </span>
          </div>
        </div>
      </div>

      {/* Footer Disclaimer */}
      <div className="border-t border-zinc-800/80 px-4 py-2.5">
        <p className="text-[11px] text-zinc-500">
          Practice estimates only — calculated locally in your browser from live
          audio energy and captions; not an objective communication score.
        </p>
      </div>
    </section>
  );
}
