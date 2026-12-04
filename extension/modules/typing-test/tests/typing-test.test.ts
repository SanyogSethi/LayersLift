import { describe, expect, it } from 'vitest';
import {
  applyTypingInput,
  computeTypingStats,
  createTypingSession,
  evaluateSelectionLength,
  normalizeTypingText,
} from '../model';

describe('Typing Speed Test model', () => {
  it('normalizes curly quotes, long dashes, and whitespace, and enforces 20..1000 bounds', () => {
    expect(normalizeTypingText('“smart”\u00A0—\n  text\t\there')).toBe('"smart" - text here');
    expect(evaluateSelectionLength('too short').status).toBe('too_short');
    const longText = 'word '.repeat(260);
    const evaluated = evaluateSelectionLength(longText);
    expect(evaluated.status).toBe('too_long');
    if (evaluated.status === 'too_long') {
      expect(evaluated.truncated.length).toBeLessThanOrEqual(1000);
    }
  });

  it('computes net/raw WPM with >= 1s divisor and preserves keystroke accuracy across backspacing', () => {
    const passage = 'Short breaks help keep a steady pace.';
    let session = createTypingSession(passage);
    const t0 = 1_000_000;

    // 1. Type "Shx" (1 error on index 2 where 'o' was expected)
    session = applyTypingInput(session, 'S', t0);
    session = applyTypingInput(session, 'Sh', t0 + 200);
    session = applyTypingInput(session, 'Shx', t0 + 400);

    // 2. Backspace to "Sh", then fix with "ort"
    session = applyTypingInput(session, 'Sh', t0 + 500);
    session = applyTypingInput(session, 'Sho', t0 + 600);
    session = applyTypingInput(session, 'Shor', t0 + 700);
    session = applyTypingInput(session, 'Short', t0 + 800);

    // Total elapsed is 800ms -> formula must use minimum 1 second divisor!
    const earlyStats = computeTypingStats(session, t0 + 800);
    expect(earlyStats.totalKeystrokes).toBe(6); // S, h, x, o, r, t
    expect(earlyStats.errorKeystrokes).toBe(1); // x
    expect(earlyStats.uncorrectedErrors).toBe(0); // fixed by backspace!
    expect(earlyStats.correctCharacters).toBe(5);
    expect(earlyStats.accuracy).toBe(Math.round((5 / 6) * 100)); // 83% (fixed mistake still counts!)
    // Correct chars = 5, divisor = 1s = 1/60 min -> 5 / 5 / (1/60) = 60 net WPM
    expect(earlyStats.netWpm).toBe(60);
    expect(earlyStats.rawWpm).toBe(60);
    expect(earlyStats.topMissedKeys).toEqual([{ key: 'o', count: 1 }]);

    // Complete rest of passage over 12 seconds total
    for (let i = 5; i < passage.length; i += 1) {
      session = applyTypingInput(session, passage.slice(0, i + 1), t0 + 12_000);
    }
    const finalStats = computeTypingStats(session, t0 + 12_000);
    expect(session.endedAtMs).toBe(t0 + 12_000);
    // 37 chars in 12s (0.2 min) -> 37 / 5 / 0.2 = 37 WPM
    expect(finalStats.netWpm).toBe(37);
    expect(finalStats.characters).toBe(passage.length);
  });
});
