import path from "node:path";
import cors from "cors";
import express from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "./config.js";
import { DatabaseNotConfiguredError, getPrisma } from "./db.js";
import { evaluateInterviewWithGroq, EvaluatorError } from "./evaluator.js";
import {
  createAudioLiveSession,
  UpstreamSessionError,
} from "./liveSession.js";
import {
  MAX_RESUME_FILENAME_CHARS,
  MAX_RESUME_TEXT_CHARS,
  parseResumePdfBuffer,
  ResumeParseError,
  sanitizeFileName,
} from "./resumeParser.js";

const MAX_FIELD_LENGTH = 120;
const MAX_RESUME_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(cors({ origin: config.clientOrigin }));

const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fileSize: MAX_RESUME_FILE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const mimeOk =
      file.mimetype === "application/pdf" ||
      file.mimetype === "application/x-pdf";
    if (ext !== ".pdf" && !mimeOk) {
      cb(new ResumeParseError("Only PDF files (.pdf) are allowed.", 400));
      return;
    }
    cb(null, true);
  },
});

const CreateSessionSchema = z
  .object({
    mode: z.enum(["TOPIC", "RESUME"]).optional().default("TOPIC"),
    topic: z.string().trim().max(MAX_FIELD_LENGTH).optional(),
    role: z.string().trim().max(MAX_FIELD_LENGTH).optional(),
    style: z.string().trim().max(MAX_FIELD_LENGTH).optional(),
    resumeFileName: z.string().trim().max(MAX_RESUME_FILENAME_CHARS).optional(),
    resumeText: z.string().trim().max(MAX_RESUME_TEXT_CHARS).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.mode === "RESUME") {
      const len = data.resumeText?.length ?? 0;
      if (len < 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["resumeText"],
          message:
            "Resume-based mode requires resume text between 100 and 8,000 characters.",
        });
      }
    }
  });

const SaveTurnSchema = z.object({
  speaker: z.enum(["USER", "AI", "user", "ai"]).transform((val) =>
    val.toUpperCase() === "USER" ? ("USER" as const) : ("AI" as const)
  ),
  text: z.string().trim().min(1).max(10_000),
  timestamp: z.string().optional(),
});

const SaveInterviewSchema = z.object({
  mode: z.enum(["TOPIC", "RESUME"]).optional().default("TOPIC"),
  role: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  topic: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  style: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  model: z.string().trim().min(1).max(MAX_FIELD_LENGTH),
  resumeFileName: z.string().trim().max(MAX_RESUME_FILENAME_CHARS).optional().nullable(),
  resumeText: z.string().trim().max(MAX_RESUME_TEXT_CHARS).optional().nullable(),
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

app.post("/api/resume/parse", (req, res) => {
  resumeUpload.single("file")(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      if (uploadErr instanceof multer.MulterError) {
        if (uploadErr.code === "LIMIT_FILE_SIZE") {
          res.status(413).json({
            error: "PDF file is too large. Maximum allowed size is 5 MB.",
          });
          return;
        }
        res.status(400).json({ error: `Upload error: ${uploadErr.message}` });
        return;
      }
      if (uploadErr instanceof ResumeParseError) {
        res.status(uploadErr.statusCode).json({ error: uploadErr.message });
        return;
      }
      res.status(400).json({ error: "Invalid file upload." });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "No PDF file provided (expected form field 'file')." });
      return;
    }

    const ext = path.extname(file.originalname || "").toLowerCase();
    if (ext && ext !== ".pdf") {
      res.status(400).json({ error: "Only PDF files (.pdf) are allowed." });
      return;
    }

    try {
      const parsed = await parseResumePdfBuffer(file.buffer, file.originalname);
      res.json(parsed);
    } catch (err) {
      if (err instanceof ResumeParseError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error("[POST /api/resume/parse] Unexpected parse failure.");
      res.status(400).json({
        error: "Could not parse this PDF file. Please upload a valid text-based PDF.",
      });
    }
  });
});

app.post("/api/session", async (req, res) => {
  const parsed = CreateSessionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid request payload.",
    });
    return;
  }

  if (!config.geminiApiKey) {
    res.status(503).json({ error: "GEMINI_API_KEY is not configured on the server." });
    return;
  }

  const { mode, topic, role, style, resumeFileName, resumeText } = parsed.data;
  const resolvedTopic =
    mode === "RESUME"
      ? topic || "General Software Engineering"
      : topic || undefined;

  try {
    const session = await createAudioLiveSession(config.geminiLiveModel, {
      mode,
      topic: resolvedTopic,
      role: role || undefined,
      style: style || undefined,
      resumeFileName: mode === "RESUME" && resumeFileName ? sanitizeFileName(resumeFileName) : undefined,
      resumeText: mode === "RESUME" ? resumeText : undefined,
    });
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
    const {
      mode,
      role,
      topic,
      style,
      model,
      resumeFileName,
      resumeText,
      durationSeconds,
      endedAt,
      turns,
    } = parsed.data;

    const saved = await prisma.interviewSession.create({
      data: {
        mode,
        role,
        topic,
        style,
        model,
        resumeFileName:
          mode === "RESUME" && resumeFileName
            ? sanitizeFileName(resumeFileName)
            : null,
        resumeText:
          mode === "RESUME" && resumeText && resumeText.length > 0
            ? resumeText
            : null,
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
        mode: true,
        role: true,
        topic: true,
        style: true,
        model: true,
        resumeFileName: true,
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
        mode: s.mode,
        role: s.role,
        topic: s.topic,
        style: s.style,
        model: s.model,
        resumeFileName: s.resumeFileName,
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
      mode: session.mode === "RESUME" ? "RESUME" : "TOPIC",
      role: session.role,
      topic: session.topic,
      style: session.style,
      durationSeconds: session.durationSeconds,
      resumeText: session.resumeText,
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
