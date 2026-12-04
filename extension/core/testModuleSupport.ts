import {
  getActiveSwLockCoordinator,
  isLockResource,
  sharedLocks,
  type LockResource,
} from './locks';
import type { ModuleBackgroundHandlers, ModuleContext, ModuleDef } from './types';

/**
 * Parameterized lifecycle + background handler factory for development-only
 * verification modules (`_dummy` and `_dummy-two`), keeping them side-effect-free
 * at import time and strictly isolated per ModuleContext.
 */
export function createVerificationLifecycleHandlers(
  moduleLabel: string,
): Pick<ModuleDef, 'enable' | 'disable' | 'remove'> {
  return {
    async enable(ctx: ModuleContext): Promise<void> {
      const shouldFail = await ctx.storage.get<boolean>('simulateError', false);
      if (shouldFail) {
        await ctx.storage.set('simulateError', false);
        throw new Error(`Simulated startup failure from ${moduleLabel}.`);
      }
      const runs = await ctx.storage.get<number>('enableCount', 0);
      await ctx.storage.set('enableCount', runs + 1);
    },
    async disable(ctx: ModuleContext): Promise<void> {
      await ctx.alarms.clearAll();
      ctx.locks.release('pick-mode');
      ctx.locks.release('keyboard-focus');
      ctx.locks.release('speech');
      ctx.locks.release('capture');
    },
    async remove(ctx: ModuleContext): Promise<void> {
      await ctx.storage.clearAll();
    },
  };
}

export function createVerificationBackgroundHandlers(
  moduleLabel: string,
): ModuleBackgroundHandlers {
  const revokedCounts: Record<LockResource, number> = {
    'pick-mode': 0,
    'keyboard-focus': 0,
    speech: 0,
    capture: 0,
  };
  const captureOrder: string[] = [];

  return {
    async onContextMenuClick(ctx, info) {
      await ctx.storage.set('lastSelection', info.selectionText ?? '');
      await ctx.storage.set('lastMenuItemId', info.menuItemId);
    },
    async onAlarm(ctx, alarmName) {
      if (alarmName === 'heartbeat' || alarmName === 'chime') {
        const ticks = await ctx.storage.get<number>('alarmTicks', 0);
        await ctx.storage.set('alarmTicks', ticks + 1);
        await ctx.storage.set('lastAlarmName', alarmName);
      }
    },
    async onMessage(ctx, type, payload, sender) {
      const swCoord = getActiveSwLockCoordinator();
      if (type === 'increment') {
        const current = await ctx.storage.get<number>('counter', 0);
        const next = current + 1;
        await ctx.storage.set('counter', next);
        return { ok: true, counter: next };
      }
      if (type === 'setNote' && typeof payload === 'string') {
        await ctx.storage.set('note', payload);
        return { ok: true, note: payload };
      }
      if (type === 'getStats') {
        const [
          counter,
          enableCount,
          lastSelection,
          lastMenuItemId,
          note,
          alarmTicks,
          lastAlarmName,
        ] = await Promise.all([
          ctx.storage.get<number>('counter', 0),
          ctx.storage.get<number>('enableCount', 0),
          ctx.storage.get<string>('lastSelection', ''),
          ctx.storage.get<string>('lastMenuItemId', ''),
          ctx.storage.get<string>('note', ''),
          ctx.storage.get<number>('alarmTicks', 0),
          ctx.storage.get<string>('lastAlarmName', ''),
        ]);
        return {
          ok: true,
          counter,
          enableCount,
          lastSelection,
          lastMenuItemId,
          note,
          alarmTicks,
          lastAlarmName,
          revokedCounts: { ...revokedCounts },
        };
      }
      if (type === 'setSimulateError' && typeof payload === 'boolean') {
        await ctx.storage.set('simulateError', payload);
        return { ok: true };
      }
      if (type === 'scheduleAlarm') {
        const opts =
          typeof payload === 'object' && payload !== null
            ? (payload as { name?: string; delayMs?: number })
            : {};
        const name = opts.name === 'chime' ? 'chime' : 'heartbeat';
        const delayMs = typeof opts.delayMs === 'number' ? opts.delayMs : 50;
        await ctx.alarms.create(name, { when: Date.now() + delayMs });
        return { ok: true, name };
      }
      if (type === 'hasAlarm') {
        const name = typeof payload === 'string' && payload.length > 0 ? payload : 'heartbeat';
        const alarm = await ctx.alarms.get(name);
        return { ok: true, exists: Boolean(alarm) };
      }
      if (type === 'lockAcquire' && typeof payload === 'object' && payload !== null) {
        const { resource } = payload as { resource?: unknown };
        if (!isLockResource(resource)) {
          return { ok: false, error: 'Invalid lock resource' };
        }
        const acquired = await ctx.locks.acquire(resource, () => {
          revokedCounts[resource] += 1;
        });
        const state = swCoord ? await swCoord.getState() : null;
        return {
          ok: true,
          acquired,
          holder: state
            ? (state.holders[resource]?.holderModuleId ?? null)
            : sharedLocks.getHolder(resource),
          heldByOther: ctx.locks.isHeldByOther(resource),
          revokedCount: revokedCounts[resource],
        };
      }
      if (type === 'lockRelease' && typeof payload === 'object' && payload !== null) {
        const { resource } = payload as { resource?: unknown };
        if (!isLockResource(resource)) {
          return { ok: false, error: 'Invalid lock resource' };
        }
        if (swCoord) {
          await swCoord.release(resource, {
            holderModuleId: ctx.moduleId,
            ...(sender.tabId !== undefined ? { ownerTabId: sender.tabId } : {}),
          });
          const state = await swCoord.getState();
          return { ok: true, holder: state.holders[resource]?.holderModuleId ?? null };
        }
        ctx.locks.release(resource);
        return { ok: true, holder: sharedLocks.getHolder(resource) };
      }
      if (type === 'lockStatus' && typeof payload === 'object' && payload !== null) {
        const { resource } = payload as { resource?: unknown };
        if (!isLockResource(resource)) {
          return { ok: false, error: 'Invalid lock resource' };
        }
        const state = swCoord ? await swCoord.getState() : null;
        return {
          ok: true,
          holder: state
            ? (state.holders[resource]?.holderModuleId ?? null)
            : sharedLocks.getHolder(resource),
          heldByOther: ctx.locks.isHeldByOther(resource),
          revokedCount: revokedCounts[resource],
          typingTestRunning: state
            ? state.typingTestOwners.length > 0
            : sharedLocks.isTypingTestActive(),
        };
      }
      if (type === 'setTypingTestActive' && typeof payload === 'boolean') {
        if (swCoord) {
          const state = await swCoord.setTypingTestRunning({
            moduleId: ctx.moduleId,
            ...(sender.tabId !== undefined ? { tabId: sender.tabId } : {}),
            running: payload,
          });
          return { ok: true, active: state.typingTestOwners.length > 0 };
        }
        sharedLocks.setTypingTestActive(payload);
        return { ok: true, active: sharedLocks.isTypingTestActive() };
      }
      if (type === 'runCapture') {
        const opts =
          typeof payload === 'object' && payload !== null
            ? (payload as { tag?: string; delayMs?: number; confirmProceed?: boolean })
            : {};
        const tag = opts.tag ?? ctx.moduleId;
        const delayMs = typeof opts.delayMs === 'number' ? opts.delayMs : 20;
        const hiddenStates: boolean[] = [];

        if (swCoord) {
          const acq = await swCoord.waitAndAcquireCapture(
            {
              holderModuleId: ctx.moduleId,
              ...(sender.tabId !== undefined ? { ownerTabId: sender.tabId } : {}),
            },
            { allowDuringTypingTest: opts.confirmProceed === true },
          );
          if (!acq.acquired) {
            return {
              ok: false,
              error: acq.typingTestRunning
                ? 'Capture cancelled because a typing test is running.'
                : 'Capture lock busy.',
            };
          }
          hiddenStates.push(true);
          try {
            await new Promise((r) => setTimeout(r, delayMs));
            captureOrder.push(tag);
            hiddenStates.push(false);
            return { ok: true, result: tag, hiddenStates, captureOrder: [...captureOrder] };
          } finally {
            await swCoord.release('capture', {
              holderModuleId: ctx.moduleId,
              ...(sender.tabId !== undefined ? { ownerTabId: sender.tabId } : {}),
            });
          }
        }

        try {
          const result = await sharedLocks.runCaptureTask(
            ctx.moduleId,
            async () => {
              await new Promise((r) => setTimeout(r, delayMs));
              captureOrder.push(tag);
              return tag;
            },
            {
              ...(opts.confirmProceed !== undefined
                ? { confirmIfTypingTest: () => Promise.resolve(opts.confirmProceed === true) }
                : {}),
              hideHosts: () => {
                hiddenStates.push(true);
              },
              restoreHosts: () => {
                hiddenStates.push(false);
              },
            },
          );
          return { ok: true, result, hiddenStates, captureOrder: [...captureOrder] };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
      if (type === 'resetCaptureLog') {
        captureOrder.length = 0;
        return { ok: true };
      }
      return { ok: false, error: `Unknown ${moduleLabel} message: ${type}` };
    },
  };
}
