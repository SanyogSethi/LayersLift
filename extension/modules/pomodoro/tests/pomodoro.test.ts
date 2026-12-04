import { describe, expect, it, vi } from 'vitest';
import { offscreenAudio } from '../../../core/offscreen';
import type { ModuleContext } from '../../../core/types';
import { pomodoroBackground } from '../background';
import {
  completeOrSkipPomodoro,
  computeRemainingMs,
  createInitialPomodoroState,
  formatBadgeMinutes,
  formatCountdown,
  pausePomodoro,
  reconcilePomodoroState,
  resetPomodoro,
  startOrResumePomodoro,
  type PomodoroState,
} from '../model';

describe('Pomodoro Timer model', () => {
  it('computes remaining time from stored end timestamp with zero drift over 25 minutes', () => {
    const startMs = 1_700_000_000_000;
    const initial = createInitialPomodoroState();
    const running = startOrResumePomodoro(initial, startMs);

    expect(running.endTimestamp).toBe(startMs + 25 * 60_000);
    // After 10 minutes hidden or browser idle
    expect(computeRemainingMs(running, startMs + 10 * 60_000)).toBe(15 * 60_000);
    expect(formatCountdown(computeRemainingMs(running, startMs + 10 * 60_000))).toBe('15:00');
    expect(formatBadgeMinutes(18 * 60_000 - 20_000)).toBe('18m');

    // Exact 25-minute boundary -> zero remaining and transitions cleanly
    const reconciled = reconcilePomodoroState(running, startMs + 25 * 60_000);
    expect(reconciled.changed).toBe(true);
    expect(reconciled.state.status).toBe('done');
    expect(reconciled.state.mode).toBe('short_break');

    // After browser slept past end time -> missed_end state
    const slept = reconcilePomodoroState(running, startMs + 30 * 60_000);
    expect(slept.changed).toBe(true);
    expect(slept.state.status).toBe('missed_end');
    expect(slept.state.mode).toBe('short_break');
  });

  it('pauses, resumes, resets, and cycles focus -> short break -> long break', () => {
    const t0 = 10_000;
    let state = startOrResumePomodoro(createInitialPomodoroState(), t0);
    state = pausePomodoro(state, t0 + 60_000);
    expect(state.status).toBe('paused');
    expect(state.remainingMsWhenPaused).toBe(24 * 60_000);

    state = startOrResumePomodoro(state, t0 + 120_000);
    expect(state.endTimestamp).toBe(t0 + 120_000 + 24 * 60_000);

    state = resetPomodoro(state);
    expect(state.status).toBe('idle');
    expect(computeRemainingMs(state)).toBe(25 * 60_000);

    // Advance to session 4 of 4 and complete focus -> triggers long_break
    let cycleState = { ...createInitialPomodoroState(), sessionNumber: 4 };
    cycleState = completeOrSkipPomodoro(cycleState, t0, { fromAlarm: true });
    expect(cycleState.mode).toBe('long_break');
    cycleState = completeOrSkipPomodoro(cycleState, t0, { fromAlarm: false });
    expect(cycleState.mode).toBe('focus');
    expect(cycleState.sessionNumber).toBe(1);
  });

  it('plays completion chime via offscreenAudio without touching speech lock on session-end alarm', async () => {
    const playSpy = vi.spyOn(offscreenAudio, 'playChime').mockResolvedValue(true);
    const lockCalls: string[] = [];
    const store = new Map<string, unknown>();

    const runningState: PomodoroState = {
      ...startOrResumePomodoro(createInitialPomodoroState(), Date.now() - 25 * 60_000),
      settings: {
        ...createInitialPomodoroState().settings,
        playSound: true,
        notifyOnEnd: false,
      },
    };
    store.set('state', runningState);

    const ctx: ModuleContext = {
      moduleId: 'pomodoro',
      storage: {
        get: <T>(key: string, fallback: T) => Promise.resolve((store.get(key) as T) ?? fallback),
        set: (key: string, value: unknown) => {
          store.set(key, value);
          return Promise.resolve();
        },
        remove: (key: string) => {
          store.delete(key);
          return Promise.resolve();
        },
        clearAll: () => {
          store.clear();
          return Promise.resolve();
        },
      },
      messaging: {
        sendToBackground: () => Promise.resolve(undefined),
        sendToTab: () => Promise.resolve(undefined),
      },
      events: {
        emit: () => Promise.resolve(),
        on: () => () => undefined,
      },
      locks: {
        acquire: (resource) => {
          lockCalls.push(resource);
          return Promise.resolve(true);
        },
        release: () => undefined,
        isHeldByOther: () => false,
      },
      alarms: {
        create: () => Promise.resolve(),
        clear: () => Promise.resolve(true),
        clearAll: () => Promise.resolve(),
        get: () => Promise.resolve(undefined),
      },
      menus: {
        sync: () => Promise.resolve(),
      },
      permissions: {
        hasGranted: () => Promise.resolve(true),
        requestFromGesture: () => Promise.resolve({ granted: true, pending: false }),
      },
      logError: () => undefined,
    };

    try {
      await pomodoroBackground.onAlarm?.(ctx, 'session-end');
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(lockCalls).toEqual([]);
      const next = store.get('state') as PomodoroState;
      expect(next.status).toBe('done');
    } finally {
      playSpy.mockRestore();
    }
  });
});
