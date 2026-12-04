import type { ModuleContext, ModuleDef } from '../../core/types';
import {
  createInitialPomodoroState,
  reconcilePomodoroState,
  snoozePomodoro,
  startOrResumePomodoro,
  type PomodoroState,
} from './model';
import { notifyAndChimePomodoroEnd, syncPomodoroSideEffects } from './background';

let unsubscribeNotifClick: (() => void) | null = null;

export const pomodoroModuleDef: ModuleDef = {
  id: 'pomodoro',
  name: 'Pomodoro Timer',
  mark: 'PT',
  description:
    'Focus, short break, and long break timer anchored by timestamps so every tab stays in sync.',
  category: 'Productivity',
  level: 0,
  permissions: [],
  surfaces: ['popup'],
  profiles: ['all'],
  privacy: {
    reads: 'Nothing on pages',
    stores: 'Timer state and durations under mod:pomodoro:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: false,
      contextMenu: false,
      badge: true,
    },
  },
  async enable(ctx: ModuleContext): Promise<void> {
    const saved = await ctx.storage.get<PomodoroState>('state', createInitialPomodoroState());
    const { state, changed } = reconcilePomodoroState(saved, Date.now());
    if (changed) {
      await ctx.storage.set('state', state);
      await notifyAndChimePomodoroEnd(saved.mode, state, state.status === 'missed_end');
    }
    await syncPomodoroSideEffects(ctx, state);

    unsubscribeNotifClick?.();
    unsubscribeNotifClick = ctx.events.on('notification:pomodoro:button', async (payload) => {
      if (typeof payload !== 'object' || payload === null) {
        return;
      }
      const { buttonIndex } = payload as { buttonIndex?: number };
      const cur = await ctx.storage.get<PomodoroState>('state', createInitialPomodoroState());
      const updated =
        buttonIndex === 1
          ? snoozePomodoro(cur, 5, Date.now())
          : startOrResumePomodoro(cur, Date.now());
      await ctx.storage.set('state', updated);
      await syncPomodoroSideEffects(ctx, updated);
    });
  },
  async disable(ctx: ModuleContext): Promise<void> {
    unsubscribeNotifClick?.();
    unsubscribeNotifClick = null;
    await ctx.alarms.clearAll();
    await ctx.menus.sync();
  },
  async remove(ctx: ModuleContext): Promise<void> {
    unsubscribeNotifClick?.();
    unsubscribeNotifClick = null;
    await ctx.alarms.clearAll();
    await ctx.menus.sync();
    await ctx.storage.clearAll();
  },
};
