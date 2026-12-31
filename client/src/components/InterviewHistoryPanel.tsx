"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteInterview,
  evaluateInterview,
  getInterviewById,
  listInterviews,
  type SavedInterviewDetail,
  type SavedInterviewSummary,
} from "@/lib/interviewApi";
import EvaluationReportCard from "@/components/EvaluationReportCard";

type ModeFilter = "ALL" | "TOPIC" | "RESUME";

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export default function InterviewHistoryPanel({
  refreshSignal,
  isActive = true,
  onNewInterview,
}: {
  refreshSignal: number;
  isActive?: boolean;
  onNewInterview?: () => void;
}) {
  const [sessions, setSessions] = useState<SavedInterviewSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] =
    useState<SavedInterviewDetail | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [modeFilter, setModeFilter] = useState<ModeFilter>("ALL");
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const hasLoadedRef = useRef(false);
  const isFetchingRef = useRef(false);
  const isDirtyRef = useRef(false);
  const lastRefreshSignalRef = useRef(refreshSignal);

  const loadList = useCallback(async () => {
    if (isFetchingRef.current) return;
    setLoadingList(true);
    setError(null);
    const fetchSignal = lastRefreshSignalRef.current;
    isFetchingRef.current = true;
    try {
      const items = await listInterviews();
      setSessions(items);
      hasLoadedRef.current = true;
      if (lastRefreshSignalRef.current === fetchSignal) {
        isDirtyRef.current = false;
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load saved interviews."
      );
    } finally {
      isFetchingRef.current = false;
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    const refreshChanged = refreshSignal !== lastRefreshSignalRef.current;
    if (refreshChanged) {
      lastRefreshSignalRef.current = refreshSignal;
      isDirtyRef.current = true;
    }

    if (!isActive) {
      return;
    }

    if (hasLoadedRef.current && !isDirtyRef.current) {
      return;
    }

    if (isFetchingRef.current) {
      return;
    }

    let active = true;
    const fetchSignal = lastRefreshSignalRef.current;
    isFetchingRef.current = true;

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoadingList(true);
        return listInterviews();
      })
      .then((items) => {
        if (!active || !items) return;
        setSessions(items);
        hasLoadedRef.current = true;
        if (lastRefreshSignalRef.current === fetchSignal) {
          isDirtyRef.current = false;
        }
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load saved interviews."
        );
      })
      .finally(() => {
        isFetchingRef.current = false;
        if (active) {
          setLoadingList(false);
        }
      });

    return () => {
      active = false;
    };
  }, [isActive, refreshSignal]);

  const handleSelectSession = async (id: string) => {
    setSelectedId(id);
    setCopiedTranscript(false);
    setLoadingDetail(true);
    setError(null);
    try {
      const detail = await getInterviewById(id);
      setSelectedDetail(detail);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load interview details."
      );
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleGenerateReport = async (id: string) => {
    setEvaluatingId(id);
    setError(null);
    try {
      const report = await evaluateInterview(id);
      setSelectedDetail((prev) =>
        prev && prev.id === id ? { ...prev, report } : prev
      );
      setSessions((prev) =>
        prev.map((s) =>
          s.id === id
            ? {
                ...s,
                overallScore: report.overallScore,
                evaluatorModel: report.evaluatorModel,
              }
            : s
        )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to generate report."
      );
    } finally {
      setEvaluatingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = window.confirm(
      "Delete this saved interview and its evaluation report?"
    );
    if (!confirmed) return;

    setDeletingId(id);
    setError(null);
    try {
      await deleteInterview(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (selectedId === id) {
        setSelectedId(null);
        setSelectedDetail(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete interview."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyDetailTranscript = async () => {
    if (!selectedDetail || selectedDetail.turns.length === 0) return;
    const text = selectedDetail.turns
      .map((turn) => {
        const speaker = turn.speaker === "AI" ? "Interviewer" : "You";
        return `${speaker}: ${turn.text}`;
      })
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 1800);
    } catch {
      setError("Could not copy transcript to clipboard.");
    }
  };

  const filteredSessions = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return sessions.filter((session) => {
      if (modeFilter !== "ALL" && session.mode !== modeFilter) {
        return false;
      }
      if (!needle) return true;
      return (
        session.role.toLowerCase().includes(needle) ||
        session.topic.toLowerCase().includes(needle) ||
        session.style.toLowerCase().includes(needle) ||
        (session.resumeFileName?.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [sessions, modeFilter, searchQuery]);

  const hasActiveFilters = modeFilter !== "ALL" || searchQuery.trim().length > 0;

  const hasUserTurn =
    selectedDetail?.turns.some(
      (t) => t.speaker === "USER" && t.text.trim().length >= 5
    ) ?? false;

  const handleResetFilters = () => {
    setModeFilter("ALL");
    setSearchQuery("");
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-200">
              Past Interviews
            </h2>
            <span className="inline-flex items-center rounded-full border border-zinc-700/80 bg-zinc-800/80 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-300">
              {sessions.length}
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Saved transcripts and AI evaluation reports stored in Neon Postgres.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadList()}
          disabled={loadingList}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loadingList ? (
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
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          )}
          {loadingList ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {/* Error Recovery Banner */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200"
        >
          <div className="flex flex-col gap-0.5">
            <span className="font-medium">{error}</span>
            <span className="text-xs text-rose-200/80">
              Make sure the local InterviewX server is running and the database is reachable.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadList()}
            disabled={loadingList}
            className="inline-flex min-h-8 items-center rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:opacity-50"
          >
            Retry
          </button>
        </div>
      )}

      {/* Initial Loading Skeleton */}
      {loadingList && sessions.length === 0 ? (
        <div
          aria-busy="true"
          aria-label="Loading saved interviews"
          className="grid grid-cols-1 gap-4 xl:grid-cols-12"
        >
          <div className="flex flex-col gap-2.5 xl:col-span-4">
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="h-24 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/60 motion-reduce:animate-none"
              />
            ))}
          </div>
          <div className="h-80 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/40 motion-reduce:animate-none xl:col-span-8" />
        </div>
      ) : sessions.length === 0 ? (
        /* Empty State (0 saved interviews) */
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 px-6 py-14 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-zinc-700 bg-zinc-800/80 text-zinc-400">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-5 w-5"
            >
              <path d="M12 8v4l2.5 2.5" />
              <circle cx="12" cy="12" r="9" />
            </svg>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              No saved interviews yet
            </h3>
            <p className="mt-1 max-w-sm text-xs text-zinc-400">
              Complete a live voice interview to save its transcript and generate an AI evaluation report here.
            </p>
          </div>
          {onNewInterview && (
            <button
              type="button"
              onClick={onNewInterview}
              className="mt-1 inline-flex min-h-9 items-center justify-center rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
            >
              New Interview
            </button>
          )}
        </div>
      ) : (
        /* Responsive Split-Pane Layout */
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Left Column: Search, Mode Filters & Scrollable List */}
          <div className="flex min-w-0 flex-col gap-3 xl:col-span-4">
            <div className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              <div className="relative">
                <label htmlFor="history-search" className="sr-only">
                  Search past interviews
                </label>
                <input
                  id="history-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by role, topic, or style..."
                  className="w-full rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                />
              </div>

              <div
                role="group"
                aria-label="Filter interviews by mode"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(["ALL", "TOPIC", "RESUME"] as const).map((option) => {
                  const active = modeFilter === option;
                  const label =
                    option === "ALL"
                      ? "All"
                      : option === "TOPIC"
                        ? "Topic"
                        : "Resume";
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setModeFilter(option)}
                      className={`inline-flex min-h-7 items-center rounded-md border px-2.5 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                        active
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                          : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredSessions.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-8 text-center">
                <p className="text-xs text-zinc-400">
                  No interviews match the current filters.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex min-h-8 items-center rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              <ul className="flex flex-col gap-2.5 pr-1 xl:max-h-[calc(100vh-14rem)] xl:overflow-y-auto">
                {filteredSessions.map((session) => {
                  const isSelected = selectedId === session.id;
                  return (
                    <li
                      key={session.id}
                      className={`rounded-xl border transition-colors ${
                        isSelected
                          ? "border-emerald-500/50 bg-emerald-950/15"
                          : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-700"
                      }`}
                    >
                      <button
                        type="button"
                        aria-current={isSelected ? "true" : undefined}
                        onClick={() => void handleSelectSession(session.id)}
                        className="flex w-full flex-col gap-1.5 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-zinc-100">
                              {session.role}
                            </span>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                                session.mode === "RESUME"
                                  ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                                  : "border-zinc-700 bg-zinc-800 text-zinc-400"
                              }`}
                            >
                              {session.mode === "RESUME" ? "Resume" : "Topic"}
                            </span>
                          </div>
                          {session.overallScore !== null ? (
                            <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                              {session.overallScore}
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
                              Not graded
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-zinc-400">
                          {session.topic} · {session.style}
                        </p>
                        <div className="flex items-center justify-between font-mono text-[11px] text-zinc-500">
                          <span>
                            {new Date(session.createdAt).toLocaleDateString()} ·{" "}
                            {formatDuration(session.durationSeconds)} ·{" "}
                            {session.turnCount} turns
                          </span>
                        </div>
                      </button>
                      <div className="flex justify-end border-t border-zinc-800/70 px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDelete(session.id)}
                          disabled={deletingId === session.id}
                          className="rounded px-1.5 py-0.5 text-xs font-medium text-rose-400 transition-colors hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
                        >
                          {deletingId === session.id ? "Deleting..." : "Delete"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Right Column: Selected Session Detail */}
          <div className="flex min-w-0 flex-col gap-4 xl:col-span-8">
            {loadingDetail ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 px-5 py-14 text-sm text-zinc-400">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-4 w-4 animate-spin text-emerald-400 motion-reduce:animate-none"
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
                Loading interview details...
              </div>
            ) : !selectedDetail ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 px-6 py-14 text-center">
                <p className="text-sm font-medium text-zinc-300">
                  Select an interview from the list
                </p>
                <p className="text-xs text-zinc-500">
                  View its full transcript, session details, and AI evaluation report here.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800/80 pb-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-white">
                          {selectedDetail.role}
                        </h3>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                            selectedDetail.mode === "RESUME"
                              ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                              : "border-zinc-700 bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {selectedDetail.mode === "RESUME" ? "Resume" : "Topic"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        {selectedDetail.topic} · {selectedDetail.style} ·{" "}
                        <span className="font-mono">
                          {formatDuration(selectedDetail.durationSeconds)}
                        </span>{" "}
                        · <span className="font-mono">{selectedDetail.model}</span>
                        {selectedDetail.mode === "RESUME" &&
                          selectedDetail.resumeFileName && (
                            <>
                              {" "}
                              ·{" "}
                              <span className="font-mono text-sky-300">
                                {selectedDetail.resumeFileName}
                              </span>
                            </>
                          )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyDetailTranscript()}
                        disabled={selectedDetail.turns.length === 0}
                        className="inline-flex min-h-8 items-center rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {copiedTranscript ? "Copied!" : "Copy Transcript"}
                      </button>

                      {!selectedDetail.report && hasUserTurn && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleGenerateReport(selectedDetail.id)
                          }
                          disabled={evaluatingId === selectedDetail.id}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-50"
                        >
                          {evaluatingId === selectedDetail.id && (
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
                                strokeWidth="2.5"
                                className="opacity-30"
                              />
                              <path
                                d="M21 12a9 9 0 0 0-9-9"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                              />
                            </svg>
                          )}
                          {evaluatingId === selectedDetail.id
                            ? "Evaluating..."
                            : "Generate AI Evaluation"}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Merged Transcript */}
                  <ul className="mt-4 max-h-96 space-y-2.5 overflow-y-auto pr-1">
                    {selectedDetail.turns.map((turn, idx) => {
                      const isAi = turn.speaker === "AI";
                      return (
                        <li
                          key={turn.id ?? `turn-${idx}`}
                          className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                            isAi
                              ? "border-emerald-500/20 bg-emerald-950/15"
                              : "border-sky-500/25 bg-sky-950/20"
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between text-xs">
                            <span
                              className={`font-semibold ${
                                isAi ? "text-emerald-300" : "text-sky-300"
                              }`}
                            >
                              {isAi ? "Interviewer" : "You"}
                            </span>
                            <span className="font-mono text-[11px] text-zinc-500">
                              {new Date(turn.timestamp).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                                second: "2-digit",
                              })}
                            </span>
                          </div>
                          <p className="leading-relaxed text-zinc-100">
                            {turn.text}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {selectedDetail.report && (
                  <EvaluationReportCard report={selectedDetail.report} />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
