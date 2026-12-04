export type PomodoroMode = 'focus' | 'short_break' | 'long_break';
export type PomodoroStatus = 'idle' | 'running' | 'paused' | 'done' | 'missed_end';

export interface PomodoroSettings {
  focusMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  sessionsPerCycle: number;
  notifyOnEnd: boolean;
  playSound: boolean;
  autoStartBreaks: boolean;
}

export interface PomodoroState {
  mode: PomodoroMode;
  status: PomodoroStatus;
  endTimestamp: number | null;
  remainingMsWhenPaused: number;
  sessionNumber: number;
  lastEndedMode: PomodoroMode | null;
  settings: PomodoroSettings;
}

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  focusMin: 25,
  shortBreakMin: 5,
  longBreakMin: 15,
  sessionsPerCycle: 4,
  notifyOnEnd: false,
  playSound: false,
  autoStartBreaks: false,
};

export function createInitialPomodoroState(
  settings: PomodoroSettings = DEFAULT_POMODORO_SETTINGS,
): PomodoroState {
  return {
    mode: 'focus',
    status: 'idle',
    endTimestamp: null,
    remainingMsWhenPaused: settings.focusMin * 60_000,
    sessionNumber: 1,
    lastEndedMode: null,
    settings: { ...settings },
  };
}

export function clampPositiveInt(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function sanitizePomodoroSettings(raw: Partial<PomodoroSettings>): PomodoroSettings {
  return {
    focusMin: clampPositiveInt(raw.focusMin ?? 25, 1, 180, 25),
    shortBreakMin: clampPositiveInt(raw.shortBreakMin ?? 5, 1, 60, 5),
    longBreakMin: clampPositiveInt(raw.longBreakMin ?? 15, 1, 90, 15),
    sessionsPerCycle: clampPositiveInt(raw.sessionsPerCycle ?? 4, 1, 12, 4),
    notifyOnEnd: Boolean(raw.notifyOnEnd),
    playSound: Boolean(raw.playSound),
    autoStartBreaks: Boolean(raw.autoStartBreaks),
  };
}

export function durationForModeMs(settings: PomodoroSettings, mode: PomodoroMode): number {
  switch (mode) {
    case 'focus':
      return settings.focusMin * 60_000;
    case 'short_break':
      return settings.shortBreakMin * 60_000;
    case 'long_break':
      return settings.longBreakMin * 60_000;
  }
}

export function computeRemainingMs(state: PomodoroState, now: number = Date.now()): number {
  if (state.status === 'running' && state.endTimestamp !== null) {
    return Math.max(0, state.endTimestamp - now);
  }
  if (state.status === 'paused') {
    return Math.max(0, state.remainingMsWhenPaused);
  }
  if (state.status === 'idle') {
    return durationForModeMs(state.settings, state.mode);
  }
  return 0;
}

export function startOrResumePomodoro(
  state: PomodoroState,
  now: number = Date.now(),
): PomodoroState {
  const remaining =
    state.status === 'paused'
      ? Math.max(1000, state.remainingMsWhenPaused)
      : durationForModeMs(state.settings, state.mode);
  return {
    ...state,
    status: 'running',
    endTimestamp: now + remaining,
    remainingMsWhenPaused: 0,
    lastEndedMode: null,
  };
}

export function pausePomodoro(state: PomodoroState, now: number = Date.now()): PomodoroState {
  if (state.status !== 'running') {
    return state;
  }
  return {
    ...state,
    status: 'paused',
    remainingMsWhenPaused: computeRemainingMs(state, now),
    endTimestamp: null,
  };
}

export function resetPomodoro(state: PomodoroState): PomodoroState {
  return {
    ...state,
    status: 'idle',
    endTimestamp: null,
    remainingMsWhenPaused: durationForModeMs(state.settings, state.mode),
    lastEndedMode: null,
  };
}

export function switchPomodoroMode(state: PomodoroState, mode: PomodoroMode): PomodoroState {
  return {
    ...state,
    mode,
    status: 'idle',
    endTimestamp: null,
    remainingMsWhenPaused: durationForModeMs(state.settings, mode),
    lastEndedMode: null,
  };
}

export function nextModeAfter(
  currentMode: PomodoroMode,
  sessionNumber: number,
  sessionsPerCycle: number,
): { nextMode: PomodoroMode; nextSessionNumber: number } {
  if (currentMode === 'focus') {
    if (sessionNumber >= sessionsPerCycle) {
      return { nextMode: 'long_break', nextSessionNumber: sessionNumber };
    }
    return { nextMode: 'short_break', nextSessionNumber: sessionNumber };
  }
  if (currentMode === 'long_break') {
    return { nextMode: 'focus', nextSessionNumber: 1 };
  }
  return {
    nextMode: 'focus',
    nextSessionNumber: Math.min(sessionsPerCycle, sessionNumber + 1),
  };
}

export function completeOrSkipPomodoro(
  state: PomodoroState,
  now: number = Date.now(),
  options?: { autoStart?: boolean; fromAlarm?: boolean },
): PomodoroState {
  const { nextMode, nextSessionNumber } = nextModeAfter(
    state.mode,
    state.sessionNumber,
    state.settings.sessionsPerCycle,
  );
  const shouldAutoStart = options?.autoStart ?? state.settings.autoStartBreaks;
  const nextDuration = durationForModeMs(state.settings, nextMode);
  if (shouldAutoStart) {
    return {
      ...state,
      mode: nextMode,
      sessionNumber: nextSessionNumber,
      status: 'running',
      endTimestamp: now + nextDuration,
      remainingMsWhenPaused: 0,
      lastEndedMode: state.mode,
    };
  }
  return {
    ...state,
    mode: nextMode,
    sessionNumber: nextSessionNumber,
    status: options?.fromAlarm ? 'done' : 'idle',
    endTimestamp: null,
    remainingMsWhenPaused: nextDuration,
    lastEndedMode: options?.fromAlarm ? state.mode : null,
  };
}

export function snoozePomodoro(
  state: PomodoroState,
  minutes: number = 5,
  now: number = Date.now(),
): PomodoroState {
  return {
    ...state,
    status: 'running',
    endTimestamp: now + minutes * 60_000,
    remainingMsWhenPaused: 0,
    lastEndedMode: null,
  };
}

export function reconcilePomodoroState(
  state: PomodoroState,
  now: number = Date.now(),
): { state: PomodoroState; changed: boolean } {
  if (state.status !== 'running' || state.endTimestamp === null) {
    return { state, changed: false };
  }
  if (now < state.endTimestamp) {
    return { state, changed: false };
  }
  const overdueMs = now - state.endTimestamp;
  const { nextMode, nextSessionNumber } = nextModeAfter(
    state.mode,
    state.sessionNumber,
    state.settings.sessionsPerCycle,
  );
  return {
    changed: true,
    state: {
      ...state,
      mode: nextMode,
      sessionNumber: nextSessionNumber,
      status: overdueMs > 2_000 ? 'missed_end' : 'done',
      endTimestamp: null,
      remainingMsWhenPaused: durationForModeMs(state.settings, nextMode),
      lastEndedMode: state.mode,
    },
  };
}

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins)}:${String(secs).padStart(2, '0')}`;
}

export function formatBadgeMinutes(remainingMs: number): string {
  const mins = Math.max(1, Math.ceil(remainingMs / 60_000));
  return `${String(mins)}m`;
}
