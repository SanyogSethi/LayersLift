export interface TypingSessionState {
  targetText: string;
  typedText: string;
  startedAtMs: number | null;
  endedAtMs: number | null;
  totalKeystrokes: number;
  correctKeystrokes: number;
  errorKeystrokes: number;
  missedKeys: Record<string, number>;
}

export type SelectionEvaluation =
  | { status: 'too_short'; normalized: string }
  | { status: 'too_long'; normalized: string; truncated: string; originalLength: number }
  | { status: 'ready'; text: string };

export const MIN_TYPING_CHARS = 20;
export const MAX_TYPING_CHARS = 1000;

export function normalizeTypingText(raw: string): string {
  return raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function evaluateSelectionLength(raw: string): SelectionEvaluation {
  const normalized = normalizeTypingText(raw);
  if (normalized.length < MIN_TYPING_CHARS) {
    return { status: 'too_short', normalized };
  }
  if (normalized.length > MAX_TYPING_CHARS) {
    return {
      status: 'too_long',
      normalized,
      truncated: normalized.slice(0, MAX_TYPING_CHARS).trimEnd(),
      originalLength: normalized.length,
    };
  }
  return { status: 'ready', text: normalized };
}

export function createTypingSession(targetText: string): TypingSessionState {
  return {
    targetText,
    typedText: '',
    startedAtMs: null,
    endedAtMs: null,
    totalKeystrokes: 0,
    correctKeystrokes: 0,
    errorKeystrokes: 0,
    missedKeys: {},
  };
}

export function applyTypingInput(
  session: TypingSessionState,
  nextValue: string,
  nowMs: number = Date.now(),
): TypingSessionState {
  if (session.endedAtMs !== null) {
    return session;
  }

  const clamped = nextValue.slice(0, session.targetText.length);
  const prev = session.typedText;

  // Backspacing or deletion: keep keystroke accuracy counters intact so fixed mistakes still count.
  if (clamped.length <= prev.length) {
    return {
      ...session,
      typedText: clamped,
    };
  }

  let { startedAtMs, totalKeystrokes, correctKeystrokes, errorKeystrokes } = session;
  const missedKeys = { ...session.missedKeys };

  if (startedAtMs === null) {
    startedAtMs = nowMs;
  }

  for (let i = prev.length; i < clamped.length; i += 1) {
    const ch = clamped[i] ?? '';
    const expected = session.targetText[i] ?? '';
    totalKeystrokes += 1;
    if (ch === expected) {
      correctKeystrokes += 1;
    } else {
      errorKeystrokes += 1;
      const keyLabel = expected === ' ' ? 'Space' : expected;
      missedKeys[keyLabel] = (missedKeys[keyLabel] ?? 0) + 1;
    }
  }

  const completed = clamped.length >= session.targetText.length;

  return {
    ...session,
    typedText: clamped,
    startedAtMs,
    endedAtMs: completed ? nowMs : null,
    totalKeystrokes,
    correctKeystrokes,
    errorKeystrokes,
    missedKeys,
  };
}

export function getTopMissedKeys(
  missedKeys: Record<string, number>,
  limit: number = 3,
): { key: string; count: number }[] {
  return Object.entries(missedKeys)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

export interface TypingStats {
  netWpm: number;
  rawWpm: number;
  accuracy: number | null;
  elapsedMs: number;
  timeFormatted: string;
  characters: number;
  correctCharacters: number;
  uncorrectedErrors: number;
  totalKeystrokes: number;
  errorKeystrokes: number;
  progressPct: number;
  topMissedKeys: { key: string; count: number }[];
}

export function computeTypingStats(
  session: TypingSessionState,
  nowMs: number = Date.now(),
): TypingStats {
  const elapsedMs =
    session.startedAtMs === null
      ? 0
      : Math.max(0, (session.endedAtMs ?? nowMs) - session.startedAtMs);
  const divisorSec = Math.max(1, elapsedMs / 1000);
  const minutes = divisorSec / 60;

  let correctCharacters = 0;
  let uncorrectedErrors = 0;
  for (let i = 0; i < session.typedText.length; i += 1) {
    if (session.typedText[i] === session.targetText[i]) {
      correctCharacters += 1;
    } else {
      uncorrectedErrors += 1;
    }
  }

  const netWpm = session.startedAtMs === null ? 0 : Math.round(correctCharacters / 5 / minutes);
  const rawWpm =
    session.startedAtMs === null ? 0 : Math.round(session.typedText.length / 5 / minutes);
  const accuracy =
    session.totalKeystrokes === 0
      ? null
      : Math.round((session.correctKeystrokes / session.totalKeystrokes) * 100);

  const wholeSec = Math.floor(elapsedMs / 1000);
  const mins = Math.floor(wholeSec / 60);
  const secs = wholeSec % 60;
  const timeFormatted = `${String(mins)}:${String(secs).padStart(2, '0')}`;
  const progressPct =
    session.targetText.length > 0
      ? Math.round((session.typedText.length / session.targetText.length) * 100)
      : 0;

  return {
    netWpm,
    rawWpm,
    accuracy,
    elapsedMs,
    timeFormatted,
    characters: session.targetText.length,
    correctCharacters,
    uncorrectedErrors,
    totalKeystrokes: session.totalKeystrokes,
    errorKeystrokes: session.errorKeystrokes,
    progressPct,
    topMissedKeys: getTopMissedKeys(session.missedKeys, 3),
  };
}
