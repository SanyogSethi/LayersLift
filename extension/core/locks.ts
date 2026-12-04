export type LockResource = 'pick-mode' | 'keyboard-focus' | 'speech' | 'capture';

export const LOCKS_SESSION_KEY = 'shell:locks';

export interface PersistedLockOwner {
  holderModuleId: string;
  ownerTabId?: number;
  ownerContext?: string;
  acquiredAt: number;
}

export interface TypingTestOwner {
  moduleId: string;
  tabId?: number;
}

export interface PersistedLocksState {
  holders: Partial<Record<LockResource, PersistedLockOwner>>;
  typingTestOwners: TypingTestOwner[];
}

export interface SessionLockStorageAdapter {
  get(): Promise<PersistedLocksState | null>;
  set(state: PersistedLocksState): Promise<void>;
}

function emptyLocksState(): PersistedLocksState {
  return { holders: {}, typingTestOwners: [] };
}

export function isLockResource(value: unknown): value is LockResource {
  return (
    value === 'pick-mode' || value === 'keyboard-focus' || value === 'speech' || value === 'capture'
  );
}

function isPersistedLockOwner(value: unknown): value is PersistedLockOwner {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj['holderModuleId'] === 'string' &&
    typeof obj['acquiredAt'] === 'number' &&
    (obj['ownerTabId'] === undefined || typeof obj['ownerTabId'] === 'number') &&
    (obj['ownerContext'] === undefined || typeof obj['ownerContext'] === 'string')
  );
}

export function normalizePersistedLocksState(raw: unknown): PersistedLocksState {
  if (typeof raw !== 'object' || raw === null) {
    return emptyLocksState();
  }
  const obj = raw as Record<string, unknown>;
  const rawHolders =
    typeof obj['holders'] === 'object' && obj['holders'] !== null
      ? (obj['holders'] as Record<string, unknown>)
      : {};
  const holders: Partial<Record<LockResource, PersistedLockOwner>> = {};
  for (const res of ['pick-mode', 'keyboard-focus', 'speech', 'capture'] as const) {
    const entry = rawHolders[res];
    if (isPersistedLockOwner(entry)) {
      holders[res] = entry;
    }
  }
  const typingTestOwners: TypingTestOwner[] = Array.isArray(obj['typingTestOwners'])
    ? obj['typingTestOwners'].filter(
        (item): item is TypingTestOwner =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as Record<string, unknown>)['moduleId'] === 'string' &&
          ((item as Record<string, unknown>)['tabId'] === undefined ||
            typeof (item as Record<string, unknown>)['tabId'] === 'number'),
      )
    : [];
  return { holders, typingTestOwners };
}

export function createChromeSessionLockStorage(): SessionLockStorageAdapter {
  const getSessionArea = () => {
    const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
    return (chromeGlobal?.storage as { session?: chrome.storage.StorageArea } | undefined)?.session;
  };
  return {
    async get() {
      const session = getSessionArea();
      if (!session) {
        return null;
      }
      const data = await session.get([LOCKS_SESSION_KEY]);
      const raw = data[LOCKS_SESSION_KEY];
      return raw ? normalizePersistedLocksState(raw) : emptyLocksState();
    },
    async set(state) {
      const session = getSessionArea();
      if (!session) {
        return;
      }
      await session.set({ [LOCKS_SESSION_KEY]: state });
    },
  };
}

export interface LockAcquireResult {
  acquired: boolean;
  holderModuleId: string | null;
  ownerTabId?: number;
  previousOwner?: PersistedLockOwner;
  typingTestRunning?: boolean;
}

/**
 * Service-worker-owned cross-extension lock coordinator (Section 5A).
 * All lock state is serialized and persisted in chrome.storage.session so locks
 * survive service worker restarts and are arbitrated across all tabs, side panel,
 * popup, and dashboard.
 */
export class ServiceWorkerLockCoordinator {
  private readonly storage: SessionLockStorageAdapter;
  private cachedState: PersistedLocksState = emptyLocksState();
  private readonly localRevokeCallbacks = new Map<LockResource, () => void>();
  private readonly captureWaiters: (() => void)[] = [];
  private opQueue: Promise<unknown> = Promise.resolve();
  private readonly onExternalRevoke:
    ((resource: LockResource, previousOwner: PersistedLockOwner) => void) | undefined;

  constructor(options?: {
    storage?: SessionLockStorageAdapter;
    onRevokeOwner?: (resource: LockResource, previousOwner: PersistedLockOwner) => void;
  }) {
    this.storage = options?.storage ?? createChromeSessionLockStorage();
    this.onExternalRevoke = options?.onRevokeOwner;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opQueue.then(fn, fn);
    this.opQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async loadState(): Promise<PersistedLocksState> {
    const persisted = await this.storage.get();
    const state = persisted ?? emptyLocksState();
    this.cachedState = state;
    return state;
  }

  private async saveState(state: PersistedLocksState): Promise<void> {
    this.cachedState = state;
    await this.storage.set(state);
  }

  private notifyCaptureWaiters(): void {
    while (this.captureWaiters.length > 0) {
      const wake = this.captureWaiters.shift();
      wake?.();
    }
  }

  isHeldByOtherSync(resource: LockResource, moduleId: string, tabId?: number): boolean {
    const owner = this.cachedState.holders[resource];
    if (!owner) {
      return false;
    }
    return owner.holderModuleId !== moduleId || owner.ownerTabId !== tabId;
  }

  async getState(): Promise<PersistedLocksState> {
    return this.enqueue(() => this.loadState());
  }

  async flush(): Promise<void> {
    return this.enqueue(() => Promise.resolve());
  }

  async isTypingTestRunning(): Promise<boolean> {
    const state = await this.getState();
    return state.typingTestOwners.length > 0;
  }

  async acquire(
    resource: LockResource,
    owner: { holderModuleId: string; ownerTabId?: number; ownerContext?: string },
    options?: {
      onRevoke?: () => void;
      allowDuringTypingTest?: boolean;
      now?: () => number;
    },
  ): Promise<LockAcquireResult> {
    return this.enqueue(async () => {
      const state = await this.loadState();
      if (
        resource === 'capture' &&
        state.typingTestOwners.length > 0 &&
        !options?.allowDuringTypingTest
      ) {
        const existingCapture = state.holders.capture;
        return {
          acquired: false,
          holderModuleId: existingCapture?.holderModuleId ?? null,
          ...(existingCapture?.ownerTabId !== undefined
            ? { ownerTabId: existingCapture.ownerTabId }
            : {}),
          typingTestRunning: true,
        };
      }

      const existing = state.holders[resource];
      const sameOwner =
        existing !== undefined &&
        existing.holderModuleId === owner.holderModuleId &&
        existing.ownerTabId === owner.ownerTabId &&
        existing.ownerContext === owner.ownerContext;

      if (existing && !sameOwner) {
        if (resource === 'pick-mode' || resource === 'keyboard-focus') {
          const prevCb = this.localRevokeCallbacks.get(resource);
          this.localRevokeCallbacks.delete(resource);
          try {
            prevCb?.();
          } catch {
            // Do not let prior holder failure block new lock acquisition.
          }
          try {
            this.onExternalRevoke?.(resource, existing);
          } catch {
            // Best-effort notification to prior owner.
          }
        } else {
          return {
            acquired: false,
            holderModuleId: existing.holderModuleId,
            ...(existing.ownerTabId !== undefined ? { ownerTabId: existing.ownerTabId } : {}),
          };
        }
      }

      const nextOwner: PersistedLockOwner = {
        holderModuleId: owner.holderModuleId,
        acquiredAt: options?.now?.() ?? Date.now(),
        ...(owner.ownerTabId !== undefined ? { ownerTabId: owner.ownerTabId } : {}),
        ...(owner.ownerContext !== undefined ? { ownerContext: owner.ownerContext } : {}),
      };
      state.holders[resource] = nextOwner;
      if (options?.onRevoke) {
        this.localRevokeCallbacks.set(resource, options.onRevoke);
      } else {
        this.localRevokeCallbacks.delete(resource);
      }
      await this.saveState(state);

      return {
        acquired: true,
        holderModuleId: nextOwner.holderModuleId,
        ...(nextOwner.ownerTabId !== undefined ? { ownerTabId: nextOwner.ownerTabId } : {}),
        ...(existing && !sameOwner ? { previousOwner: existing } : {}),
      };
    });
  }

  async waitAndAcquireCapture(
    owner: { holderModuleId: string; ownerTabId?: number; ownerContext?: string },
    options?: { allowDuringTypingTest?: boolean; timeoutMs?: number },
  ): Promise<LockAcquireResult> {
    const deadline = Date.now() + (options?.timeoutMs ?? 15_000);
    let remaining = deadline - Date.now();
    while (remaining >= 0) {
      const res = await this.acquire('capture', owner, {
        ...(options?.allowDuringTypingTest !== undefined
          ? { allowDuringTypingTest: options.allowDuringTypingTest }
          : {}),
      });
      if (res.acquired || res.typingTestRunning) {
        return res;
      }
      remaining = deadline - Date.now();
      if (remaining <= 0) {
        return res;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(remaining, 250));
        this.captureWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      remaining = deadline - Date.now();
    }
    return this.acquire('capture', owner, {
      ...(options?.allowDuringTypingTest !== undefined
        ? { allowDuringTypingTest: options.allowDuringTypingTest }
        : {}),
    });
  }

  async release(
    resource: LockResource,
    owner: { holderModuleId: string; ownerTabId?: number },
  ): Promise<boolean> {
    return this.enqueue(async () => {
      const state = await this.loadState();
      const existing = state.holders[resource];
      if (!existing || existing.holderModuleId !== owner.holderModuleId) {
        return false;
      }
      if (
        owner.ownerTabId !== undefined &&
        existing.ownerTabId !== undefined &&
        existing.ownerTabId !== owner.ownerTabId
      ) {
        return false;
      }
      Reflect.deleteProperty(state.holders, resource);
      this.localRevokeCallbacks.delete(resource);
      await this.saveState(state);
      if (resource === 'capture') {
        this.notifyCaptureWaiters();
      }
      return true;
    });
  }

  async releaseForTab(tabId: number): Promise<LockResource[]> {
    return this.enqueue(async () => {
      const state = await this.loadState();
      const released: LockResource[] = [];
      for (const res of ['pick-mode', 'keyboard-focus', 'speech', 'capture'] as const) {
        if (state.holders[res]?.ownerTabId === tabId) {
          Reflect.deleteProperty(state.holders, res);
          this.localRevokeCallbacks.delete(res);
          released.push(res);
        }
      }
      const beforeTypingCount = state.typingTestOwners.length;
      state.typingTestOwners = state.typingTestOwners.filter((t) => t.tabId !== tabId);

      if (released.length > 0 || state.typingTestOwners.length !== beforeTypingCount) {
        await this.saveState(state);
      }
      if (released.includes('capture')) {
        this.notifyCaptureWaiters();
      }
      return released;
    });
  }

  async releaseAllForModule(moduleId: string): Promise<LockResource[]> {
    return this.enqueue(async () => {
      const state = await this.loadState();
      const released: LockResource[] = [];
      for (const res of ['pick-mode', 'keyboard-focus', 'speech', 'capture'] as const) {
        if (state.holders[res]?.holderModuleId === moduleId) {
          Reflect.deleteProperty(state.holders, res);
          this.localRevokeCallbacks.delete(res);
          released.push(res);
        }
      }
      const beforeTypingCount = state.typingTestOwners.length;
      state.typingTestOwners = state.typingTestOwners.filter((t) => t.moduleId !== moduleId);

      if (released.length > 0 || state.typingTestOwners.length !== beforeTypingCount) {
        await this.saveState(state);
      }
      if (released.includes('capture')) {
        this.notifyCaptureWaiters();
      }
      return released;
    });
  }

  async setTypingTestRunning(options: {
    moduleId: string;
    tabId?: number;
    running: boolean;
  }): Promise<PersistedLocksState> {
    return this.enqueue(async () => {
      const state = await this.loadState();
      if (options.running) {
        const exists = state.typingTestOwners.some(
          (t) => t.moduleId === options.moduleId && t.tabId === options.tabId,
        );
        if (!exists) {
          state.typingTestOwners.push({
            moduleId: options.moduleId,
            ...(options.tabId !== undefined ? { tabId: options.tabId } : {}),
          });
        }
      } else {
        state.typingTestOwners = state.typingTestOwners.filter((t) => {
          if (t.moduleId !== options.moduleId) {
            return true;
          }
          if (options.tabId !== undefined) {
            return t.tabId !== options.tabId;
          }
          return false;
        });
      }
      await this.saveState(state);
      return state;
    });
  }
}

interface LockEntry {
  holderModuleId: string;
  onRevoke?: () => void;
}

/**
 * Lightweight synchronous lock helper for isolated DOM overlay/unit-test use.
 * Cross-extension arbitration lives in ServiceWorkerLockCoordinator backed by
 * chrome.storage.session.
 */
export class SharedResourceLocks {
  private readonly holders = new Map<LockResource, LockEntry>();
  private captureTail: Promise<void> = Promise.resolve();
  private typingTestActive = false;

  setTypingTestActive(active: boolean): void {
    this.typingTestActive = active;
  }

  isTypingTestActive(): boolean {
    return this.typingTestActive;
  }

  getHolder(resource: LockResource): string | null {
    return this.holders.get(resource)?.holderModuleId ?? null;
  }

  isHeldByOther(resource: LockResource, moduleId: string): boolean {
    const holder = this.holders.get(resource)?.holderModuleId;
    return holder !== undefined && holder !== moduleId;
  }

  acquire(resource: LockResource, moduleId: string, onRevoke?: () => void): boolean {
    const current = this.holders.get(resource);
    if (current && current.holderModuleId !== moduleId) {
      if (resource === 'pick-mode' || resource === 'keyboard-focus') {
        try {
          current.onRevoke?.();
        } catch {
          // Revoking previous holder must not block new holder acquisition.
        }
      } else {
        return false;
      }
    }
    this.holders.set(resource, {
      holderModuleId: moduleId,
      ...(onRevoke ? { onRevoke } : {}),
    });
    return true;
  }

  release(resource: LockResource, moduleId: string): void {
    const current = this.holders.get(resource);
    if (current?.holderModuleId === moduleId) {
      this.holders.delete(resource);
    }
  }

  releaseAllForModule(moduleId: string): void {
    for (const [resource, entry] of this.holders.entries()) {
      if (entry.holderModuleId === moduleId) {
        this.holders.delete(resource);
      }
    }
  }

  runCaptureTask<T>(
    moduleId: string,
    task: () => Promise<T>,
    options?: {
      confirmIfTypingTest?: () => Promise<boolean>;
      hideHosts?: () => void;
      restoreHosts?: () => void;
    },
  ): Promise<T> {
    const queued = this.captureTail.then(async () => {
      if (this.typingTestActive && options?.confirmIfTypingTest) {
        const proceed = await options.confirmIfTypingTest();
        if (!proceed) {
          throw new Error('Capture cancelled because a typing test is running.');
        }
      }
      this.holders.set('capture', { holderModuleId: moduleId });
      options?.hideHosts?.();
      try {
        return await task();
      } finally {
        options?.restoreHosts?.();
        this.release('capture', moduleId);
      }
    });
    this.captureTail = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }
}

export const sharedLocks = new SharedResourceLocks();

const SW_COORDINATOR_SYM = Symbol.for('layerslift.swLockCoordinator');

export function setActiveSwLockCoordinator(coordinator: ServiceWorkerLockCoordinator): void {
  (globalThis as unknown as Record<symbol, unknown>)[SW_COORDINATOR_SYM] = coordinator;
}

export function getActiveSwLockCoordinator(): ServiceWorkerLockCoordinator | undefined {
  return (globalThis as unknown as Record<symbol, ServiceWorkerLockCoordinator | undefined>)[
    SW_COORDINATOR_SYM
  ];
}
