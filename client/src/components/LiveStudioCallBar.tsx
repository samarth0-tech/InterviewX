"use client";

type StudioSessionStatus =
  | "Idle"
  | "Requesting Mic"
  | "Connecting"
  | "Live"
  | "Ending"
  | "Ended"
  | "Error";

interface LiveStudioCallBarProps {
  mode: "TOPIC" | "RESUME";
  role: string;
  activeFocusLabel: string;
  status: StudioSessionStatus;
  elapsedSeconds: number;
  maxSessionSeconds: number;
  isMuted: boolean;
  canStart: boolean;
  canEnd: boolean;
  isBusyOrActive: boolean;
  activeModel: string | null;
  onStartInterview: () => void;
  onToggleMute: () => void;
  onEndInterview: () => void;
  onNewSession: () => void;
  onConfigureSetup: () => void;
  onOpenAudioDevices: () => void;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function getStatusDotClasses(status: StudioSessionStatus): string {
  switch (status) {
    case "Live":
      return "animate-pulse bg-emerald-400 motion-reduce:animate-none";
    case "Requesting Mic":
    case "Connecting":
    case "Ending":
      return "bg-amber-400";
    case "Error":
      return "bg-rose-400";
    case "Ended":
      return "bg-sky-400";
    default:
      return "bg-zinc-500";
  }
}

export default function LiveStudioCallBar({
  mode,
  role,
  activeFocusLabel,
  status,
  elapsedSeconds,
  maxSessionSeconds,
  isMuted,
  canStart,
  canEnd,
  isBusyOrActive,
  activeModel,
  onStartInterview,
  onToggleMute,
  onEndInterview,
  onNewSession,
  onConfigureSetup,
  onOpenAudioDevices,
}: LiveStudioCallBarProps) {
  const displayRole = role.trim() || "Software Engineering Intern";

  return (
    <section
      aria-label="Live studio call controls"
      className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 shadow-sm"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Mode / Role context + Status / Timer */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
              mode === "RESUME"
                ? "border-sky-500/35 bg-sky-500/15 text-sky-300"
                : "border-zinc-700 bg-zinc-800/80 text-zinc-300"
            }`}
            title={`Focus: ${activeFocusLabel}`}
          >
            {mode === "RESUME" ? "Resume" : "Topic"}
          </span>

          <span
            className="max-w-[200px] truncate text-xs font-medium text-zinc-200 sm:max-w-[220px]"
            title={`${displayRole} — ${activeFocusLabel}`}
          >
            {displayRole}
          </span>

          <span
            aria-hidden="true"
            className="hidden h-3.5 w-px bg-zinc-700/80 sm:inline-block"
          />

          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-zinc-300">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${getStatusDotClasses(status)}`}
            />
            <span className="font-medium">{status}</span>
            <span className="font-mono text-[11px] text-zinc-400">
              {formatClock(elapsedSeconds)} / {formatClock(maxSessionSeconds)}
            </span>
          </span>
        </div>

        {/* Right: Primary Call Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {status === "Idle" && (
            <>
              <button
                type="button"
                onClick={onConfigureSetup}
                className="inline-flex min-h-9 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                Configure Setup
              </button>
              <button
                type="button"
                onClick={onStartInterview}
                disabled={!canStart}
                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-3.5 w-3.5"
                >
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" x2="12" y1="19" y2="22" />
                </svg>
                Start Interview
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleMute}
            disabled={status !== "Live"}
            aria-pressed={isMuted}
            className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 ${
              isMuted
                ? "border-amber-500/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : "border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
            }`}
          >
            {isMuted ? (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-3.5 w-3.5"
              >
                <line x1="2" x2="22" y1="2" y2="22" />
                <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
                <path d="M5 10v2a7 7 0 0 0 12 5" />
                <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
                <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
                <line x1="12" x2="12" y1="19" y2="22" />
              </svg>
            ) : (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-3.5 w-3.5"
              >
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" x2="12" y1="19" y2="22" />
              </svg>
            )}
            {isMuted ? "Unmute Mic" : "Mute Mic"}
          </button>

          <button
            type="button"
            onClick={onEndInterview}
            disabled={!canEnd}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {status === "Ending" ? (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
              >
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  stroke="currentColor"
                  strokeWidth="3"
                  className="opacity-30"
                />
                <path
                  d="M21 12a9 9 0 0 0-9-9"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>
            ) : null}
            {status === "Ending" ? "Ending..." : "End Interview"}
          </button>

          <button
            type="button"
            onClick={onNewSession}
            disabled={isBusyOrActive}
            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            New Session
          </button>

          <button
            type="button"
            onClick={onOpenAudioDevices}
            title="Open Audio & Devices"
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5"
            >
              <line x1="4" x2="4" y1="21" y2="14" />
              <line x1="4" x2="4" y1="10" y2="3" />
              <line x1="12" x2="12" y1="21" y2="12" />
              <line x1="12" x2="12" y1="8" y2="3" />
              <line x1="20" x2="20" y1="21" y2="16" />
              <line x1="20" x2="20" y1="12" y2="3" />
              <line x1="2" x2="6" y1="14" y2="14" />
              <line x1="10" x2="14" y1="8" y2="8" />
              <line x1="18" x2="22" y1="16" y2="16" />
            </svg>
            <span className="hidden sm:inline">Audio &amp; Devices</span>
          </button>
        </div>
      </div>

      {status === "Live" && activeModel === "gemini-live-duplex-1" && (
        <p className="mt-2.5 border-t border-zinc-800/80 pt-2 text-xs text-zinc-400">
          Say &apos;Hi, I&apos;m ready&apos; to begin if the interviewer doesn&apos;t speak first.
        </p>
      )}
    </section>
  );
}
