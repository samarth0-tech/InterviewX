export type SpeakerRole = "user" | "ai";

export interface TranscriptEntry {
  id: string;
  speaker: SpeakerRole;
  text: string;
  timestamp: string;
  isFinal: boolean;
}

interface ActiveCaptionRow {
  id: string;
  speaker: SpeakerRole;
  committedText: string;
  interimText: string;
  timestamp: string;
  lastUpdatedAt: number;
}

const DEFAULT_PAUSE_THRESHOLD_MS = 900;
const DEFAULT_MAX_WORDS_PER_ROW = 13;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function combineRowText(row: ActiveCaptionRow): string {
  return `${row.committedText}${row.interimText}`.trim();
}

export class RollingCaptionsManager {
  private readonly pauseThresholdMs: number;
  private readonly maxWordsPerRow: number;
  private finalizedEntries: TranscriptEntry[] = [];
  private activeBySpeaker: Partial<Record<SpeakerRole, ActiveCaptionRow>> = {};
  private transcriptSources = new Map<string, SpeakerRole>();
  private sequence = 0;

  constructor(options?: { pauseThresholdMs?: number; maxWordsPerRow?: number }) {
    this.pauseThresholdMs = options?.pauseThresholdMs ?? DEFAULT_PAUSE_THRESHOLD_MS;
    this.maxWordsPerRow = options?.maxWordsPerRow ?? DEFAULT_MAX_WORDS_PER_ROW;
  }

  public startTranscript(
    transcriptId: string | undefined,
    source: string | undefined,
    nowMs = Date.now()
  ): void {
    const speaker = this.mapSourceToSpeaker(source);
    if (transcriptId) {
      this.transcriptSources.set(transcriptId, speaker);
    }

    const existing = this.activeBySpeaker[speaker];
    if (existing && nowMs - existing.lastUpdatedAt > this.pauseThresholdMs) {
      this.finalizeSpeakerRow(speaker);
    }
  }

  public applyDelta(params: {
    transcriptId?: string;
    source?: string;
    text?: string;
    transcriptionType?: string;
    nowMs?: number;
  }): void {
    const nowMs = params.nowMs ?? Date.now();
    const speaker =
      (params.transcriptId ? this.transcriptSources.get(params.transcriptId) : undefined) ??
      this.mapSourceToSpeaker(params.source);

    if (params.transcriptId && !this.transcriptSources.has(params.transcriptId)) {
      this.transcriptSources.set(params.transcriptId, speaker);
    }

    const incomingText = params.text ?? "";
    const isInterim = params.transcriptionType === "interim";

    let active = this.activeBySpeaker[speaker];

    if (active) {
      const pauseExceeded = nowMs - active.lastUpdatedAt > this.pauseThresholdMs;
      const currentWordCount = countWords(combineRowText(active));
      const wordCapReached =
        !isInterim && incomingText.trim().length > 0 && currentWordCount >= this.maxWordsPerRow;

      if (pauseExceeded || wordCapReached) {
        this.finalizeSpeakerRow(speaker);
        active = undefined;
      }
    }

    if (!active) {
      if (!incomingText.trim()) {
        return;
      }
      active = {
        id: this.nextId(speaker),
        speaker,
        committedText: "",
        interimText: "",
        timestamp: new Date(nowMs).toISOString(),
        lastUpdatedAt: nowMs,
      };
      this.activeBySpeaker[speaker] = active;
    }

    if (isInterim) {
      active.interimText = incomingText === "" ? "" : `${active.interimText}${incomingText}`;
    } else {
      active.committedText = `${active.committedText}${incomingText}`;
      active.interimText = "";
    }

    active.lastUpdatedAt = nowMs;

    if (!combineRowText(active)) {
      delete this.activeBySpeaker[speaker];
    }
  }

  public stopTranscript(transcriptId: string | undefined): void {
    const speaker = transcriptId ? this.transcriptSources.get(transcriptId) : undefined;
    if (transcriptId) {
      this.transcriptSources.delete(transcriptId);
    }
    if (speaker) {
      this.finalizeSpeakerRow(speaker);
    }
  }

  public handleInterrupted(): void {
    this.finalizeSpeakerRow("ai");
  }

  public finalizeAll(): void {
    this.finalizeSpeakerRow("user");
    this.finalizeSpeakerRow("ai");
    this.transcriptSources.clear();
  }

  public reset(): void {
    this.finalizedEntries = [];
    this.activeBySpeaker = {};
    this.transcriptSources.clear();
    this.sequence = 0;
  }

  public getEntries(): TranscriptEntry[] {
    const activeEntries: TranscriptEntry[] = [];
    for (const speaker of ["user", "ai"] as const) {
      const row = this.activeBySpeaker[speaker];
      if (!row) continue;
      const text = combineRowText(row);
      if (!text) continue;
      activeEntries.push({
        id: row.id,
        speaker: row.speaker,
        text,
        timestamp: row.timestamp,
        isFinal: false,
      });
    }

    const merged = [...this.finalizedEntries, ...activeEntries];
    merged.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return merged;
  }

  private finalizeSpeakerRow(speaker: SpeakerRole): void {
    const active = this.activeBySpeaker[speaker];
    if (!active) return;
    delete this.activeBySpeaker[speaker];

    const text = combineRowText(active);
    if (!text) return;

    this.finalizedEntries.push({
      id: active.id,
      speaker: active.speaker,
      text,
      timestamp: active.timestamp,
      isFinal: true,
    });
  }

  private mapSourceToSpeaker(source: string | undefined): SpeakerRole {
    return source?.trim().toLowerCase() === "user" ? "user" : "ai";
  }

  private nextId(speaker: SpeakerRole): string {
    this.sequence += 1;
    return `cap_${speaker}_${this.sequence}`;
  }
}

export function mergeCaptionTurns(entries: TranscriptEntry[]): TranscriptEntry[] {
  const merged: TranscriptEntry[] = [];

  for (const entry of entries) {
    const trimmed = entry.text.trim();
    if (!trimmed) continue;

    const prev = merged[merged.length - 1];
    if (prev && prev.speaker === entry.speaker) {
      prev.text = `${prev.text} ${trimmed}`.replace(/\s+/g, " ").trim();
      prev.isFinal = prev.isFinal && entry.isFinal;
    } else {
      merged.push({
        id: entry.id,
        speaker: entry.speaker,
        text: trimmed.replace(/\s+/g, " "),
        timestamp: entry.timestamp,
        isFinal: entry.isFinal,
      });
    }
  }

  return merged;
}

export function formatTranscriptForClipboard(entries: TranscriptEntry[]): string {
  const turns = mergeCaptionTurns(entries);
  return turns
    .map((entry) => {
      const label = entry.speaker === "user" ? "Candidate" : "Interviewer";
      const time = new Date(entry.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      return `[${time}] ${label}: ${entry.text}`;
    })
    .join("\n");
}
