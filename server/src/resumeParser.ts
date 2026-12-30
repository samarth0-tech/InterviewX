import path from "node:path";
import { PDFParse } from "pdf-parse";

export const MAX_RESUME_TEXT_CHARS = 8_000;
export const MIN_RESUME_TEXT_CHARS = 50;
export const MAX_RESUME_FILENAME_CHARS = 120;

export interface ParsedResumeResult {
  fileName: string;
  text: string;
  charCount: number;
  truncated: boolean;
  warnings: string[];
}

export class ResumeParseError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "ResumeParseError";
    this.statusCode = statusCode;
  }
}

function hasPdfMagicHeader(buffer: Buffer): boolean {
  if (buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

export function sanitizeFileName(rawName: string | undefined): string {
  const base = path.basename(rawName?.trim() || "resume.pdf");
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").trim() || "resume.pdf";
  return cleaned.slice(0, MAX_RESUME_FILENAME_CHARS);
}

function normalizeExtractedText(rawText: string): string {
  const normalizedLineEndings = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalizedLineEndings
    .split("\n")
    .filter((line) => !/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/.test(line))
    .map((line) => line.replace(/[ \t]+$/g, "").replace(/[ \t]{2,}/g, " "));

  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function mapPdfErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message.toLowerCase() : "";

  if (name === "PasswordException" || message.includes("password") || message.includes("encrypted")) {
    return "This PDF is password-protected or encrypted. Please upload an unlocked PDF or paste your resume text manually.";
  }

  return "Could not parse this PDF file. It may be corrupted or unsupported. Please upload a valid text-based PDF or paste your resume text manually.";
}

export async function parseResumePdfBuffer(
  buffer: Buffer,
  rawFileName?: string
): Promise<ParsedResumeResult> {
  const fileName = sanitizeFileName(rawFileName);

  if (!buffer || buffer.length === 0) {
    throw new ResumeParseError("The uploaded file is empty.");
  }

  if (!hasPdfMagicHeader(buffer)) {
    throw new ResumeParseError(
      "Invalid file format: the uploaded file is not a valid PDF (missing %PDF- header)."
    );
  }

  let parser: PDFParse | null = null;
  let rawText = "";

  try {
    parser = new PDFParse({ data: buffer });
    const result = await parser.getText({ pageJoiner: "" });
    if (Array.isArray(result?.pages) && result.pages.length > 0) {
      rawText = result.pages
        .map((page) => (typeof page?.text === "string" ? page.text.trim() : ""))
        .filter((pageText) => pageText.length > 0)
        .join("\n\n");
    } else {
      rawText = typeof result?.text === "string" ? result.text : "";
    }
  } catch (err) {
    throw new ResumeParseError(mapPdfErrorMessage(err), 400);
  } finally {
    if (parser && typeof parser.destroy === "function") {
      try {
        await parser.destroy();
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  const normalized = normalizeExtractedText(rawText);
  if (normalized.length < MIN_RESUME_TEXT_CHARS) {
    throw new ResumeParseError(
      "No readable text was found in this PDF (it may be a scanned/image-only PDF). Please upload a text-based PDF or paste your resume text manually.",
      400
    );
  }

  const warnings: string[] = [];
  let text = normalized;
  let truncated = false;

  if (normalized.length > MAX_RESUME_TEXT_CHARS) {
    text = normalized.slice(0, MAX_RESUME_TEXT_CHARS).trimEnd();
    truncated = true;
    warnings.push(
      `Resume text was truncated from ${normalized.length} to ${MAX_RESUME_TEXT_CHARS} characters. You can review or trim it below.`
    );
  }

  return {
    fileName,
    text,
    charCount: text.length,
    truncated,
    warnings,
  };
}
