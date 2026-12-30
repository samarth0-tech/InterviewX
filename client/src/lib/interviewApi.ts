export type InterviewMode = "TOPIC" | "RESUME";

export interface CreateInterviewSessionRequest {
  mode?: InterviewMode;
  topic?: string;
  role?: string;
  style?: string;
  resumeFileName?: string;
  resumeText?: string;
}

export interface CreateInterviewSessionResponse {
  interactionId: string;
  authToken: string;
  model: string;
  expiresAt: string | null;
}

export interface ParsedResumeResponse {
  fileName: string;
  text: string;
  charCount: number;
  truncated: boolean;
  warnings: string[];
}

export interface SavedTurn {
  id?: string;
  speaker: "USER" | "AI";
  text: string;
  orderIndex?: number;
  timestamp: string;
}

export interface AnswerReview {
  question: string;
  candidateAnswerSummary: string;
  feedback: string;
  improvedAnswer: string;
}

export interface EvaluationReport {
  id: string;
  sessionId: string;
  overallScore: number;
  communicationScore: number;
  technicalScore: number;
  structureScore: number;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  answerReviews: AnswerReview[];
  nextSteps: string[];
  evaluatorModel: string;
  createdAt: string;
}

export interface SaveInterviewRequest {
  mode?: InterviewMode;
  role: string;
  topic: string;
  style: string;
  model: string;
  resumeFileName?: string | null;
  resumeText?: string | null;
  durationSeconds: number;
  endedAt?: string;
  turns: Array<{
    speaker: "USER" | "AI";
    text: string;
    timestamp: string;
  }>;
}

export interface SavedInterviewDetail {
  id: string;
  mode: InterviewMode;
  role: string;
  topic: string;
  style: string;
  model: string;
  resumeFileName: string | null;
  resumeText: string | null;
  durationSeconds: number;
  createdAt: string;
  endedAt: string | null;
  turns: SavedTurn[];
  report: EvaluationReport | null;
}

export interface SavedInterviewSummary {
  id: string;
  mode: InterviewMode;
  role: string;
  topic: string;
  style: string;
  model: string;
  resumeFileName: string | null;
  durationSeconds: number;
  createdAt: string;
  endedAt: string | null;
  turnCount: number;
  overallScore: number | null;
  evaluatorModel: string | null;
}

const DEFAULT_API_BASE_URL = "http://localhost:4000";

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  return configured ? configured.replace(/\/+$/, "") : DEFAULT_API_BASE_URL;
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  fallbackError = "Request failed."
): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const endpoint = `${baseUrl}${path}`;

  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      ...options,
      headers: {
        ...(!isFormData && options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers ?? {}),
      },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Network error";
    throw new Error(
      `Cannot reach the InterviewX backend at ${baseUrl} (${detail}). Ensure the Express server is running.`
    );
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const serverMessage =
      data && typeof data.error === "string" ? data.error : null;

    if (response.status === 503 && !serverMessage) {
      throw new Error("Backend returned 503: Service is not configured.");
    }

    throw new Error(
      serverMessage || `${fallbackError} (HTTP ${response.status}).`
    );
  }

  return data as T;
}

export async function parseResumePdf(file: File): Promise<ParsedResumeResponse> {
  const formData = new FormData();
  formData.append("file", file);

  return requestJson<ParsedResumeResponse>(
    "/api/resume/parse",
    {
      method: "POST",
      body: formData,
    },
    "Failed to parse PDF resume"
  );
}

export async function createInterviewSession(
  payload: CreateInterviewSessionRequest
): Promise<CreateInterviewSessionResponse> {
  const data = await requestJson<Record<string, unknown>>(
    "/api/session",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    "Failed to create interview session"
  );

  if (
    !data ||
    typeof data.interactionId !== "string" ||
    typeof data.authToken !== "string" ||
    typeof data.model !== "string"
  ) {
    throw new Error("Backend returned an unexpected session payload.");
  }

  return {
    interactionId: data.interactionId,
    authToken: data.authToken,
    model: data.model,
    expiresAt: typeof data.expiresAt === "string" ? data.expiresAt : null,
  };
}

export async function saveInterview(
  payload: SaveInterviewRequest
): Promise<SavedInterviewDetail> {
  return requestJson<SavedInterviewDetail>(
    "/api/interviews",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    "Failed to save interview"
  );
}

export async function listInterviews(): Promise<SavedInterviewSummary[]> {
  return requestJson<SavedInterviewSummary[]>(
    "/api/interviews",
    { method: "GET" },
    "Failed to load interview history"
  );
}

export async function getInterviewById(
  id: string
): Promise<SavedInterviewDetail> {
  return requestJson<SavedInterviewDetail>(
    `/api/interviews/${encodeURIComponent(id)}`,
    { method: "GET" },
    "Failed to load interview details"
  );
}

export async function evaluateInterview(
  id: string,
  force = false
): Promise<EvaluationReport> {
  const query = force ? "?force=true" : "";
  return requestJson<EvaluationReport>(
    `/api/interviews/${encodeURIComponent(id)}/evaluate${query}`,
    { method: "POST" },
    "Failed to generate evaluation report"
  );
}

export async function deleteInterview(id: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson<{ deleted: boolean; id: string }>(
    `/api/interviews/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    "Failed to delete interview"
  );
}
