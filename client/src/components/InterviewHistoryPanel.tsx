"use client";

import { useCallback, useEffect, useState } from "react";
import {
  deleteInterview,
  evaluateInterview,
  getInterviewById,
  listInterviews,
  type SavedInterviewDetail,
  type SavedInterviewSummary,
} from "@/lib/interviewApi";
import EvaluationReportCard from "@/components/EvaluationReportCard";

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export default function InterviewHistoryPanel({
  refreshSignal,
}: {
  refreshSignal: number;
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

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const items = await listInterviews();
      setSessions(items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load saved interviews."
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    listInterviews()
      .then((items) => {
        if (active) setSessions(items);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load saved interviews."
          );
        }
      });
    return () => {
      active = false;
    };
  }, [refreshSignal]);

  const handleSelectSession = async (id: string) => {
    setSelectedId(id);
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

  const hasUserTurn =
    selectedDetail?.turns.some(
      (t) => t.speaker === "USER" && t.text.trim().length >= 5
    ) ?? false;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-200">
            Past Interviews
          </h2>
          <p className="text-xs text-zinc-400">
            Saved transcripts and AI evaluation reports stored in Neon Postgres.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadList()}
          disabled={loadingList}
          className="inline-flex min-h-8 items-center rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
        >
          {loadingList ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200"
        >
          {error}
        </div>
      )}

      {sessions.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 px-5 py-10 text-center text-sm text-zinc-400">
          No saved interviews yet. Complete a live interview session to save it here.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Session List */}
          <ul className="flex flex-col gap-2.5 lg:col-span-5">
            {sessions.map((session) => {
              const isSelected = selectedId === session.id;
              return (
                <li
                  key={session.id}
                  className={`rounded-xl border transition-colors ${
                    isSelected
                      ? "border-emerald-500/50 bg-zinc-900"
                      : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-700"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectSession(session.id)}
                    className="flex w-full flex-col gap-1.5 px-4 py-3 text-left"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-zinc-100">
                          {session.role}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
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
                    <p className="text-xs text-zinc-400">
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
                      className="text-xs font-medium text-rose-400 hover:text-rose-300 disabled:opacity-50"
                    >
                      {deletingId === session.id ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          {/* Selected Session Detail */}
          <div className="flex flex-col gap-4 lg:col-span-7">
            {loadingDetail ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 px-5 py-10 text-center text-sm text-zinc-400">
                Loading interview details...
              </div>
            ) : !selectedDetail ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 px-5 py-10 text-center text-sm text-zinc-400">
                Select an interview from the list to view its transcript and report.
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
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
                      <p className="text-xs text-zinc-400">
                        {selectedDetail.topic} · {selectedDetail.style} ·{" "}
                        {formatDuration(selectedDetail.durationSeconds)} ·{" "}
                        <span className="font-mono">{selectedDetail.model}</span>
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

                    {!selectedDetail.report && hasUserTurn && (
                      <button
                        type="button"
                        onClick={() => void handleGenerateReport(selectedDetail.id)}
                        disabled={evaluatingId === selectedDetail.id}
                        className="inline-flex min-h-9 items-center rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        {evaluatingId === selectedDetail.id
                          ? "Evaluating..."
                          : "Generate Report"}
                      </button>
                    )}
                  </div>

                  {/* Merged Transcript */}
                  <ul className="mt-4 max-h-72 space-y-2.5 overflow-y-auto pr-1">
                    {selectedDetail.turns.map((turn, idx) => {
                      const isAi = turn.speaker === "AI";
                      return (
                        <li
                          key={turn.id ?? `turn-${idx}`}
                          className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                            isAi
                              ? "border-zinc-800 bg-zinc-950/90"
                              : "border-emerald-500/25 bg-emerald-950/25"
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between text-xs">
                            <span
                              className={`font-semibold ${
                                isAi ? "text-sky-300" : "text-emerald-300"
                              }`}
                            >
                              {isAi ? "Interviewer (AI)" : "You (Candidate)"}
                            </span>
                            <span className="font-mono text-zinc-500">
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
