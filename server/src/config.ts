import "dotenv/config";

export const ALLOWED_LIVE_MODELS = ["gemini-live-duplex-1", "gemini-live-1"] as const;
export type AllowedLiveModel = (typeof ALLOWED_LIVE_MODELS)[number];

function parsePort(rawPort: string | undefined): number {
  if (!rawPort || rawPort.trim() === "") {
    return 4000;
  }
  const parsed = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT value: "${rawPort}". Expected an integer between 1 and 65535.`);
  }
  return parsed;
}

function parseLiveModel(rawModel: string | undefined): AllowedLiveModel {
  const model = rawModel?.trim() || "gemini-live-duplex-1";
  if ((ALLOWED_LIVE_MODELS as readonly string[]).includes(model)) {
    return model as AllowedLiveModel;
  }
  throw new Error(
    `Invalid GEMINI_LIVE_MODEL: "${model}". Allowed values: ${ALLOWED_LIVE_MODELS.join(", ")}.`
  );
}

export const config = {
  port: parsePort(process.env.PORT),
  clientOrigin: process.env.CLIENT_ORIGIN?.trim() || "http://localhost:3000",
  geminiLiveModel: parseLiveModel(process.env.GEMINI_LIVE_MODEL),
  groqEvalModel: process.env.GROQ_EVAL_MODEL?.trim() || "openai/gpt-oss-120b",
  get geminiApiKey(): string {
    return process.env.GEMINI_API_KEY?.trim() ?? "";
  },
  get databaseUrl(): string {
    return process.env.DATABASE_URL?.trim() ?? "";
  },
  get directUrl(): string {
    return process.env.DIRECT_URL?.trim() ?? "";
  },
  get groqApiKey(): string {
    return process.env.GROQ_API_KEY?.trim() ?? "";
  },
} as const;

export function requireGeminiApiKey(): string {
  const key = config.geminiApiKey;
  if (!key) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }
  return key;
}
