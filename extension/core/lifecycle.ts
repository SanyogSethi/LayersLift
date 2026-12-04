import { DEFAULT_AI_SERVER_URL } from './aiClient';
import { clearAllModuleAlarms } from './alarms';
import { createModuleContext } from './context';
import { runModuleIsolated } from './errors';
import { clearAllIdbBlobs, deleteModuleIdbNamespace } from './idb';
import { sharedLocks, type ServiceWorkerLockCoordinator } from './locks';
import { syncContextMenus, type MenuSyncEntry } from './menus';
import {
  completePendingPermissionGrants,
  createChromePermissionsAdapter,
  createChromeStorageAdapter,
  pendingKeyForModule,
  reconcileModulePermissionState,
  revokeUnusedPermissionsAndOrigins,
  type ChromePermissionsAdapter,
  type PendingPermissionAction,
  type PermissionStorageAdapter,
} from './permissions';
import { getRequiredPermissionsForProfile, type BuildProfile } from './profiles';
import { createChromeStorageBackend, deleteModuleStorage, type StorageBackend } from './storage';
import type {
  ModuleContext,
  ModulePersistedState,
  RegisteredModule,
  ShellPersistedState,
} from './types';

export const SHELL_STATE_KEY = 'shell:state';

export function createDefaultShellState(): ShellPersistedState {
  return {
    onboardingCompleted: false,
    showBadge: true,
    disabledMenuItems: [],
    aiServerUrl: DEFAULT_AI_SERVER_URL,
    previewBeforeSend: true,
    pausedSnapshot: null,
    modules: {},
  };
}

export function defaultModuleState(): ModulePersistedState {
  return {
    added: false,
    enabled: false,
    status: 'off',
    grantedOrigins: [],
  };
}

export interface LifecycleDeps {
  modules: readonly RegisteredModule[];
  profile: BuildProfile;
  storageBackend?: StorageBackend;
  permStorage?: PermissionStorageAdapter;
  chromePermissions?: ChromePermissionsAdapter;
  lockCoordinator?: ServiceWorkerLockCoordinator;
  syncMenus?: (entries: MenuSyncEntry[]) => Promise<void>;
  cleanupOpenTabs?: (moduleId: string) => Promise<{ needsReload: boolean }>;
  deleteIdb?: (moduleId: string) => Promise<void>;
  clearAllIdb?: () => Promise<void>;
  updateBadge?: (onCount: number, showBadge: boolean) => Promise<void>;
}

export class ShellLifecycleController {
  private readonly moduleMap = new Map<string, RegisteredModule>();
  private readonly profile: BuildProfile;
  private readonly storage: StorageBackend;
  private readonly permStorage: PermissionStorageAdapter;
  private readonly chromePerms: ChromePermissionsAdapter;
  private readonly lockCoordinator: ServiceWorkerLockCoordinator | undefined;
  private readonly syncMenusFn: (entries: MenuSyncEntry[]) => Promise<void>;
  private readonly cleanupOpenTabsFn: (moduleId: string) => Promise<{ needsReload: boolean }>;
  private readonly deleteIdbFn: (moduleId: string) => Promise<void>;
  private readonly clearAllIdbFn: () => Promise<void>;
  private readonly updateBadgeFn: (onCount: number, showBadge: boolean) => Promise<void>;

  constructor(deps: LifecycleDeps) {
    for (const entry of deps.modules) {
      this.moduleMap.set(entry.def.id, entry);
    }
    this.profile = deps.profile;
    this.storage = deps.storageBackend ?? createChromeStorageBackend();
    this.permStorage = deps.permStorage ?? createChromeStorageAdapter();
    this.chromePerms = deps.chromePermissions ?? createChromePermissionsAdapter();
    this.lockCoordinator = deps.lockCoordinator;
    this.syncMenusFn = deps.syncMenus ?? syncContextMenus;
    this.cleanupOpenTabsFn =
      deps.cleanupOpenTabs ?? (() => Promise.resolve({ needsReload: false }));
    this.deleteIdbFn = deps.deleteIdb ?? deleteModuleIdbNamespace;
    this.clearAllIdbFn = deps.clearAllIdb ?? clearAllIdbBlobs;
    this.updateBadgeFn =
      deps.updateBadge ??
      (async (onCount, showBadge) => {
        const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
        if (!chromeGlobal?.action) {
          return;
        }
        await chromeGlobal.action.setBadgeText({
          text: showBadge && onCount > 0 ? String(onCount) : '',
        });
        if (showBadge && onCount > 0) {
          await chromeGlobal.action.setBadgeBackgroundColor({ color: '#5D866C' });
        }
      });
  }

  getModuleEntry(moduleId: string): RegisteredModule | undefined {
    return this.moduleMap.get(moduleId);
  }

  getContext(moduleId: string, ownerTabId?: number): ModuleContext {
    const entry = this.moduleMap.get(moduleId);
    if (!entry) {
      throw new Error(`Unknown module "${moduleId}".`);
    }
    return createModuleContext(entry.def, {
      storageBackend: this.storage,
      ...(this.lockCoordinator ? { lockCoordinator: this.lockCoordinator } : {}),
      ...(ownerTabId !== undefined ? { ownerTabId } : {}),
      onSyncMenus: () => this.syncSideEffects(),
    });
  }

  async getState(): Promise<ShellPersistedState> {
    const raw = await this.storage.get(SHELL_STATE_KEY);
    const saved = raw[SHELL_STATE_KEY];
    const defaults = createDefaultShellState();
    const obj =
      typeof saved === 'object' && saved !== null ? (saved as Partial<ShellPersistedState>) : {};
    const normalizedModules: Record<string, ModulePersistedState> = {};
    for (const [id] of this.moduleMap) {
      const existing = obj.modules?.[id];
      normalizedModules[id] = existing ? { ...existing } : defaultModuleState();
    }
    return {
      onboardingCompleted: obj.onboardingCompleted ?? defaults.onboardingCompleted,
      showBadge: obj.showBadge ?? defaults.showBadge,
      disabledMenuItems: Array.isArray(obj.disabledMenuItems)
        ? obj.disabledMenuItems.filter((item): item is string => typeof item === 'string')
        : defaults.disabledMenuItems,
      aiServerUrl: obj.aiServerUrl ?? defaults.aiServerUrl,
      previewBeforeSend: obj.previewBeforeSend ?? defaults.previewBeforeSend,
      pausedSnapshot: obj.pausedSnapshot ?? null,
      modules: normalizedModules,
    };
  }

  private async saveState(state: ShellPersistedState): Promise<void> {
    await this.storage.set({ [SHELL_STATE_KEY]: state });
  }

  private getOptionalPermissionsForModule(entry: RegisteredModule): string[] {
    const required = new Set<string>(getRequiredPermissionsForProfile(this.profile));
    return entry.def.permissions.filter((p) => !required.has(p));
  }

  private async syncSideEffects(state?: ShellPersistedState): Promise<void> {
    const current = state ?? (await this.getState());
    const disabledMenus = new Set(current.disabledMenuItems);
    const menuEntries: MenuSyncEntry[] = [];
    let onCount = 0;

    for (const [id, entry] of this.moduleMap) {
      const modState = current.modules[id];
      if (modState?.added && modState.enabled && modState.status === 'on') {
        onCount += 1;
        if (entry.def.contextMenus && entry.def.contextMenus.length > 0) {
          const activeItems = entry.def.contextMenus.filter(
            (item) => !disabledMenus.has(`${id}:${item.id}`),
          );
          if (activeItems.length > 0) {
            menuEntries.push({
              moduleId: id,
              items: activeItems,
            });
          }
        }
      }
    }

    await Promise.all([
      this.syncMenusFn(menuEntries),
      this.updateBadgeFn(onCount, current.showBadge),
    ]);
  }

  async addModule(moduleId: string, origin?: string): Promise<ShellPersistedState> {
    const entry = this.moduleMap.get(moduleId);
    if (!entry) {
      throw new Error(`Unknown module "${moduleId}".`);
    }

    const state = await this.getState();
    const prev = state.modules[moduleId] ?? defaultModuleState();
    const optionalPerms = this.getOptionalPermissionsForModule(entry);
    const origins = origin ? [origin] : prev.grantedOrigins;

    if (entry.def.requiresSiteAccess && origins.length === 0) {
      // Phase 0 decision: adding an L2 module from the dashboard adds it as off
      // until the user grants a site from the popup while on that site.
      state.modules[moduleId] = {
        added: true,
        enabled: false,
        status: 'off',
        grantedOrigins: [],
      };
      await this.saveState(state);
      await this.syncSideEffects(state);
      return state;
    }

    if (optionalPerms.length > 0 || origins.length > 0) {
      const hasAll = await this.chromePerms.contains({
        ...(optionalPerms.length > 0 ? { permissions: optionalPerms } : {}),
        ...(origins.length > 0 ? { origins } : {}),
      });
      if (!hasAll) {
        state.modules[moduleId] = {
          added: true,
          enabled: false,
          status: 'permission_denied',
          grantedOrigins: prev.grantedOrigins,
        };
        await this.saveState(state);
        await this.syncSideEffects(state);
        return state;
      }
    }

    state.modules[moduleId] = {
      added: true,
      enabled: false,
      status: 'off',
      grantedOrigins: origins,
    };
    await this.saveState(state);
    return this.enableModule(moduleId);
  }

  async markPermissionDenied(moduleId: string): Promise<ShellPersistedState> {
    const state = await this.getState();
    const prev = state.modules[moduleId] ?? defaultModuleState();
    state.modules[moduleId] = {
      ...prev,
      added: true,
      enabled: false,
      status: 'permission_denied',
    };
    await this.saveState(state);
    await this.syncSideEffects(state);
    return state;
  }

  async enableModule(moduleId: string, grantedOrigin?: string): Promise<ShellPersistedState> {
    const entry = this.moduleMap.get(moduleId);
    if (!entry) {
      throw new Error(`Unknown module "${moduleId}".`);
    }
    const state = await this.getState();
    const prev = state.modules[moduleId] ?? defaultModuleState();
    const origins =
      grantedOrigin && !prev.grantedOrigins.includes(grantedOrigin)
        ? [...prev.grantedOrigins, grantedOrigin]
        : prev.grantedOrigins;
    const optionalPerms = this.getOptionalPermissionsForModule(entry);

    if (entry.def.requiresSiteAccess && origins.length === 0) {
      state.modules[moduleId] = {
        added: true,
        enabled: false,
        status: 'permission_denied',
        grantedOrigins: [],
      };
      await this.saveState(state);
      await this.syncSideEffects(state);
      return state;
    }

    if (optionalPerms.length > 0 || origins.length > 0) {
      const hasAll = await this.chromePerms.contains({
        ...(optionalPerms.length > 0 ? { permissions: optionalPerms } : {}),
        ...(origins.length > 0 ? { origins } : {}),
      });
      if (!hasAll) {
        state.modules[moduleId] = {
          added: true,
          enabled: false,
          status: 'permission_denied',
          grantedOrigins: origins,
        };
        await this.saveState(state);
        await this.syncSideEffects(state);
        return state;
      }
    }

    const ctx = this.getContext(moduleId);
    const res = await runModuleIsolated(moduleId, 'enable', () => entry.def.enable(ctx));
    if (res.ok) {
      state.modules[moduleId] = {
        added: true,
        enabled: true,
        status: 'on',
        grantedOrigins: origins,
      };
    } else {
      state.modules[moduleId] = {
        added: true,
        enabled: false,
        status: 'error',
        grantedOrigins: origins,
        errorMessage: res.error,
      };
    }

    await this.saveState(state);
    await this.syncSideEffects(state);
    return state;
  }

  async disableModule(
    moduleId: string,
    options?: { markPaused?: boolean },
  ): Promise<ShellPersistedState> {
    const entry = this.moduleMap.get(moduleId);
    if (!entry) {
      throw new Error(`Unknown module "${moduleId}".`);
    }
    const state = await this.getState();
    const prev = state.modules[moduleId] ?? defaultModuleState();

    const ctx = this.getContext(moduleId);
    await runModuleIsolated(moduleId, 'disable', () => entry.def.disable(ctx));
    await clearAllModuleAlarms(moduleId);
    sharedLocks.releaseAllForModule(moduleId);
    await this.lockCoordinator?.releaseAllForModule(moduleId);
    const tabResult = await this.cleanupOpenTabsFn(moduleId);

    const nextStatus = tabResult.needsReload
      ? 'reload_required'
      : options?.markPaused
        ? 'paused'
        : 'off';

    state.modules[moduleId] = {
      added: prev.added,
      enabled: false,
      status: nextStatus,
      grantedOrigins: prev.grantedOrigins,
    };

    await this.saveState(state);
    await this.syncSideEffects(state);
    return state;
  }

  async pauseAll(): Promise<ShellPersistedState> {
    const state = await this.getState();
    const activeIds = Object.entries(state.modules)
      .filter(([, m]) => m.added && m.enabled && m.status === 'on')
      .map(([id]) => id);

    for (const id of activeIds) {
      await this.disableModule(id, { markPaused: true });
    }
    const updated = await this.getState();
    updated.pausedSnapshot = activeIds;
    await this.saveState(updated);
    await this.syncSideEffects(updated);
    return updated;
  }

  async resumeAll(): Promise<ShellPersistedState> {
    const state = await this.getState();
    const toResume = state.pausedSnapshot ?? [];
    state.pausedSnapshot = null;
    await this.saveState(state);

    for (const id of toResume) {
      if (this.moduleMap.has(id)) {
        await this.enableModule(id);
      }
    }
    return this.getState();
  }

  async removeModule(moduleId: string): Promise<ShellPersistedState> {
    const entry = this.moduleMap.get(moduleId);
    if (!entry) {
      throw new Error(`Unknown module "${moduleId}".`);
    }
    const before = await this.getState();
    const prev = before.modules[moduleId] ?? defaultModuleState();

    await this.disableModule(moduleId);

    const ctx = this.getContext(moduleId);
    await runModuleIsolated(moduleId, 'remove', () => entry.def.remove(ctx));
    await deleteModuleStorage(moduleId, this.storage);
    await this.deleteIdbFn(moduleId);
    await this.permStorage.remove([pendingKeyForModule(moduleId)]);

    const afterDisable = await this.getState();
    const remaining = Object.entries(afterDisable.modules)
      .filter(([id, m]) => id !== moduleId && m.added)
      .map(([id, m]) => {
        const modEntry = this.moduleMap.get(id);
        return {
          id,
          permissions: modEntry ? this.getOptionalPermissionsForModule(modEntry) : [],
          origins: m.grantedOrigins,
        };
      });

    await revokeUnusedPermissionsAndOrigins({
      removedModuleId: moduleId,
      removedPermissions: this.getOptionalPermissionsForModule(entry),
      removedOrigins: prev.grantedOrigins,
      remainingModules: remaining,
      requiredPermissions: getRequiredPermissionsForProfile(this.profile),
      chromePermissions: this.chromePerms,
    });

    afterDisable.modules[moduleId] = defaultModuleState();
    if (afterDisable.pausedSnapshot) {
      afterDisable.pausedSnapshot = afterDisable.pausedSnapshot.filter((id) => id !== moduleId);
    }
    await this.saveState(afterDisable);
    await this.syncSideEffects(afterDisable);
    return afterDisable;
  }

  async restartModule(moduleId: string): Promise<ShellPersistedState> {
    return this.enableModule(moduleId);
  }

  async handlePermissionsAdded(): Promise<void> {
    await completePendingPermissionGrants({
      storage: this.permStorage,
      chromePermissions: this.chromePerms,
      enableModule: async (action: PendingPermissionAction) => {
        if (!this.moduleMap.has(action.moduleId)) {
          return;
        }
        await this.enableModule(action.moduleId, action.origins[0]);
      },
    });
  }

  async settlePermissionRequest(moduleId: string, granted: boolean): Promise<ShellPersistedState> {
    if (granted) {
      await completePendingPermissionGrants({
        storage: this.permStorage,
        chromePermissions: this.chromePerms,
        targetModuleId: moduleId,
        enableModule: async (action: PendingPermissionAction) => {
          await this.enableModule(action.moduleId, action.origins[0]);
        },
      });
      return this.getState();
    }
    await this.permStorage.remove([pendingKeyForModule(moduleId)]);
    return this.markPermissionDenied(moduleId);
  }

  async reconcilePermissions(): Promise<ShellPersistedState> {
    await this.syncGrantedPermissionsFromChrome();
    const state = await this.getState();
    for (const [id, entry] of this.moduleMap) {
      const modState = state.modules[id];
      const optionalPerms = this.getOptionalPermissionsForModule(entry);
      const origins = modState?.grantedOrigins ?? [];
      await reconcileModulePermissionState({
        moduleId: id,
        permissions: optionalPerms,
        origins,
        storage: this.permStorage,
        chromePermissions: this.chromePerms,
        enableModule: async (action) => {
          await this.enableModule(action.moduleId, action.origins[0]);
        },
      });
    }
    return this.getState();
  }

  /**
   * Called on Chrome startup / extension install/update to re-initialize
   * all already-enabled modules (restoring alarms, listeners, badges, etc.).
   */
  async restoreEnabledModules(): Promise<ShellPersistedState> {
    const state = await this.reconcilePermissions();
    await this.syncSideEffects(state);
    for (const [id, entry] of this.moduleMap) {
      const modState = state.modules[id];
      if (!modState?.added || !modState.enabled || modState.status !== 'on') {
        continue;
      }
      const res = await runModuleIsolated(id, 'enable', () =>
        entry.def.enable(this.getContext(id)),
      );
      if (!res.ok) {
        state.modules[id] = {
          ...modState,
          enabled: false,
          status: 'error',
          errorMessage: res.error,
        };
        await this.saveState(state);
        await this.syncSideEffects(state);
      }
    }
    return this.getState();
  }

  private isL2Module(entry: RegisteredModule): boolean {
    return entry.def.requiresSiteAccess === true || entry.def.level === 2;
  }

  private async syncGrantedPermissionsFromChrome(removed?: {
    permissions?: string[];
    origins?: string[];
  }): Promise<ShellPersistedState> {
    const removedOrigins = new Set(removed?.origins ?? []);
    const state = await this.getState();
    const toDisableForSiteLoss: string[] = [];
    const toMarkPermDenied: string[] = [];

    for (const [id, entry] of this.moduleMap) {
      const modState = state.modules[id];
      if (!modState?.added) {
        continue;
      }

      if (modState.grantedOrigins.length > 0) {
        const survivingOrigins: string[] = [];
        for (const origin of modState.grantedOrigins) {
          if (removedOrigins.has(origin)) {
            continue;
          }
          const stillGranted = await this.chromePerms.contains({ origins: [origin] });
          if (stillGranted) {
            survivingOrigins.push(origin);
          }
        }
        modState.grantedOrigins = survivingOrigins;
      }

      if (this.isL2Module(entry) && modState.grantedOrigins.length === 0) {
        if (modState.enabled || modState.status === 'on' || modState.status === 'paused') {
          toDisableForSiteLoss.push(id);
        }
        continue;
      }

      const optionalPerms = this.getOptionalPermissionsForModule(entry);
      if (optionalPerms.length > 0) {
        const hasOptional = await this.chromePerms.contains({ permissions: optionalPerms });
        if (!hasOptional && (modState.enabled || modState.status === 'on')) {
          toMarkPermDenied.push(id);
        }
      }
    }

    await this.saveState(state);

    for (const id of toDisableForSiteLoss) {
      await this.disableModule(id);
    }
    for (const id of toMarkPermDenied) {
      await this.disableModule(id);
      await this.markPermissionDenied(id);
    }

    return this.getState();
  }

  async handlePermissionsRemoved(removed?: {
    permissions?: string[];
    origins?: string[];
  }): Promise<ShellPersistedState> {
    return this.syncGrantedPermissionsFromChrome(removed);
  }

  async revokeSiteForModule(moduleId: string, origin: string): Promise<ShellPersistedState> {
    const state = await this.getState();
    const modState = state.modules[moduleId];
    if (!modState) {
      return state;
    }
    modState.grantedOrigins = modState.grantedOrigins.filter((o) => o !== origin);
    await this.saveState(state);

    const usedElsewhere = Object.entries(state.modules).some(
      ([id, m]) => id !== moduleId && m.added && m.grantedOrigins.includes(origin),
    );
    if (!usedElsewhere) {
      await this.chromePerms.remove({ origins: [origin] });
    }

    const entry = this.moduleMap.get(moduleId);
    if (modState.grantedOrigins.length === 0 && entry && this.isL2Module(entry)) {
      await this.disableModule(moduleId);
    }
    return this.getState();
  }

  async revokeExtraPermission(permission: string): Promise<ShellPersistedState> {
    const required = new Set<string>(getRequiredPermissionsForProfile(this.profile));
    if (required.has(permission)) {
      return this.getState();
    }
    const state = await this.getState();
    for (const [id, entry] of this.moduleMap) {
      if (entry.def.permissions.some((p) => p === permission)) {
        const modState = state.modules[id];
        if (modState?.enabled) {
          await this.disableModule(id);
        }
      }
    }
    await this.chromePerms.remove({ permissions: [permission] });
    return this.getState();
  }

  async updateSettings(patch: {
    showBadge?: boolean;
    disabledMenuItems?: string[];
    aiServerUrl?: string;
    previewBeforeSend?: boolean;
  }): Promise<ShellPersistedState> {
    const state = await this.getState();
    if (patch.showBadge !== undefined) {
      state.showBadge = patch.showBadge;
    }
    if (patch.disabledMenuItems !== undefined) {
      state.disabledMenuItems = [...patch.disabledMenuItems];
    }
    if (patch.aiServerUrl !== undefined) {
      state.aiServerUrl = patch.aiServerUrl;
    }
    if (patch.previewBeforeSend !== undefined) {
      state.previewBeforeSend = patch.previewBeforeSend;
    }
    await this.saveState(state);
    await this.syncSideEffects(state);
    return state;
  }

  async completeOnboarding(): Promise<ShellPersistedState> {
    const state = await this.getState();
    state.onboardingCompleted = true;
    await this.saveState(state);
    return state;
  }

  async applyStarterPack(moduleIds: string[]): Promise<ShellPersistedState> {
    for (const id of moduleIds) {
      if (this.moduleMap.has(id)) {
        await this.addModule(id);
      }
    }
    return this.completeOnboarding();
  }

  async deleteAllData(): Promise<ShellPersistedState> {
    const state = await this.getState();
    for (const [id, modState] of Object.entries(state.modules)) {
      if (modState.added) {
        await this.removeModule(id);
      }
    }
    if (this.storage.clear) {
      await this.storage.clear();
    }
    await this.clearAllIdbFn();
    const fresh = createDefaultShellState();
    await this.saveState(fresh);
    await this.syncSideEffects(fresh);
    return fresh;
  }
}
