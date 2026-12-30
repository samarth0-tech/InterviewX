"use client";

import type { EvaluationReport } from "@/lib/interviewApi";

function getScoreTone(score: number): {
  badge: string;
  bar: string;
  label: string;
} {
  if (score >= 80) {
    return {
      badge: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      bar: "bg-emerald-400",
      label: "Strong",
    };
  }
  if (score >= 60) {
    return {
      badge: "border-sky-500/40 bg-sky-500/15 text-sky-300",
      bar: "bg-sky-400",
      label: "Solid",
    };
  }
  if (score >= 40) {
    return {
      badge: "border-amber-500/40 bg-amber-500/15 text-amber-300",
      bar: "bg-amber-400",
      label: "Developing",
    };
  }
  return {
    badge: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    bar: "bg-rose-400",
    label: "Needs Work",
  };
}

function ScoreBar({ label, score }: { label: string; score: number }) {
  const tone = getScoreTone(score);
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-zinc-300">{label}</span>
        <span className="font-mono text-zinc-200">{clamped} / 100</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
        <div
          className={`h-full transition-[width] duration-300 ${tone.bar}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

export default function EvaluationReportCard({
  report,
}: {
  report: EvaluationReport;
}) {
  const overallTone = getScoreTone(report.overallScore);
  const reviews = Array.isArray(report.answerReviews) ? report.answerReviews : [];

  return (
    <section
      aria-labelledby="evaluation-report-heading"
      className="flex flex-col gap-5 rounded-xl border border-zinc-800 bg-zinc-900/70 p-5"
    >
      {/* Header & Overall Score */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-4">
        <div>
          <h2
            id="evaluation-report-heading"
            className="text-sm font-semibold uppercase tracking-wider text-zinc-200"
          >
            AI Evaluation Report
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-zinc-300">
            {report.summary}
          </p>
        </div>

        <div
          className={`flex shrink-0 flex-col items-center rounded-xl border px-4 py-2.5 ${overallTone.badge}`}
        >
          <span className="font-mono text-2xl font-bold leading-none">
            {report.overallScore}
          </span>
          <span className="mt-1 text-[11px] font-medium uppercase tracking-wide">
            {overallTone.label}
          </span>
        </div>
      </div>

      {/* Sub-score Bars */}
      <div className="grid gap-4 sm:grid-cols-3">
        <ScoreBar label="Communication" score={report.communicationScore} />
        <ScoreBar label="Technical Depth" score={report.technicalScore} />
        <ScoreBar label="Structure" score={report.structureScore} />
      </div>

      {/* Strengths & Weaknesses */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/20 p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
            Strengths
          </h3>
          <ul className="list-disc space-y-1.5 pl-4 text-sm text-zinc-200">
            {report.strengths.map((item, idx) => (
              <li key={`str-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="rounded-lg border border-amber-500/20 bg-amber-950/20 p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
            Areas to Improve
          </h3>
          <ul className="list-disc space-y-1.5 pl-4 text-sm text-zinc-200">
            {report.weaknesses.map((item, idx) => (
              <li key={`weak-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Answer-by-Answer Feedback & Rewrites */}
      {reviews.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            Answer-by-Answer Feedback &amp; Rewrites
          </h3>
          <div className="flex flex-col gap-3">
            {reviews.map((review, idx) => (
              <details
                key={`rev-${idx}`}
                open={idx === 0}
                className="group rounded-lg border border-zinc-800 bg-zinc-950/70"
              >
                <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium text-zinc-100 hover:bg-zinc-900/60">
                  <span className="mr-2 font-mono text-xs text-sky-400">
                    Q{idx + 1}
                  </span>
                  {review.question}
                </summary>
                <div className="space-y-3 border-t border-zinc-800/80 px-4 py-3 text-sm">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                      What You Covered
                    </p>
                    <p className="mt-0.5 text-zinc-300">
                      {review.candidateAnswerSummary}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-amber-300">
                      Critique
                    </p>
                    <p className="mt-0.5 text-zinc-200">{review.feedback}</p>
                  </div>
                  <div className="rounded-md border border-emerald-500/20 bg-emerald-950/15 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300">
                      Stronger Rewrite
                    </p>
                    <p className="mt-1 leading-relaxed text-zinc-100">
                      {review.improvedAnswer}
                    </p>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </div>
      )}

      {/* Next Practice Steps */}
      <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
          Next Practice Steps
        </h3>
        <ol className="list-decimal space-y-1.5 pl-4 text-sm text-zinc-200">
          {report.nextSteps.map((step, idx) => (
            <li key={`step-${idx}`}>{step}</li>
          ))}
        </ol>
      </div>

      {/* Footnote */}
      <p className="text-right font-mono text-[11px] text-zinc-500">
        Evaluated by {report.evaluatorModel}
      </p>
    </section>
  );
}
