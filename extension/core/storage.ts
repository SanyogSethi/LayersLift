import type { ModuleStorageApi } from './types';

export interface StorageBackend {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear?(): Promise<void>;
  getBytesInUse?(keys?: string | string[] | null): Promise<number>;
}

export class StorageQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

export function moduleKey(moduleId: string, key: string): string {
  if (!key || key.includes(':')) {
    throw new Error(`Invalid module storage key "${key}" for module "${moduleId}".`);
  }
  return `mod:${moduleId}:${key}`;
}

export function modulePrefix(moduleId: string): string {
  return `mod:${moduleId}:`;
}

export function createChromeStorageBackend(): StorageBackend {
  return {
    get: (keys) => chrome.storage.local.get<Record<string, unknown>>(keys),
    set: (items) => chrome.storage.local.set(items),
    remove: (keys) => chrome.storage.local.remove(keys),
    clear: () => chrome.storage.local.clear(),
    getBytesInUse: (keys) => chrome.storage.local.getBytesInUse(keys ?? null),
  };
}

export interface MigrationConfig {
  version: number;
  migrate?: (fromVersion: number, existing: Record<string, unknown>) => Record<string, unknown>;
}

export function createModuleStorage(
  moduleId: string,
  backend: StorageBackend = createChromeStorageBackend(),
  migration?: MigrationConfig,
): ModuleStorageApi {
  let migrationDone = false;

  async function ensureMigrated(): Promise<void> {
    if (migrationDone || !migration) {
      migrationDone = true;
      return;
    }
    const versionKey = moduleKey(moduleId, '_schemaVersion');
    const prefix = modulePrefix(moduleId);
    const all = await backend.get(null);
    const currentVersion = typeof all[versionKey] === 'number' ? all[versionKey] : 0;
    if (currentVersion < migration.version) {
      const moduleEntries: Record<string, unknown> = {};
      for (const [fullKey, val] of Object.entries(all)) {
        if (fullKey.startsWith(prefix) && fullKey !== versionKey) {
          moduleEntries[fullKey.slice(prefix.length)] = val;
        }
      }
      const nextEntries = migration.migrate
        ? migration.migrate(currentVersion, moduleEntries)
        : moduleEntries;
      const toWrite: Record<string, unknown> = { [versionKey]: migration.version };
      for (const [shortKey, val] of Object.entries(nextEntries)) {
        toWrite[moduleKey(moduleId, shortKey)] = val;
      }
      await safeSet(backend, toWrite);
    }
    migrationDone = true;
  }

  return {
    async get<T>(key: string, fallback: T): Promise<T> {
      await ensureMigrated();
      const fullKey = moduleKey(moduleId, key);
      const data = await backend.get(fullKey);
      return fullKey in data ? (data[fullKey] as T) : fallback;
    },
    async set(key: string, value: unknown): Promise<void> {
      await ensureMigrated();
      await safeSet(backend, { [moduleKey(moduleId, key)]: value });
    },
    async remove(key: string): Promise<void> {
      await backend.remove(moduleKey(moduleId, key));
    },
    async clearAll(): Promise<void> {
      await deleteModuleStorage(moduleId, backend);
    },
  };
}

async function safeSet(backend: StorageBackend, items: Record<string, unknown>): Promise<void> {
  try {
    await backend.set(items);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('quota')) {
      throw new StorageQuotaError(
        'Storage limit reached. Remove old saved items or clear unused module data.',
      );
    }
    throw err;
  }
}

export async function deleteModuleStorage(
  moduleId: string,
  backend: StorageBackend = createChromeStorageBackend(),
): Promise<number> {
  const prefix = modulePrefix(moduleId);
  const all = await backend.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(prefix));
  if (keys.length > 0) {
    await backend.remove(keys);
  }
  return keys.length;
}

export async function exportAllStorageData(
  backend: StorageBackend = createChromeStorageBackend(),
): Promise<{ version: 1; exportedAt: number; data: Record<string, unknown> }> {
  const all = await backend.get(null);
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('pendingPerm:')) {
      filtered[k] = v;
    }
  }
  return {
    version: 1,
    exportedAt: Date.now(),
    data: filtered,
  };
}

export async function importAllStorageData(
  payload: unknown,
  backend: StorageBackend = createChromeStorageBackend(),
): Promise<number> {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Invalid backup format.');
  }
  const obj = payload as Record<string, unknown>;
  if (obj['version'] !== 1 || typeof obj['data'] !== 'object' || obj['data'] === null) {
    throw new Error('Unsupported backup version.');
  }
  const entries = obj['data'] as Record<string, unknown>;
  const safeEntries: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (key.startsWith('mod:') || key.startsWith('shell:')) {
      safeEntries[key] = value;
    }
  }
  await safeSet(backend, safeEntries);
  return Object.keys(safeEntries).length;
}

export async function estimateStorageBytes(
  backend: StorageBackend = createChromeStorageBackend(),
): Promise<number> {
  if (backend.getBytesInUse) {
    return backend.getBytesInUse(null);
  }
  const all = await backend.get(null);
  return new TextEncoder().encode(JSON.stringify(all)).byteLength;
}

export function subscribeModuleStorage(moduleId: string, onChange: () => void): () => void {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.storage.onChanged) {
    return () => undefined;
  }
  const prefix = modulePrefix(moduleId);
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'local' && areaName !== 'session') {
      return;
    }
    if (Object.keys(changes).some((k) => k.startsWith(prefix))) {
      onChange();
    }
  };
  chromeGlobal.storage.onChanged.addListener(listener);
  return () => {
    chromeGlobal.storage.onChanged.removeListener(listener);
  };
}

export function createChromeSessionBackend(): StorageBackend {
  const getSessionArea = () => {
    const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
    return (chromeGlobal?.storage as { session?: chrome.storage.StorageArea } | undefined)?.session;
  };
  const fallback = new Map<string, unknown>();
  return {
    async get(keys) {
      const area = getSessionArea();
      if (area) {
        return area.get<Record<string, unknown>>(keys);
      }
      if (keys === null) {
        return Object.fromEntries(fallback.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (fallback.has(k)) out[k] = fallback.get(k);
      }
      return out;
    },
    async set(items) {
      const area = getSessionArea();
      if (area) {
        await area.set(items);
        return;
      }
      for (const [k, v] of Object.entries(items)) fallback.set(k, v);
    },
    async remove(keys) {
      const area = getSessionArea();
      if (area) {
        await area.remove(keys);
        return;
      }
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) fallback.delete(k);
    },
  };
}

export function createModuleSessionStorage(
  moduleId: string,
  backend: StorageBackend = createChromeSessionBackend(),
): ModuleStorageApi {
  return createModuleStorage(moduleId, backend);
}
