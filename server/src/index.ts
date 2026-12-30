import cors from "cors";
import express from "express";
import { z } from "zod";
import { config } from "./config.js";
import { DatabaseNotConfiguredError, getPrisma } from "./db.js";
import { evaluateInterviewWithGroq, EvaluatorError } from "./evaluator.js";
import {
  createAudioLiveSession,
  type CreateSessionInput,
  UpstreamSessionError,
} from "./liveSession.js";

const MAX_FIELD_LENGTH = 120;

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(cors({ origin: config.clientOrigin }));

function parseOptionalString(value: unknown, fieldName: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`Field "${fieldName}" must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > MAX_FIELD_LENGTH) {
    throw new Error(`Field "${fieldName}" must be at most ${MAX_FIELD_LENGTH} characters.`);
  }
  return trimmed;
}

const SaveTurnSchema = z.object({
  speaker: z.enum(["USER", "AI", "user", "ai"]).transform((val) =>
    val.toUpperCase() === "USER" ? ("USER" as const) : ("AI" as const)
  ),
  text: z.string().trim().min(1).max(10_000),
  timestamp: z.string().optional(),
});

const SaveInterviewSchema = z.object({
  role: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  topic: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  style: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  model: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  durationSeconds: z.number().int().min(0).max(86_400),
  endedAt: z.string().optional().nullable(),
  turns: z.array(SaveTurnSchema).min(1).max(500),
});

function parseSafeDate(value: string | undefined | null, fallback = new Date()): Date {
  if (!value) return fallback;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function isPrismaNotFoundError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2025"
  );
}

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    model: config.geminiLiveModel,
    evalModel: config.groqEvalModel,
    keyConfigured: Boolean(config.geminiApiKey),
    dbConfigured: Boolean(config.databaseUrl),
    groqConfigured: Boolean(config.groqApiKey),
  });
});

app.post("/api/session", async (req, res) => {
  let sessionInput: CreateSessionInput;
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    sessionInput = {
      topic: parseOptionalString(body.topic, "topic"),
      role: parseOptionalString(body.role, "role"),
      style: parseOptionalString(body.style, "style"),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request payload.";
    res.status(400).json({ error: message });
    return;
  }

  if (!config.geminiApiKey) {
    res.status(503).json({ error: "GEMINI_API_KEY is not configured on the server." });
    return;
  }

  try {
    const session = await createAudioLiveSession(config.geminiLiveModel, sessionInput);
    res.status(201).json(session);
  } catch (err) {
    const statusCode = err instanceof UpstreamSessionError ? err.statusCode : 502;
    const message =
      err instanceof Error ? err.message : "Unable to create live interview session.";
    console.error(`[POST /api/session] Error (${statusCode}): ${message}`);
    res.status(statusCode).json({ error: message });
  }
});

app.post("/api/interviews", async (req, res) => {
  const parsed = SaveInterviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid interview payload.",
      details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
    return;
  }

  try {
    const prisma = getPrisma();
    const { role, topic, style, model, durationSeconds, endedAt, turns } = parsed.data;

    const saved = await prisma.interviewSession.create({
      data: {
        role,
        topic,
        style,
        model,
        durationSeconds,
        endedAt: endedAt ? parseSafeDate(endedAt) : new Date(),
        turns: {
          create: turns.map((turn, index) => ({
            speaker: turn.speaker,
            text: turn.text,
            orderIndex: index,
            timestamp: parseSafeDate(turn.timestamp),
          })),
        },
      },
      include: {
        turns: { orderBy: { orderIndex: "asc" } },
        report: true,
      },
    });

    res.status(201).json(saved);
  } catch (err) {
    if (err instanceof DatabaseNotConfiguredError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : "Failed to save interview.";
    console.error(`[POST /api/interviews] Error: ${message}`);
    res.status(500).json({ error: "Failed to save interview session." });
  }
});

app.get("/api/interviews", async (_req, res) => {
  try {
    const prisma = getPrisma();
    const sessions = await prisma.interviewSession.findMany({
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        role: true,
        topic: true,
        style: true,
        model: true,
        durationSeconds: true,
        createdAt: true,
        endedAt: true,
        _count: { select: { turns: true } },
        report: {
          select: {
            overallScore: true,
            evaluatorModel: true,
          },
        },
      },
    });

    res.json(
      sessions.map((s) => ({
        id: s.id,
        role: s.role,
        topic: s.topic,
        style: s.style,
        model: s.model,
        durationSeconds: s.durationSeconds,
        createdAt: s.createdAt,
        endedAt: s.endedAt,
        turnCount: s._count.turns,
        overallScore: s.report?.overallScore ?? null,
        evaluatorModel: s.report?.evaluatorModel ?? null,
      }))
    );
  } catch (err) {
    if (err instanceof DatabaseNotConfiguredError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : "Failed to list interviews.";
    console.error(`[GET /api/interviews] Error: ${message}`);
    res.status(500).json({ error: "Failed to fetch saved interviews." });
  }
});

app.get("/api/interviews/:id", async (req, res) => {
  const id = req.params.id?.trim();
  if (!id) {
    res.status(400).json({ error: "Interview id is required." });
    return;
  }

  try {
    const prisma = getPrisma();
    const session = await prisma.interviewSession.findUnique({
      where: { id },
      include: {
        turns: { orderBy: { orderIndex: "asc" } },
        report: true,
      },
    });

    if (!session) {
      res.status(404).json({ error: "Interview session not found." });
      return;
    }

    res.json(session);
  } catch (err) {
    if (err instanceof DatabaseNotConfiguredError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : "Failed to fetch interview.";
    console.error(`[GET /api/interviews/:id] Error: ${message}`);
    res.status(500).json({ error: "Failed to fetch interview session." });
  }
});

app.post("/api/interviews/:id/evaluate", async (req, res) => {
  const id = req.params.id?.trim();
  if (!id) {
    res.status(400).json({ error: "Interview id is required." });
    return;
  }

  const force = req.query.force === "true";

  try {
    const prisma = getPrisma();
    const session = await prisma.interviewSession.findUnique({
      where: { id },
      include: {
        turns: { orderBy: { orderIndex: "asc" } },
        report: true,
      },
    });

    if (!session) {
      res.status(404).json({ error: "Interview session not found." });
      return;
    }

    if (session.report && !force) {
      res.json(session.report);
      return;
    }

    const hasSubstantiveUserTurn = session.turns.some(
      (turn) => turn.speaker === "USER" && turn.text.trim().length >= 5
    );
    if (!hasSubstantiveUserTurn) {
      res.status(400).json({
        error:
          "Cannot evaluate an interview without at least one candidate answer (minimum 5 characters).",
      });
      return;
    }

    const { report: evalOutput, evaluatorModel } = await evaluateInterviewWithGroq({
      role: session.role,
      topic: session.topic,
      style: session.style,
      durationSeconds: session.durationSeconds,
      turns: session.turns.map((turn) => ({
        speaker: turn.speaker,
        text: turn.text,
        orderIndex: turn.orderIndex,
      })),
    });

    const savedReport = await prisma.evaluationReport.upsert({
      where: { sessionId: session.id },
      update: {
        overallScore: evalOutput.overallScore,
        communicationScore: evalOutput.communicationScore,
        technicalScore: evalOutput.technicalScore,
        structureScore: evalOutput.structureScore,
        summary: evalOutput.summary,
        strengths: evalOutput.strengths,
        weaknesses: evalOutput.weaknesses,
        answerReviews: evalOutput.answerReviews,
        nextSteps: evalOutput.nextSteps,
        evaluatorModel,
      },
      create: {
        sessionId: session.id,
        overallScore: evalOutput.overallScore,
        communicationScore: evalOutput.communicationScore,
        technicalScore: evalOutput.technicalScore,
        structureScore: evalOutput.structureScore,
        summary: evalOutput.summary,
        strengths: evalOutput.strengths,
        weaknesses: evalOutput.weaknesses,
        answerReviews: evalOutput.answerReviews,
        nextSteps: evalOutput.nextSteps,
        evaluatorModel,
      },
    });

    res.json(savedReport);
  } catch (err) {
    if (err instanceof DatabaseNotConfiguredError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof EvaluatorError) {
      if (err.retryAfterSeconds) {
        res.setHeader("Retry-After", String(err.retryAfterSeconds));
      }
      console.error(`[POST /api/interviews/:id/evaluate] Error (${err.statusCode}): ${err.message}`);
      res.status(err.statusCode).json({
        error: err.message,
        ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
      });
      return;
    }
    const message = err instanceof Error ? err.message : "Failed to evaluate interview.";
    console.error(`[POST /api/interviews/:id/evaluate] Error: ${message}`);
    res.status(500).json({ error: "Failed to evaluate interview session." });
  }
});

app.delete("/api/interviews/:id", async (req, res) => {
  const id = req.params.id?.trim();
  if (!id) {
    res.status(400).json({ error: "Interview id is required." });
    return;
  }

  try {
    const prisma = getPrisma();
    await prisma.interviewSession.delete({ where: { id } });
    res.json({ deleted: true, id });
  } catch (err) {
    if (err instanceof DatabaseNotConfiguredError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (isPrismaNotFoundError(err)) {
      res.status(404).json({ error: "Interview session not found." });
      return;
    }
    const message = err instanceof Error ? err.message : "Failed to delete interview.";
    console.error(`[DELETE /api/interviews/:id] Error: ${message}`);
    res.status(500).json({ error: "Failed to delete interview session." });
  }
});

app.listen(config.port, () => {
  console.log(
    `InterviewX server listening on http://localhost:${config.port} (model: ${config.geminiLiveModel}, evalModel: ${config.groqEvalModel})`
  );
});
