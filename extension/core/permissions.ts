export const DEFAULT_PENDING_PERMISSION_TTL_MS = 120_000;
export const PENDING_PERMISSION_KEY_PREFIX = 'pendingPerm:';

export interface PermissionRequestSpec {
  permissions?: string[];
  origins?: string[];
}

export interface PendingPermissionAction {
  id: string;
  moduleId: string;
  permissions: string[];
  origins: string[];
  createdAt: number;
  expiresAt: number;
}

export interface PermissionStorageAdapter {
  getAll(): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export interface ChromePermissionsAdapter {
  request(spec: PermissionRequestSpec): Promise<boolean>;
  contains(spec: PermissionRequestSpec): Promise<boolean>;
  remove(spec: PermissionRequestSpec): Promise<boolean>;
  getAll(): Promise<{ permissions: string[]; origins: string[] }>;
}

export interface PermissionReconcileResult {
  moduleId: string;
  granted: boolean;
  pendingActive: boolean;
  pendingExpired: boolean;
  pendingAction: PendingPermissionAction | null;
}

export function pendingKeyForModule(moduleId: string): string {
  return `${PENDING_PERMISSION_KEY_PREFIX}${moduleId}`;
}

export function isPendingPermissionAction(value: unknown): value is PendingPermissionAction {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj['id'] === 'string' &&
    typeof obj['moduleId'] === 'string' &&
    Array.isArray(obj['permissions']) &&
    obj['permissions'].every((p) => typeof p === 'string') &&
    Array.isArray(obj['origins']) &&
    obj['origins'].every((o) => typeof o === 'string') &&
    typeof obj['createdAt'] === 'number' &&
    typeof obj['expiresAt'] === 'number'
  );
}

export function createChromeStorageAdapter(): PermissionStorageAdapter {
  return {
    getAll: () => chrome.storage.local.get<Record<string, unknown>>(null),
    set: (items) => chrome.storage.local.set(items),
    remove: (keys) => chrome.storage.local.remove(keys),
  };
}

export function createChromePermissionsAdapter(): ChromePermissionsAdapter {
  return {
    request: (spec) => chrome.permissions.request(spec as chrome.permissions.Permissions),
    contains: (spec) => chrome.permissions.contains(spec as chrome.permissions.Permissions),
    remove: (spec) => chrome.permissions.remove(spec as chrome.permissions.Permissions),
    getAll: async () => {
      const res = await chrome.permissions.getAll();
      return {
        permissions: [...(res.permissions ?? [])],
        origins: [...(res.origins ?? [])],
      };
    },
  };
}

function toRequestSpec(action: {
  permissions: string[];
  origins: string[];
}): PermissionRequestSpec {
  return {
    ...(action.permissions.length > 0 ? { permissions: action.permissions } : {}),
    ...(action.origins.length > 0 ? { origins: action.origins } : {}),
  };
}

/**
 * Starts saving the pending permission action and invokes chrome.permissions.request()
 * synchronously on the click turn with zero awaits before request().
 * Handles both popup teardown (completed later by onAdded) and same-context resolution
 * (including already-granted permissions where onAdded does not fire).
 */
export function requestModulePermission(options: {
  moduleId: string;
  permissions?: string[];
  origins?: string[];
  ttlMs?: number;
  now?: () => number;
  id?: string;
  storage: PermissionStorageAdapter;
  chromePermissions: ChromePermissionsAdapter;
  onInContextSettled?: (result: {
    action: PendingPermissionAction;
    granted: boolean;
  }) => Promise<void> | void;
}): Promise<{ action: PendingPermissionAction; granted: boolean }> {
  const nowFn = options.now ?? (() => Date.now());
  const createdAt = nowFn();
  const action: PendingPermissionAction = {
    id: options.id ?? crypto.randomUUID(),
    moduleId: options.moduleId,
    permissions: [...(options.permissions ?? [])],
    origins: [...(options.origins ?? [])],
    createdAt,
    expiresAt: createdAt + (options.ttlMs ?? DEFAULT_PENDING_PERMISSION_TTL_MS),
  };

  // Start storage write without awaiting so user activation is intact for request().
  const pendingWrite = options.storage.set({
    [pendingKeyForModule(options.moduleId)]: action,
  });

  // Synchronously invoke permissions.request() in the user-gesture turn.
  const requestPromise = options.chromePermissions.request(toRequestSpec(action));

  return requestPromise.then(async (granted) => {
    await pendingWrite.catch(() => undefined);
    if (options.onInContextSettled) {
      await options.onInContextSettled({ action, granted });
    }
    return { action, granted };
  });
}

export async function pruneAndListPendingActions(options: {
  storage: PermissionStorageAdapter;
  now?: () => number;
}): Promise<{ active: PendingPermissionAction[]; expired: PendingPermissionAction[] }> {
  const nowFn = options.now ?? (() => Date.now());
  const currentTime = nowFn();
  const all = await options.storage.getAll();
  const active: PendingPermissionAction[] = [];
  const expired: PendingPermissionAction[] = [];
  const keysToRemove: string[] = [];

  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(PENDING_PERMISSION_KEY_PREFIX)) {
      continue;
    }
    if (!isPendingPermissionAction(value)) {
      keysToRemove.push(key);
      continue;
    }
    if (currentTime >= value.expiresAt) {
      expired.push(value);
      keysToRemove.push(key);
    } else {
      active.push(value);
    }
  }

  if (keysToRemove.length > 0) {
    await options.storage.remove(keysToRemove);
  }

  return { active, expired };
}

export async function completePendingPermissionGrants(options: {
  storage: PermissionStorageAdapter;
  chromePermissions: ChromePermissionsAdapter;
  enableModule: (action: PendingPermissionAction) => Promise<void>;
  targetModuleId?: string;
  now?: () => number;
}): Promise<PendingPermissionAction[]> {
  const { active } = await pruneAndListPendingActions({
    storage: options.storage,
    ...(options.now ? { now: options.now } : {}),
  });

  const completed: PendingPermissionAction[] = [];
  for (const action of active) {
    if (options.targetModuleId !== undefined && action.moduleId !== options.targetModuleId) {
      continue;
    }
    const spec = toRequestSpec(action);
    const hasGrant = await options.chromePermissions.contains(spec);
    if (!hasGrant) {
      continue;
    }
    await options.enableModule(action);
    await options.storage.remove([pendingKeyForModule(action.moduleId)]);
    completed.push(action);
  }

  return completed;
}

export async function reconcileModulePermissionState(options: {
  moduleId: string;
  permissions?: string[];
  origins?: string[];
  storage: PermissionStorageAdapter;
  chromePermissions: ChromePermissionsAdapter;
  enableModule: (action: PendingPermissionAction) => Promise<void>;
  now?: () => number;
}): Promise<PermissionReconcileResult> {
  const { active, expired } = await pruneAndListPendingActions({
    storage: options.storage,
    ...(options.now ? { now: options.now } : {}),
  });

  const pendingAction = active.find((a) => a.moduleId === options.moduleId) ?? null;
  const pendingExpired = expired.some((a) => a.moduleId === options.moduleId);
  const spec = toRequestSpec({
    permissions: options.permissions ?? pendingAction?.permissions ?? [],
    origins: options.origins ?? pendingAction?.origins ?? [],
  });
  const granted =
    (spec.permissions?.length ?? 0) > 0 || (spec.origins?.length ?? 0) > 0
      ? await options.chromePermissions.contains(spec)
      : false;

  if (granted && pendingAction) {
    await options.enableModule(pendingAction);
    await options.storage.remove([pendingKeyForModule(options.moduleId)]);
    return {
      moduleId: options.moduleId,
      granted: true,
      pendingActive: false,
      pendingExpired,
      pendingAction: null,
    };
  }

  return {
    moduleId: options.moduleId,
    granted,
    pendingActive: pendingAction !== null,
    pendingExpired,
    pendingAction,
  };
}

/**
 * Revokes optional permissions and site origins that no remaining added module uses.
 */
export async function revokeUnusedPermissionsAndOrigins(options: {
  removedModuleId: string;
  removedPermissions: string[];
  removedOrigins: string[];
  remainingModules: { id: string; permissions: string[]; origins: string[] }[];
  requiredPermissions: readonly string[];
  chromePermissions: ChromePermissionsAdapter;
}): Promise<{ revokedPermissions: string[]; revokedOrigins: string[] }> {
  const usedPerms = new Set<string>(options.requiredPermissions);
  const usedOrigins = new Set<string>();

  for (const mod of options.remainingModules) {
    if (mod.id === options.removedModuleId) {
      continue;
    }
    for (const p of mod.permissions) {
      usedPerms.add(p);
    }
    for (const o of mod.origins) {
      usedOrigins.add(o);
    }
  }

  const candidatePerms = options.removedPermissions.filter((p) => !usedPerms.has(p));
  const candidateOrigins = options.removedOrigins.filter((o) => !usedOrigins.has(o));

  const revokedPermissions: string[] = [];
  const revokedOrigins: string[] = [];

  for (const perm of candidatePerms) {
    const has = await options.chromePermissions.contains({ permissions: [perm] });
    if (has && (await options.chromePermissions.remove({ permissions: [perm] }))) {
      revokedPermissions.push(perm);
    }
  }

  for (const origin of candidateOrigins) {
    const has = await options.chromePermissions.contains({ origins: [origin] });
    if (has && (await options.chromePermissions.remove({ origins: [origin] }))) {
      revokedOrigins.push(origin);
    }
  }

  return { revokedPermissions, revokedOrigins };
}
