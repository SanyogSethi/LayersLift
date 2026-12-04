import { setRunningActionBadge, showModuleNotification } from '../../core/notifications';
import { offscreenAudio } from '../../core/offscreen';
import type { ModuleBackgroundHandlers, ModuleContext } from '../../core/types';
import {
  completeOrSkipPomodoro,
  createInitialPomodoroState,
  formatBadgeMinutes,
  pausePomodoro,
  reconcilePomodoroState,
  resetPomodoro,
  sanitizePomodoroSettings,
  snoozePomodoro,
  startOrResumePomodoro,
  switchPomodoroMode,
  type PomodoroMode,
  type PomodoroSettings,
  type PomodoroState,
} from './model';

const ALARM_SESSION_END = 'session-end';
const ALARM_BADGE_TICK = 'badge-tick';

export async function syncPomodoroSideEffects(
  ctx: ModuleContext,
  state: PomodoroState,
): Promise<void> {
  if (
    state.status === 'running' &&
    state.endTimestamp !== null &&
    state.endTimestamp > Date.now()
  ) {
    const existingEnd = await ctx.alarms.get(ALARM_SESSION_END);
    if (!existingEnd || Math.abs(existingEnd.scheduledTime - state.endTimestamp) > 1_000) {
      await ctx.alarms.create(ALARM_SESSION_END, { when: state.endTimestamp });
    }
    const existingTick = await ctx.alarms.get(ALARM_BADGE_TICK);
    if (!existingTick) {
      await ctx.alarms.create(ALARM_BADGE_TICK, { periodInMinutes: 1 });
    }
    await setRunningActionBadge(formatBadgeMinutes(state.endTimestamp - Date.now()));
  } else {
    await ctx.alarms.clear(ALARM_SESSION_END);
    await ctx.alarms.clear(ALARM_BADGE_TICK);
    await ctx.menus.sync();
  }
}

export async function notifyAndChimePomodoroEnd(
  endedMode: PomodoroMode,
  nextState: PomodoroState,
  missedWhileClosed: boolean = false,
): Promise<void> {
  if (nextState.settings.playSound && !missedWhileClosed) {
    await offscreenAudio.playChime();
  }
  if (nextState.settings.notifyOnEnd) {
    const breakMins =
      nextState.mode === 'long_break'
        ? nextState.settings.longBreakMin
        : nextState.settings.shortBreakMin;
    const message = missedWhileClosed
      ? 'Your session ended while Chrome was closed. Start the next session when ready.'
      : endedMode === 'focus'
        ? `Time for a ${String(breakMins)} minute break.`
        : 'Break finished. Ready to focus.';
    await showModuleNotification({
      moduleId: 'pomodoro',
      tag: 'session-end',
      title: endedMode === 'focus' ? 'Focus session done' : 'Break done',
      message,
      buttons: ['Start next', 'Snooze 5 min'],
    });
  }
}

export const pomodoroBackground: ModuleBackgroundHandlers = {
  async onAlarm(ctx, alarmName) {
    const saved = await ctx.storage.get<PomodoroState>('state', createInitialPomodoroState());
    if (alarmName === ALARM_BADGE_TICK) {
      if (saved.status === 'running' && saved.endTimestamp !== null) {
        const remaining = saved.endTimestamp - Date.now();
        if (remaining > 0) {
          await setRunningActionBadge(formatBadgeMinutes(remaining));
          return;
        }
      }
      await ctx.alarms.clear(ALARM_BADGE_TICK);
      return;
    }

    if (alarmName === ALARM_SESSION_END && saved.status === 'running') {
      const endedMode = saved.mode;
      const completed = completeOrSkipPomodoro(saved, Date.now(), { fromAlarm: true });
      await ctx.storage.set('state', completed);
      await syncPomodoroSideEffects(ctx, completed);
      await notifyAndChimePomodoroEnd(endedMode, completed, false);
    }
  },

  async onMessage(ctx, type, payload) {
    const current = await ctx.storage.get<PomodoroState>('state', createInitialPomodoroState());
    const { state: reconciled, changed } = reconcilePomodoroState(current, Date.now());
    if (changed && current.status === 'running') {
      await ctx.storage.set('state', reconciled);
      await syncPomodoroSideEffects(ctx, reconciled);
      await notifyAndChimePomodoroEnd(current.mode, reconciled, reconciled.status === 'missed_end');
    }

    let next = reconciled;

    switch (type) {
      case 'getState': {
        return { ok: true, state: reconciled };
      }
      case 'start': {
        next = startOrResumePomodoro(reconciled, Date.now());
        break;
      }
      case 'pause': {
        next = pausePomodoro(reconciled, Date.now());
        break;
      }
      case 'reset': {
        next = resetPomodoro(reconciled);
        break;
      }
      case 'skip': {
        next = completeOrSkipPomodoro(reconciled, Date.now(), { autoStart: false });
        break;
      }
      case 'snooze': {
        next = snoozePomodoro(reconciled, 5, Date.now());
        break;
      }
      case 'switchMode': {
        if (payload === 'focus' || payload === 'short_break' || payload === 'long_break') {
          next = switchPomodoroMode(reconciled, payload);
        }
        break;
      }
      case 'saveSettings': {
        const settings = sanitizePomodoroSettings(payload as Partial<PomodoroSettings>);
        next = {
          ...reconciled,
          settings,
          ...(reconciled.status === 'idle'
            ? {
                remainingMsWhenPaused:
                  reconciled.mode === 'focus'
                    ? settings.focusMin * 60_000
                    : reconciled.mode === 'short_break'
                      ? settings.shortBreakMin * 60_000
                      : settings.longBreakMin * 60_000,
              }
            : {}),
        };
        break;
      }
      default:
        return { ok: false, error: `Unknown pomodoro message: ${type}` };
    }

    await ctx.storage.set('state', next);
    await syncPomodoroSideEffects(ctx, next);
    return { ok: true, state: next };
  },
};
