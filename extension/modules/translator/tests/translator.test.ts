import { describe, expect, it, vi } from 'vitest';
import {
  computeDownloadProgressPercent,
  createStallWatchdog,
  formatTranslatorError,
  getLanguageLabel,
} from '../model';

describe('Universal Translator model', () => {
  it('formats error names/messages, language labels, and download progress percentages', () => {
    expect(getLanguageLabel('hi')).toBe('Hindi');
    expect(computeDownloadProgressPercent({ loaded: 0.45 })).toBe(45);
    expect(computeDownloadProgressPercent({ loaded: 50, total: 200 })).toBe(25);

    const err = new Error('Pack unavailable');
    err.name = 'NotAllowedError';
    expect(formatTranslatorError(err)).toEqual({
      name: 'NotAllowedError',
      message: 'Pack unavailable',
      display: 'NotAllowedError: Pack unavailable',
    });
  });

  it('aborts only after 60s without progress and resets the timer on downloadprogress events', () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const watchdog = createStallWatchdog(controller, 60_000);

      // Progress at 45s resets the 60s stall timer
      vi.advanceTimersByTime(45_000);
      expect(controller.signal.aborted).toBe(false);
      watchdog.reset();

      // Another 45s without aborting (90s total elapsed, only 45s since last progress)
      vi.advanceTimersByTime(45_000);
      expect(controller.signal.aborted).toBe(false);

      // Final 16s pushes inactivity past 60s -> aborts cleanly
      vi.advanceTimersByTime(16_000);
      expect(controller.signal.aborted).toBe(true);
      watchdog.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
