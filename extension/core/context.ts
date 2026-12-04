import { createModuleAlarms } from './alarms';
import { coreEvents } from './events';
import {
  isLockResource,
  sharedLocks,
  type LockResource,
  type ServiceWorkerLockCoordinator,
} from './locks';
import { moduleMessageType } from './messaging';
import {
  createChromePermissionsAdapter,
  createChromeStorageAdapter,
  requestModulePermission,
} from './permissions';
import { createModuleStorage, type StorageBackend } from './storage';
import type { ModuleContext, ModuleDef } from './types';

export interface ContextDeps {
  storageBackend?: StorageBackend;
  lockCoordinator?: ServiceWorkerLockCoordinator;
  ownerTabId?: number;
  onSyncMenus?: () => Promise<void>;
  onError?: (moduleId: string, formatted: string) => void;
}

const REMOTE_REVOKE_LISTENERS_SYM = Symbol.for('layerslift.remoteRevokeListeners');
const REMOTE_LOCK_CACHE_SYM = Symbol.for('layerslift.remoteLockCache');

type RevokeListenerMap = Map<string, () => void>;
type RemoteLockCache = Map<LockResource, string | null>;

function getRevokeListenerMap(): RevokeListenerMap {
  const g = globalThis as unknown as Record<symbol, RevokeListenerMap | undefined>;
  if (!g[REMOTE_REVOKE_LISTENERS_SYM]) {
    g[REMOTE_REVOKE_LISTENERS_SYM] = new Map();
    const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
    if (chromeGlobal?.runtime.onMessage) {
      chromeGlobal.runtime.onMessage.addListener((raw: unknown, sender) => {
        if (sender.id !== chromeGlobal.runtime.id || typeof raw !== 'object' || raw === null) {
          return false;
        }
        const msg = raw as { type?: unknown; moduleId?: unknown; resource?: unknown };
        if (
          msg.type === 'shell:lockRevoked' &&
          typeof msg.moduleId === 'string' &&
          isLockResource(msg.resource)
        ) {
          const key = `${msg.moduleId}:${msg.resource}`;
          const cb = g[REMOTE_REVOKE_LISTENERS_SYM]?.get(key);
          g[REMOTE_REVOKE_LISTENERS_SYM]?.delete(key);
          cb?.();
        }
        return false;
      });
    }
  }
  return g[REMOTE_REVOKE_LISTENERS_SYM];
}

function getRemoteLockCache(): RemoteLockCache {
  const g = globalThis as unknown as Record<symbol, RemoteLockCache | undefined>;
  if (!g[REMOTE_LOCK_CACHE_SYM]) {
    g[REMOTE_LOCK_CACHE_SYM] = new Map();
  }
  return g[REMOTE_LOCK_CACHE_SYM];
}

export function createModuleContext(def: ModuleDef, deps?: ContextDeps): ModuleContext {
  const id = def.id;
  const declaredPerms = new Set<string>(def.permissions);
  const storage = createModuleStorage(id, deps?.storageBackend);
  const alarms = createModuleAlarms(id);

  function assertDeclaredSpec(spec: { permissions?: string[]; origins?: string[] }): void {
    for (const p of spec.permissions ?? []) {
      if (!declaredPerms.has(p)) {
        throw new Error(`Module "${id}" attempted to request undeclared permission "${p}".`);
      }
    }
    if ((spec.origins?.length ?? 0) > 0 && !def.requiresSiteAccess) {
      throw new Error(`Module "${id}" is not declared as requiring per-site L2 access.`);
    }
  }

  return {
    moduleId: id,
    storage,
    alarms,
    menus: {
      async sync() {
        await deps?.onSyncMenus?.();
      },
    },
    messaging: {
      async sendToBackground(action: string, payload?: unknown): Promise<unknown> {
        return chrome.runtime.sendMessage<unknown, unknown>({
          type: moduleMessageType(id, action),
          payload,
        });
      },
      async sendToTab(tabId: number, action: string, payload?: unknown): Promise<unknown> {
        return chrome.tabs.sendMessage<unknown, unknown>(tabId, {
          type: moduleMessageType(id, action),
          payload,
        });
      },
    },
    permissions: {
      async hasGranted(spec) {
        assertDeclaredSpec(spec);
        const perms = createChromePermissionsAdapter();
        return perms.contains(spec);
      },
      async requestFromGesture(spec) {
        assertDeclaredSpec(spec);
        const res = await requestModulePermission({
          moduleId: id,
          ...(spec.permissions ? { permissions: spec.permissions } : {}),
          ...(spec.origins ? { origins: spec.origins } : {}),
          storage: createChromeStorageAdapter(),
          chromePermissions: createChromePermissionsAdapter(),
        });
        return { granted: res.granted, pending: !res.granted };
      },
    },
    locks: {
      async acquire(resource, onRevoke) {
        if (deps?.lockCoordinator) {
          const res = await deps.lockCoordinator.acquire(
            resource,
            {
              holderModuleId: id,
              ...(deps.ownerTabId !== undefined ? { ownerTabId: deps.ownerTabId } : {}),
            },
            onRevoke ? { onRevoke } : undefined,
          );
          return res.acquired;
        }
        const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
        if (chromeGlobal?.runtime.sendMessage) {
          const listeners = getRevokeListenerMap();
          const key = `${id}:${resource}`;
          if (onRevoke) {
            listeners.set(key, onRevoke);
          } else {
            listeners.delete(key);
          }
          const res = await chromeGlobal.runtime.sendMessage<
            unknown,
            { acquired?: boolean; holderModuleId?: string | null } | undefined
          >({
            type: 'shell:lockAcquire',
            moduleId: id,
            resource,
          });
          if (res?.holderModuleId !== undefined) {
            getRemoteLockCache().set(resource, res.holderModuleId);
          }
          if (!res?.acquired) {
            listeners.delete(key);
          }
          return Boolean(res?.acquired);
        }
        return sharedLocks.acquire(resource, id, onRevoke);
      },
      release(resource) {
        if (deps?.lockCoordinator) {
          void deps.lockCoordinator.release(resource, {
            holderModuleId: id,
            ...(deps.ownerTabId !== undefined ? { ownerTabId: deps.ownerTabId } : {}),
          });
          return;
        }
        const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
        if (chromeGlobal?.runtime.sendMessage) {
          getRevokeListenerMap().delete(`${id}:${resource}`);
          void chromeGlobal.runtime
            .sendMessage({
              type: 'shell:lockRelease',
              moduleId: id,
              resource,
            })
            .catch(() => undefined);
          return;
        }
        sharedLocks.release(resource, id);
      },
      isHeldByOther(resource) {
        if (deps?.lockCoordinator) {
          return deps.lockCoordinator.isHeldByOtherSync(resource, id, deps.ownerTabId);
        }
        const cached = getRemoteLockCache().get(resource);
        if (cached !== undefined) {
          return cached !== null && cached !== id;
        }
        return sharedLocks.isHeldByOther(resource, id);
      },
    },
    events: {
      async emit(eventName, payload) {
        await coreEvents.emit(eventName, payload);
      },
      on(eventName, handler) {
        return coreEvents.on(eventName, handler);
      },
    },
    logError(err, context) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      console.error(`[LayersLift:${id}]${context ? ` (${context})` : ''}`, msg);
      deps?.onError?.(id, msg);
    },
  };
}
