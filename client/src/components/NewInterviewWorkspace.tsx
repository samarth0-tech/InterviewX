"use client";

import ResumeUploadPanel from "@/components/ResumeUploadPanel";
import type { InterviewMode } from "@/lib/interviewApi";

type SetupSessionStatus =
  | "Idle"
  | "Requesting Mic"
  | "Connecting"
  | "Live"
  | "Ending"
  | "Ended"
  | "Error";

interface NewInterviewWorkspaceProps {
  mode: InterviewMode;
  onModeChange: (mode: InterviewMode) => void;
  role: string;
  onRoleChange: (role: string) => void;
  topic: string;
  onTopicChange: (topic: string) => void;
  topicOptions: readonly string[];
  resumeFocusArea: string;
  onResumeFocusAreaChange: (focusArea: string) => void;
  style: string;
  onStyleChange: (style: string) => void;
  styleOptions: readonly string[];
  resumeFileName: string | null;
  resumeText: string;
  saveResumeText: boolean;
  onResumeChange: (fileName: string | null, text: string) => void;
  onSaveResumeTextChange: (save: boolean) => void;
  selectedMicLabel: string;
  maxSessionSeconds: number;
  modelLabel: string;
  status: SetupSessionStatus;
  isBusyOrActive: boolean;
  resumeReady: boolean;
  canStart: boolean;
  errorMessage: string | null;
  onStartInterview: () => void;
  onOpenAudioDevices: () => void;
  onReturnToLiveStudio: () => void;
}

function formatMaxDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export default function NewInterviewWorkspace({
  mode,
  onModeChange,
  role,
  onRoleChange,
  topic,
  onTopicChange,
  topicOptions,
  resumeFocusArea,
  onResumeFocusAreaChange,
  style,
  onStyleChange,
  styleOptions,
  resumeFileName,
  resumeText,
  saveResumeText,
  onResumeChange,
  onSaveResumeTextChange,
  selectedMicLabel,
  maxSessionSeconds,
  modelLabel,
  status,
  isBusyOrActive,
  resumeReady,
  canStart,
  errorMessage,
  onStartInterview,
  onOpenAudioDevices,
  onReturnToLiveStudio,
}: NewInterviewWorkspaceProps) {
  const trimmedRole = role.trim() || "Software Engineering Intern";
  const maxDurationLabel = formatMaxDuration(maxSessionSeconds);

  return (
    <div className="flex flex-col gap-5">
      {/* Subtle Audio & Privacy Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 sm:text-sm">
        <p>
          Audio-only live call — headphones recommended to prevent echo. Free-tier Gemini audio may be used by Google to improve its products.
        </p>
      </div>

      {/* Responsive 2-Column Setup Grid */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Column: Configuration Card */}
        <section
          aria-labelledby="session-setup-heading"
          className="flex flex-col justify-between gap-5 rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 xl:col-span-7"
        >
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800/80 pb-4">
              <div>
                <h2
                  id="session-setup-heading"
                  className="text-sm font-semibold uppercase tracking-wider text-zinc-200"
                >
                  Interview Setup
                </h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Real-time spoken mock interviews powered by{" "}
                  <span className="font-mono text-zinc-300">{modelLabel}</span>.
                </p>
              </div>

              {/* Segmented Mode Toggle */}
              <div
                role="group"
                aria-label="Interview mode"
                className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-1"
              >
                <button
                  type="button"
                  disabled={isBusyOrActive}
                  aria-pressed={mode === "TOPIC"}
                  onClick={() => onModeChange("TOPIC")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 ${
                    mode === "TOPIC"
                      ? "bg-emerald-500/18 text-emerald-200 ring-1 ring-inset ring-emerald-500/35"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Topic-Based
                </button>
                <button
                  type="button"
                  disabled={isBusyOrActive}
                  aria-pressed={mode === "RESUME"}
                  onClick={() => onModeChange("RESUME")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 ${
                    mode === "RESUME"
                      ? "bg-emerald-500/18 text-emerald-200 ring-1 ring-inset ring-emerald-500/35"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Resume-Based
                </button>
              </div>
            </div>

            {/* Form Fields */}
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="role-input"
                  className="text-sm font-medium text-zinc-200"
                >
                  Role / Track
                </label>
                <input
                  id="role-input"
                  type="text"
                  value={role}
                  disabled={isBusyOrActive}
                  maxLength={120}
                  onChange={(e) => onRoleChange(e.target.value)}
                  placeholder="Software Engineering Intern"
                  className="w-full rounded-lg border border-zinc-700/90 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={
                    mode === "RESUME" ? "resume-focus-input" : "topic-select"
                  }
                  className="text-sm font-medium text-zinc-200"
                >
                  {mode === "RESUME" ? "Focus Area (optional)" : "Topic"}
                </label>
                {mode === "RESUME" ? (
                  <>
                    <div className="relative flex items-center">
                      <input
                        id="resume-focus-input"
                        type="text"
                        value={resumeFocusArea}
                        disabled={isBusyOrActive}
                        maxLength={120}
                        onChange={(e) =>
                          onResumeFocusAreaChange(e.target.value)
                        }
                        placeholder="e.g., CodeMentor AI & System Design (optional)"
                        className="w-full rounded-lg border border-zinc-700/90 bg-zinc-950 px-3.5 py-2.5 pr-14 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                      {resumeFocusArea.length > 0 && !isBusyOrActive && (
                        <button
                          type="button"
                          onClick={() => onResumeFocusAreaChange("")}
                          aria-label="Clear focus area"
                          className="absolute right-2 rounded px-1.5 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px] font-medium text-zinc-500">
                        Presets:
                      </span>
                      {topicOptions.map((option) => {
                        const isSelected = resumeFocusArea.trim() === option;
                        return (
                          <button
                            key={option}
                            type="button"
                            disabled={isBusyOrActive}
                            onClick={() => onResumeFocusAreaChange(option)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 ${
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
                  </>
                ) : (
                  <select
                    id="topic-select"
                    value={topic}
                    disabled={isBusyOrActive}
                    onChange={(e) => onTopicChange(e.target.value)}
                    className="w-full rounded-lg border border-zinc-700/90 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {topicOptions.map((option) => (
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
                  className="text-sm font-medium text-zinc-200"
                >
                  Interview Style
                </label>
                <select
                  id="style-select"
                  value={style}
                  disabled={isBusyOrActive}
                  onChange={(e) => onStyleChange(e.target.value)}
                  className="w-full rounded-lg border border-zinc-700/90 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {styleOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Privacy Note */}
          <div className="flex items-start gap-2.5 rounded-lg border border-zinc-800/90 bg-zinc-950/60 px-3.5 py-2.5 text-xs text-zinc-400">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
            <p>
              Resume PDFs are parsed in memory and never stored (saving extracted text is optional). Webcam preview stays strictly local in your browser.
            </p>
          </div>
        </section>

        {/* Right Column: Preparation & Launch Card */}
        <section
          aria-labelledby="session-launch-heading"
          className="flex flex-col justify-between gap-5 rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 xl:col-span-5"
        >
          <div className="flex flex-col gap-4">
            <h2
              id="session-launch-heading"
              className="border-b border-zinc-800/80 pb-4 text-sm font-semibold uppercase tracking-wider text-zinc-200"
            >
              {mode === "RESUME" ? "Resume & Launch" : "Session Preview"}
            </h2>

            {mode === "RESUME" ? (
              <div className="-mt-4">
                <ResumeUploadPanel
                  resumeFileName={resumeFileName}
                  resumeText={resumeText}
                  saveResumeText={saveResumeText}
                  disabled={isBusyOrActive}
                  onResumeChange={onResumeChange}
                  onSaveResumeTextChange={onSaveResumeTextChange}
                />
              </div>
            ) : (
              <div className="flex flex-col gap-3 rounded-lg border border-zinc-800/90 bg-zinc-950/60 p-4">
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm">
                  <dt className="text-zinc-500">Mode</dt>
                  <dd className="font-medium text-zinc-100">Topic-Based</dd>
                  <dt className="text-zinc-500">Role / Track</dt>
                  <dd className="truncate font-medium text-zinc-100">
                    {trimmedRole}
                  </dd>
                  <dt className="text-zinc-500">Focus Topic</dt>
                  <dd className="font-medium text-emerald-300">{topic}</dd>
                  <dt className="text-zinc-500">Style</dt>
                  <dd className="font-medium text-zinc-100">{style}</dd>
                  <dt className="text-zinc-500">Max Length</dt>
                  <dd className="font-mono text-zinc-200">{maxDurationLabel}</dd>
                </dl>
                <p className="border-t border-zinc-800/80 pt-3 text-xs leading-relaxed text-zinc-400">
                  Real-time two-way voice interview with live captions and client-side practice coaching estimates.
                </p>
              </div>
            )}

            {/* Active Microphone Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/90 bg-zinc-950/60 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4 shrink-0 text-sky-400"
                >
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <path d="M12 19v3" />
                </svg>
                <span className="truncate text-zinc-200">
                  {selectedMicLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenAudioDevices}
                className="shrink-0 text-xs font-medium text-sky-400 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                Audio &amp; Devices
              </button>
            </div>
          </div>

          {/* Lock Banner, Validation & Launch CTA */}
          <div className="flex flex-col gap-3">
            {isBusyOrActive && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col gap-2 rounded-lg border border-amber-500/35 bg-amber-500/12 px-3.5 py-3 text-xs text-amber-200"
              >
                <p>
                  An interview session is currently active. End it before starting a new one.
                </p>
                <button
                  type="button"
                  onClick={onReturnToLiveStudio}
                  className="w-fit rounded-md border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                >
                  Return to Live Studio
                </button>
              </div>
            )}

            {mode === "RESUME" && !resumeReady && !isBusyOrActive && (
              <p
                role="alert"
                className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
              >
                Upload a resume PDF or paste at least 100 characters of resume text to start a Resume-Based interview.
              </p>
            )}

            {errorMessage && (
              <p
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {errorMessage}
              </p>
            )}

            <button
              type="button"
              onClick={onStartInterview}
              disabled={!canStart}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {status === "Requesting Mic"
                ? "Requesting Mic..."
                : status === "Connecting"
                  ? "Connecting..."
                  : "Start Interview"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
