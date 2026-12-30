"use client";

import { useRef, useState } from "react";
import { parseResumePdf } from "@/lib/interviewApi";

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_TEXT_CHARS = 8_000;
const MIN_TEXT_CHARS = 100;

interface ResumeUploadPanelProps {
  resumeFileName: string | null;
  resumeText: string;
  saveResumeText: boolean;
  disabled: boolean;
  onResumeChange: (fileName: string | null, text: string) => void;
  onSaveResumeTextChange: (save: boolean) => void;
}

export default function ResumeUploadPanel({
  resumeFileName,
  resumeText,
  saveResumeText,
  disabled,
  onResumeChange,
  onSaveResumeTextChange,
}: ResumeUploadPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const handleFile = async (file: File) => {
    setError(null);
    setWarnings([]);

    const isPdf =
      file.type === "application/pdf" ||
      file.type === "application/x-pdf" ||
      file.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      setError("Please select a valid PDF file (.pdf).");
      return;
    }

    if (file.size === 0) {
      setError("The selected PDF file is empty.");
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError("PDF file is too large. Maximum allowed size is 5 MB.");
      return;
    }

    setIsParsing(true);
    try {
      const parsed = await parseResumePdf(file);
      onResumeChange(parsed.fileName, parsed.text);
      setWarnings(parsed.warnings ?? []);
      setShowEditor(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to extract text from PDF."
      );
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled || isParsing) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleClear = () => {
    onResumeChange(null, "");
    setWarnings([]);
    setError(null);
    setShowEditor(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const trimmedLen = resumeText.trim().length;
  const isEditorVisible = showEditor || resumeText.length > 0;

  return (
    <div className="mt-4 flex flex-col gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-zinc-200">
            Resume PDF or Text
          </p>
          <p className="text-xs text-zinc-400">
            Your PDF is parsed in memory on the server and never stored.
          </p>
        </div>

        {!isEditorVisible && (
          <button
            type="button"
            disabled={disabled || isParsing}
            onClick={() => {
              setError(null);
              setShowEditor(true);
            }}
            className="text-xs font-medium text-sky-400 hover:text-sky-300 disabled:opacity-50"
          >
            Paste text instead
          </button>
        )}
      </div>

      {/* Dropzone */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        disabled={disabled || isParsing}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleFile(file);
          }
        }}
      />

      {!isEditorVisible && (
        <div
          role="button"
          tabIndex={disabled || isParsing ? -1 : 0}
          onClick={() => {
            if (!disabled && !isParsing) {
              fileInputRef.current?.click();
            }
          }}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !disabled && !isParsing) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled && !isParsing) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors ${
            disabled || isParsing
              ? "cursor-not-allowed border-zinc-800 bg-zinc-900/40 text-zinc-500"
              : isDragging
                ? "cursor-pointer border-emerald-400 bg-emerald-500/10 text-emerald-200"
                : "cursor-pointer border-zinc-700 bg-zinc-900/40 text-zinc-300 hover:border-zinc-500 hover:bg-zinc-900/70"
          }`}
        >
          <p className="text-sm font-medium">
            {isParsing
              ? "Extracting text from PDF..."
              : "Click to upload or drag and drop your resume PDF"}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Text-based PDF only · max 5 MB
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {warnings.map((warn, idx) => (
        <div
          key={`warn-${idx}`}
          className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          {warn}
        </div>
      ))}

      {isEditorVisible && (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-0.5 font-mono text-sky-300">
                {resumeFileName || "Pasted resume"}
              </span>
              <span
                className={`font-mono ${
                  trimmedLen < MIN_TEXT_CHARS
                    ? "text-amber-300"
                    : "text-zinc-400"
                }`}
              >
                {trimmedLen} / {MAX_TEXT_CHARS} chars
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={disabled || isParsing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-7 items-center rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
              >
                {isParsing ? "Parsing..." : "Replace PDF"}
              </button>
              <button
                type="button"
                disabled={disabled || isParsing}
                onClick={handleClear}
                className="inline-flex min-h-7 items-center rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-zinc-800 disabled:opacity-50"
              >
                Clear
              </button>
            </div>
          </div>

          <label htmlFor="resume-text-editor" className="sr-only">
            Extracted resume text
          </label>
          <textarea
            id="resume-text-editor"
            rows={7}
            maxLength={MAX_TEXT_CHARS}
            disabled={disabled}
            value={resumeText}
            onChange={(e) => onResumeChange(resumeFileName, e.target.value)}
            placeholder="Paste or review your resume text here (you can delete phone, email, or address lines before starting)..."
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={saveResumeText}
                disabled={disabled}
                onChange={(e) => onSaveResumeTextChange(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-900 accent-emerald-500"
              />
              <span>
                Save extracted text with session for future evaluation
              </span>
            </label>
            {!saveResumeText && (
              <span className="text-[11px] text-amber-300">
                Only filename will be saved; later re-evaluation skips resume context.
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
