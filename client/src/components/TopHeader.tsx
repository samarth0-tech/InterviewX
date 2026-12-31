"use client";

import { WORKSPACE_LABELS, type WorkspaceView } from "@/components/SidebarNav";

type HeaderSessionStatus =
  | "Idle"
  | "Requesting Mic"
  | "Connecting"
  | "Live"
  | "Ending"
  | "Ended"
  | "Error";

interface TopHeaderProps {
  activeView: WorkspaceView;
  mode: "TOPIC" | "RESUME";
  resumeFileName: string | null;
  status: HeaderSessionStatus;
  elapsedSeconds: number;
  maxSessionSeconds: number;
  isMobileNavOpen: boolean;
  onOpenMobileNav: () => void;
  menuButtonRef: React.RefObject<HTMLButtonElement | null>;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function getStatusBadgeClasses(status: HeaderSessionStatus): string {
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

export default function TopHeader({
  activeView,
  mode,
  resumeFileName,
  status,
  elapsedSeconds,
  maxSessionSeconds,
  isMobileNavOpen,
  onOpenMobileNav,
  menuButtonRef,
}: TopHeaderProps) {
  const title = WORKSPACE_LABELS[activeView];

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-zinc-800/80 bg-[#09090b]/90 px-4 backdrop-blur-sm sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button
          ref={menuButtonRef}
          type="button"
          onClick={onOpenMobileNav}
          aria-expanded={isMobileNavOpen}
          aria-controls="mobile-nav-drawer"
          aria-label="Open navigation menu"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 lg:hidden"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" className="h-4 w-4">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        <h1 className="truncate text-base font-semibold tracking-tight text-white">
          {title}
        </h1>

        <span
          className={`hidden shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium sm:inline-flex ${
            mode === "RESUME"
              ? "border-sky-500/35 bg-sky-500/12 text-sky-300"
              : "border-zinc-700/80 bg-zinc-900 text-zinc-300"
          }`}
          title={
            mode === "RESUME" && resumeFileName
              ? `Resume: ${resumeFileName}`
              : mode === "RESUME"
                ? "Resume-Based Interview"
                : "Topic-Based Interview"
          }
        >
          {mode === "RESUME" ? "Resume" : "Topic"}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <span
          aria-live="polite"
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${getStatusBadgeClasses(
            status
          )}`}
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              status === "Live"
                ? "animate-pulse bg-emerald-400 motion-reduce:animate-none"
                : status === "Error"
                  ? "bg-rose-400"
                  : status === "Ended"
                    ? "bg-sky-400"
                    : status === "Idle"
                      ? "bg-zinc-400"
                      : "bg-amber-400"
            }`}
          />
          <span>{status}</span>
        </span>

        <span
          className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-xs text-zinc-300"
          aria-label={`Session duration ${formatClock(elapsedSeconds)} of ${formatClock(maxSessionSeconds)}`}
        >
          {formatClock(elapsedSeconds)} / {formatClock(maxSessionSeconds)}
        </span>
      </div>
    </header>
  );
}
