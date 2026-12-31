/**
 * Pure TypeScript speech metrics helper for InterviewX Live Speech Coaching HUD.
 *
 * NOTE: All filler-word counts, pacing (~WPM), and talk-time ratios are approximate
 * rule-based practice indicators computed locally in the browser from merged
 * transcript text and audio-energy timers. They cannot replace full grammatical
 * parsing, and live speech-to-text captions may occasionally omit spoken fillers.
 */

export interface SpeechMetricTurn {
  id: string;
  speaker: "user" | "ai";
  text: string;
  timestamp?: string;
  isFinal?: boolean;
}

export interface FillerWordCounts {
  um: number;
  uh: number;
  like: number;
  basically: number;
}

export interface SpeechTextMetrics {
  totalEstimated: number;
  counts: FillerWordCounts;
  likeRawCount: number;
  likeExcludedCount: number;
  userWordCount: number;
  userTurnCount: number;
}

export interface TalkRatio {
  userPercent: number;
  aiPercent: number;
}

const UM_REGEX = /\bum+\b/gi;
const UH_REGEX = /\buh+\b/gi;
const BASICALLY_REGEX = /\bbasically\b/gi;
const LIKE_REGEX = /\blike\b/gi;

// Non-filler patterns checked when "like" is NOT preceded by a comma (pause boundary).
// Includes desire/preference verbs, comparison/linking verbs, and example nouns.
const LIKE_EXCLUDED_PREFIX_REGEX =
  /(?:^|[\s([{"'])(?:(?:i|you|we|they)'d|'d|i|you|we|they|would|could|should|will|might|do|don't|did|didn't|does|doesn't|also|really|actually)(?:\s+not)?\s+$|(?:^|[\s([{"'])(?:looks?|sounds?|seems?|feels?|acts?|tastes?|works?|is|was|are|were|be|been|being|something|anything|nothing|everything|stuff|things|people|cases|features|tools|just|more)\s+$/i;

const LIKE_EXCLUDED_SUFFIX_REGEX = /^\s+to\b/i;

function normalizeText(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
}

function countRegexMatches(text: string, regex: RegExp): number {
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}

function countWords(text: string): number {
  if (!text) return 0;
  const tokens = text.split(" ");
  let count = 0;
  for (const token of tokens) {
    if (/[a-z0-9]/i.test(token)) {
      count += 1;
    }
  }
  return count;
}

function analyzeLikeOccurrences(text: string): {
  rawCount: number;
  estimatedFillerCount: number;
  excludedCount: number;
} {
  let rawCount = 0;
  let estimatedFillerCount = 0;
  let excludedCount = 0;

  LIKE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LIKE_REGEX.exec(text)) !== null) {
    rawCount += 1;
    const start = match.index;
    const end = start + match[0].length;
    const before = text.slice(0, start);
    const after = text.slice(end);

    const hasCommaBefore = /,\s*$/.test(before);
    const hasCommaAfter = /^\s*,/.test(after);

    // Comma-bracketed ", like," (e.g. "It was, like, really slow") is strongly filler.
    if (hasCommaBefore && hasCommaAfter) {
      estimatedFillerCount += 1;
      continue;
    }

    // When not separated by a preceding comma, exclude clear verb/comparison/example uses.
    if (
      !hasCommaBefore &&
      (LIKE_EXCLUDED_PREFIX_REGEX.test(before) ||
        LIKE_EXCLUDED_SUFFIX_REGEX.test(after))
    ) {
      excludedCount += 1;
      continue;
    }

    estimatedFillerCount += 1;
  }

  return { rawCount, estimatedFillerCount, excludedCount };
}

/**
 * Deduplicates user turns by `id` (keeping the latest entry for any repeated `id`,
 * while preserving separate turns that share text but have distinct `id`s) and
 * computes rule-based filler-word and word-count metrics directly from the snapshot.
 */
export function computeSpeechTextMetrics(
  turns: readonly SpeechMetricTurn[]
): SpeechTextMetrics {
  const userTurnsById = new Map<string, string>();
  const orderedIds: string[] = [];

  for (const turn of turns) {
    if (turn.speaker !== "user") {
      continue;
    }
    const normalized = normalizeText(turn.text);
    if (!normalized) {
      continue;
    }
    if (!userTurnsById.has(turn.id)) {
      orderedIds.push(turn.id);
    }
    // Keep the latest snapshot for duplicate IDs.
    userTurnsById.set(turn.id, normalized);
  }

  let um = 0;
  let uh = 0;
  let basically = 0;
  let likeRawCount = 0;
  let like = 0;
  let likeExcludedCount = 0;
  let userWordCount = 0;

  for (const id of orderedIds) {
    const text = userTurnsById.get(id);
    if (!text) continue;

    um += countRegexMatches(text, UM_REGEX);
    uh += countRegexMatches(text, UH_REGEX);
    basically += countRegexMatches(text, BASICALLY_REGEX);

    const likeStats = analyzeLikeOccurrences(text);
    likeRawCount += likeStats.rawCount;
    like += likeStats.estimatedFillerCount;
    likeExcludedCount += likeStats.excludedCount;

    userWordCount += countWords(text);
  }

  const totalEstimated = um + uh + like + basically;

  return {
    totalEstimated,
    counts: { um, uh, like, basically },
    likeRawCount,
    likeExcludedCount,
    userWordCount,
    userTurnCount: orderedIds.length,
  };
}

/**
 * Computes approximate speaking pace (~WPM) from actual user speaking duration.
 * Returns null below 5,000 ms of speech or 10 words to avoid noisy spikes.
 */
export function computeApproxWpm(
  wordCount: number,
  userTalkMs: number
): number | null {
  if (!Number.isFinite(wordCount) || !Number.isFinite(userTalkMs)) {
    return null;
  }
  if (userTalkMs < 5000 || wordCount < 10) {
    return null;
  }
  return Math.round(wordCount / (userTalkMs / 60000));
}

/**
 * Computes rounded integer User vs AI talk-time percentages summing to 100.
 * Returns null when combined speaking time is below 1,000 ms.
 */
export function computeTalkRatio(
  userTalkMs: number,
  aiTalkMs: number
): TalkRatio | null {
  const safeUser = Number.isFinite(userTalkMs) ? Math.max(0, userTalkMs) : 0;
  const safeAi = Number.isFinite(aiTalkMs) ? Math.max(0, aiTalkMs) : 0;
  const total = safeUser + safeAi;

  if (total < 1000) {
    return null;
  }

  const userPercent = Math.round((safeUser / total) * 100);
  const aiPercent = 100 - userPercent;

  return { userPercent, aiPercent };
}

/**
 * Formats a duration in milliseconds as `m:ss` (clamping invalid/negative values to `0:00`).
 */
export function formatDurationMs(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
