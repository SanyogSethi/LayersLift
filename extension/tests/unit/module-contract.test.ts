import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ShellLifecycleController } from '../../core/lifecycle';
import type { ChromePermissionsAdapter, PermissionStorageAdapter } from '../../core/permissions';
import type { StorageBackend } from '../../core/storage';
import type { RegisteredModule } from '../../core/types';
import { dummyModule } from '../../modules/_dummy';
import { dummyTwoModule } from '../../modules/_dummy-two';
import { pomodoroModule } from '../../modules/pomodoro';

function createMemoryBackend(): {
  map: Map<string, unknown>;
  storage: StorageBackend;
  permStorage: PermissionStorageAdapter;
} {
  const map = new Map<string, unknown>();
  return {
    map,
    storage: {
      get: (keys) => {
        if (keys === null) {
          return Promise.resolve(Object.fromEntries(map.entries()));
        }
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) {
          if (map.has(k)) {
            out[k] = map.get(k);
          }
        }
        return Promise.resolve(out);
      },
      set: (items) => {
        for (const [k, v] of Object.entries(items)) {
          map.set(k, v);
        }
        return Promise.resolve();
      },
      remove: (keys) => {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          map.delete(k);
        }
        return Promise.resolve();
      },
      clear: () => {
        map.clear();
        return Promise.resolve();
      },
    },
    permStorage: {
      getAll: () => Promise.resolve(Object.fromEntries(map.entries())),
      set: (items) => {
        for (const [k, v] of Object.entries(items)) {
          map.set(k, v);
        }
        return Promise.resolve();
      },
      remove: (keys) => {
        for (const k of keys) {
          map.delete(k);
        }
        return Promise.resolve();
      },
    },
  };
}

function createMockPerms(initial?: { permissions?: string[]; origins?: string[] }): {
  grantedPerms: Set<string>;
  grantedOrigins: Set<string>;
  adapter: ChromePermissionsAdapter;
} {
  const grantedPerms = new Set(initial?.permissions ?? []);
  const grantedOrigins = new Set(initial?.origins ?? []);
  return {
    grantedPerms,
    grantedOrigins,
    adapter: {
      request: (spec) => {
        for (const p of spec.permissions ?? []) grantedPerms.add(p);
        for (const o of spec.origins ?? []) grantedOrigins.add(o);
        return Promise.resolve(true);
      },
      contains: (spec) => {
        const pOk = (spec.permissions ?? []).every((p) => grantedPerms.has(p));
        const oOk = (spec.origins ?? []).every((o) => grantedOrigins.has(o));
        return Promise.resolve(pOk && oOk);
      },
      remove: (spec) => {
        for (const p of spec.permissions ?? []) grantedPerms.delete(p);
        for (const o of spec.origins ?? []) grantedOrigins.delete(o);
        return Promise.resolve(true);
      },
      getAll: () =>
        Promise.resolve({
          permissions: [...grantedPerms],
          origins: [...grantedOrigins],
        }),
    },
  };
}

async function collectTsFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectTsFiles(full)));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

describe('Module isolation & zero top-level side effects (Section 5A)', () => {
  it('importing module definitions and background handlers triggers zero chrome.* side effects', async () => {
    const chromeCalls: string[] = [];
    const originalChrome = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = new Proxy(
      {},
      {
        get(_target, prop) {
          chromeCalls.push(String(prop));
          return () => undefined;
        },
      },
    );
    try {
      vi.resetModules();
      await import('../../modules/_dummy/manifest');
      await import('../../modules/_dummy/background');
      await import('../../modules/_dummy/index');
      await import('../../modules/_dummy-two/manifest');
      await import('../../modules/_dummy-two/background');
      await import('../../modules/_dummy-two/index');
      await import('../../modules/_template/manifest');
      await import('../../modules/_template/background');
      await import('../../modules/_template/index');
      await import('../../modules/notes/manifest');
      await import('../../modules/notes/index');
      await import('../../modules/pomodoro/manifest');
      await import('../../modules/pomodoro/background');
      await import('../../modules/pomodoro/index');
      await import('../../modules/typing-test/manifest');
      await import('../../modules/typing-test/index');
      expect(chromeCalls).toEqual([]);
    } finally {
      if (originalChrome === undefined) {
        delete (globalThis as { chrome?: unknown }).chrome;
      } else {
        (globalThis as { chrome?: unknown }).chrome = originalChrome;
      }
    }
  });

  it('enforces no cross-module imports and no direct chrome.* calls inside modules/', async () => {
    const modulesDir = path.resolve(import.meta.dirname, '../../modules');
    const files = await collectTsFiles(modulesDir);
    expect(files.length).toBeGreaterThan(0);

    for (const filePath of files) {
      const source = await fs.readFile(filePath, 'utf8');
      expect(source).not.toMatch(/\bchrome\.[a-zA-Z0-9_]+/);
      expect(source).not.toMatch(/\bbrowser\.[a-zA-Z0-9_]+/);

      const rel = path.relative(modulesDir, filePath).split(path.sep);
      const currentModule = rel[0];
      const importMatches = source.matchAll(/from\s+['"]([^'"]+)['"]/g);
      for (const m of importMatches) {
        const spec = m[1] ?? '';
        if (spec.startsWith('.')) {
          const resolved = path.resolve(path.dirname(filePath), spec);
          const relTarget = path.relative(modulesDir, resolved).split(path.sep);
          if (!relTarget[0]?.startsWith('..')) {
            expect(relTarget[0]).toBe(currentModule);
          }
        }
      }
    }
  });

  it('shell files never branch on module IDs', async () => {
    const extensionRoot = path.resolve(import.meta.dirname, '../..');
    const shellDirs = [
      path.join(extensionRoot, 'core'),
      path.join(extensionRoot, 'ui'),
      path.join(extensionRoot, 'entrypoints'),
    ];
    for (const dir of shellDirs) {
      const files = await collectTsFiles(dir);
      for (const filePath of files) {
        const base = path.basename(filePath);
        if (base.endsWith('-content.ts') || base === 'registry.ts' || base === 'profiles.ts') {
          continue;
        }
        const source = await fs.readFile(filePath, 'utf8');
        expect(source).not.toMatch(/===\s*['"]dummy['"]/);
        expect(source).not.toMatch(/===\s*['"]notes['"]/);
        expect(source).not.toMatch(/===\s*['"]pomodoro['"]/);
        expect(source).not.toMatch(/===\s*['"]typing-test['"]/);
      }
    }
  });
});

describe('Frozen Module Contract Lifecycle (Dummy Module)', () => {
  it('starts with nothing enabled, supports Add, Disable (keeps data), Pause/Resume, and Remove (deletes data)', async () => {
    const { map, storage, permStorage } = createMemoryBackend();
    const { adapter: chromePermissions } = createMockPerms();
    const syncedMenus: string[][] = [];
    const badgeCounts: number[] = [];

    const controller = new ShellLifecycleController({
      modules: [dummyModule],
      profile: 'all',
      storageBackend: storage,
      permStorage,
      chromePermissions,
      syncMenus: (entries) => {
        syncedMenus.push(entries.flatMap((e) => e.items.map((i) => `${e.moduleId}:${i.id}`)));
        return Promise.resolve();
      },
      updateBadge: (onCount) => {
        badgeCounts.push(onCount);
        return Promise.resolve();
      },
    });

    const initial = await controller.getState();
    expect(initial.modules['dummy']).toEqual({
      added: false,
      enabled: false,
      status: 'off',
      grantedOrigins: [],
    });

    // Add -> enables dummy and registers context menu + badge
    const afterAdd = await controller.addModule('dummy');
    expect(afterAdd.modules['dummy']).toMatchObject({
      added: true,
      enabled: true,
      status: 'on',
    });
    expect(map.get('mod:dummy:enableCount')).toBe(1);
    expect(syncedMenus.at(-1)).toEqual(['dummy:open-overlay']);
    expect(badgeCounts.at(-1)).toBe(1);

    // Module stores custom data
    const ctx = controller.getContext('dummy');
    await ctx.storage.set('counter', 42);
    expect(map.get('mod:dummy:counter')).toBe(42);

    // Off -> disables module, clears menus/badge, keeps mod:dummy:* data
    const afterOff = await controller.disableModule('dummy');
    expect(afterOff.modules['dummy']).toMatchObject({
      added: true,
      enabled: false,
      status: 'off',
    });
    expect(syncedMenus.at(-1)).toEqual([]);
    expect(badgeCounts.at(-1)).toBe(0);
    expect(map.get('mod:dummy:counter')).toBe(42);

    // Re-enable then Pause All / Resume All
    await controller.enableModule('dummy');
    const afterPause = await controller.pauseAll();
    expect(afterPause.pausedSnapshot).toEqual(['dummy']);
    expect(afterPause.modules['dummy']?.status).toBe('paused');

    const afterResume = await controller.resumeAll();
    expect(afterResume.pausedSnapshot).toBeNull();
    expect(afterResume.modules['dummy']?.status).toBe('on');

    // Remove -> disables, calls remove(), deletes all mod:dummy:* keys
    const afterRemove = await controller.removeModule('dummy');
    expect(afterRemove.modules['dummy']).toEqual({
      added: false,
      enabled: false,
      status: 'off',
      grantedOrigins: [],
    });
    expect([...map.keys()].filter((k) => k.startsWith('mod:dummy:'))).toEqual([]);
  });

  it('isolates start errors to the failing module and supports Restart module', async () => {
    const { storage, permStorage } = createMemoryBackend();
    const { adapter: chromePermissions } = createMockPerms();
    let healthyEnabled = false;

    const healthyModule: RegisteredModule = {
      def: {
        id: 'healthy',
        name: 'Healthy',
        mark: 'HL',
        description: 'Healthy test module',
        category: 'Daily Use',
        level: 0,
        permissions: [],
        surfaces: ['popup'],
        enable: () => {
          healthyEnabled = true;
          return Promise.resolve();
        },
        disable: () => {
          healthyEnabled = false;
          return Promise.resolve();
        },
        remove: () => Promise.resolve(),
      },
    };

    const controller = new ShellLifecycleController({
      modules: [dummyModule, healthyModule],
      profile: 'all',
      storageBackend: storage,
      permStorage,
      chromePermissions,
      syncMenus: () => Promise.resolve(),
      updateBadge: () => Promise.resolve(),
    });

    await controller.addModule('healthy');
    expect(healthyEnabled).toBe(true);

    // Force dummy to throw on next enable
    await controller.getContext('dummy').storage.set('simulateError', true);
    const errState = await controller.addModule('dummy');
    expect(errState.modules['dummy']?.status).toBe('error');
    expect(errState.modules['dummy']?.errorMessage).toContain('Simulated startup failure');
    expect(errState.modules['healthy']?.status).toBe('on');
    expect(healthyEnabled).toBe(true);

    // Restart module recovers cleanly
    const restarted = await controller.restartModule('dummy');
    expect(restarted.modules['dummy']?.status).toBe('on');
    expect(restarted.modules['dummy']?.enabled).toBe(true);
  });

  it('handles permission denied, L2 per-site dashboard add, reload_required, and shared permission revocation', async () => {
    const { storage, permStorage } = createMemoryBackend();
    const {
      grantedPerms,
      grantedOrigins,
      adapter: chromePermissions,
    } = createMockPerms({
      permissions: ['downloads'],
      origins: ['https://example.com/*'],
    });

    const optModA: RegisteredModule = {
      def: {
        id: 'opt-a',
        name: 'Opt A',
        mark: 'OA',
        description: 'Needs downloads + site',
        category: 'Reading',
        level: 2,
        permissions: ['downloads'],
        surfaces: ['page'],
        requiresSiteAccess: true,
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    };
    const optModB: RegisteredModule = {
      def: {
        id: 'opt-b',
        name: 'Opt B',
        mark: 'OB',
        description: 'Also needs downloads',
        category: 'Developer',
        level: 1,
        permissions: ['downloads'],
        surfaces: ['popup'],
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    };
    const deniedMod: RegisteredModule = {
      def: {
        id: 'denied-mod',
        name: 'Denied Mod',
        mark: 'DM',
        description: 'Needs idle',
        category: 'Productivity',
        level: 3,
        permissions: ['idle'],
        surfaces: ['popup'],
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    };

    const controller = new ShellLifecycleController({
      modules: [optModA, optModB, deniedMod],
      profile: 'all',
      storageBackend: storage,
      permStorage,
      chromePermissions,
      syncMenus: () => Promise.resolve(),
      updateBadge: () => Promise.resolve(),
      cleanupOpenTabs: (id) => Promise.resolve({ needsReload: id === 'opt-b' }),
    });

    // Denied optional permission -> added but off with permission_denied
    const deniedState = await controller.addModule('denied-mod');
    expect(deniedState.modules['denied-mod']).toMatchObject({
      added: true,
      enabled: false,
      status: 'permission_denied',
    });

    // L2 added from dashboard without origin -> added as off (per-site only)
    const l2DashState = await controller.addModule('opt-a');
    expect(l2DashState.modules['opt-a']).toMatchObject({
      added: true,
      enabled: false,
      status: 'off',
      grantedOrigins: [],
    });

    // Granting site enables opt-a
    await controller.enableModule('opt-a', 'https://example.com/*');
    await controller.addModule('opt-b');

    // Disabling opt-b when open tab cleanup fails -> reload_required
    const reloadState = await controller.disableModule('opt-b');
    expect(reloadState.modules['opt-b']?.status).toBe('reload_required');

    // Removing opt-a revokes https://example.com/* (unused), but keeps 'downloads' (used by opt-b)
    await controller.removeModule('opt-a');
    expect(grantedOrigins.has('https://example.com/*')).toBe(false);
    expect(grantedPerms.has('downloads')).toBe(true);

    // Removing opt-b revokes 'downloads' as well
    await controller.removeModule('opt-b');
    expect(grantedPerms.has('downloads')).toBe(false);
  });

  it('enforces capability boundaries, revokes only unused shared origins, filters disabled menu items, and survives SW restart', async () => {
    const { map, storage, permStorage } = createMemoryBackend();
    const { grantedOrigins, adapter: chromePermissions } = createMockPerms({
      origins: ['https://shared.example/*', 'https://only-a.example/*', 'https://only-b.example/*'],
    });
    const syncedMenus: string[][] = [];

    const l2A: RegisteredModule = {
      def: {
        id: 'l2-a',
        name: 'L2 A',
        mark: 'LA',
        description: 'Per-site A',
        category: 'Reading',
        level: 2,
        permissions: [],
        surfaces: ['page'],
        requiresSiteAccess: true,
        contextMenus: [{ id: 'action-a', title: 'Action A', contexts: ['page'] }],
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    };
    const l2B: RegisteredModule = {
      def: {
        id: 'l2-b',
        name: 'L2 B',
        mark: 'LB',
        description: 'Per-site B',
        category: 'Developer',
        level: 2,
        permissions: [],
        surfaces: ['page'],
        requiresSiteAccess: true,
        contextMenus: [{ id: 'action-b', title: 'Action B', contexts: ['page'] }],
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    };

    const controller = new ShellLifecycleController({
      modules: [dummyModule, dummyTwoModule, l2A, l2B],
      profile: 'all',
      storageBackend: storage,
      permStorage,
      chromePermissions,
      syncMenus: (entries) => {
        syncedMenus.push(entries.flatMap((e) => e.items.map((i) => `${e.moduleId}:${i.id}`)));
        return Promise.resolve();
      },
      updateBadge: () => Promise.resolve(),
    });

    // Undeclared permission & non-L2 origin requests throw immediately
    const dummyCtx = controller.getContext('dummy');
    await expect(dummyCtx.permissions.hasGranted({ permissions: ['downloads'] })).rejects.toThrow(
      'undeclared permission',
    );
    await expect(
      dummyCtx.permissions.requestFromGesture({ origins: ['https://shared.example/*'] }),
    ).rejects.toThrow('per-site L2');

    // Grant l2-a both shared and exclusive origins; l2-b shared + its own exclusive origin
    await controller.enableModule('l2-a', 'https://shared.example/*');
    await controller.enableModule('l2-a', 'https://only-a.example/*');
    await controller.enableModule('l2-b', 'https://shared.example/*');
    await controller.enableModule('l2-b', 'https://only-b.example/*');
    expect(syncedMenus.at(-1)).toEqual(['l2-a:action-a', 'l2-b:action-b']);

    // Disabling a single right-click item hides only that menu item
    await controller.updateSettings({ disabledMenuItems: ['l2-a:action-a'] });
    expect(syncedMenus.at(-1)).toEqual(['l2-b:action-b']);

    // Simulate MV3 service worker restart -> new controller reads persisted state from storage
    const restartedController = new ShellLifecycleController({
      modules: [dummyModule, dummyTwoModule, l2A, l2B],
      profile: 'all',
      storageBackend: storage,
      permStorage,
      chromePermissions,
      syncMenus: (entries) => {
        syncedMenus.push(entries.flatMap((e) => e.items.map((i) => `${e.moduleId}:${i.id}`)));
        return Promise.resolve();
      },
      updateBadge: () => Promise.resolve(),
    });
    const persisted = await restartedController.getState();
    expect(persisted.disabledMenuItems).toEqual(['l2-a:action-a']);
    expect(persisted.modules['l2-a']?.grantedOrigins).toEqual([
      'https://shared.example/*',
      'https://only-a.example/*',
    ]);

    // Remove l2-a -> only-a.example is revoked, shared.example stays for l2-b
    await restartedController.getContext('l2-a').storage.set('token', 'secret');
    await restartedController.removeModule('l2-a');
    expect(map.has('mod:l2-a:token')).toBe(false);
    expect(grantedOrigins.has('https://only-a.example/*')).toBe(false);
    expect(grantedOrigins.has('https://shared.example/*')).toBe(true);
    expect(grantedOrigins.has('https://only-b.example/*')).toBe(true);

    // Remove l2-b -> shared.example and only-b.example are both revoked
    await restartedController.removeModule('l2-b');
    expect([...grantedOrigins]).toEqual([]);
  });

  it('switches L2 off and keeps data while L0 and L1 stay on when site access is revoked via Settings or Chrome onRemoved', async () => {
    const { map, storage, permStorage } = createMemoryBackend();
    const { grantedOrigins, adapter: chromePermissions } = createMockPerms({
      origins: ['https://example.com/*'],
    });

    const l0Mod: RegisteredModule = {
      def: {
        id: 'l0-notes',
        name: 'L0 Notes',
        mark: 'LN',
        description: 'Storage only',
        category: 'Daily Use',
        level: 0,
        permissions: [],
        surfaces: ['popup'],
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    };
    const l2Mod: RegisteredModule = {
      def: {
        id: 'l2-highlight',
        name: 'L2 Highlight',
        mark: 'LH',
        description: 'Per-site highlighter',
        category: 'Reading',
        level: 2,
        permissions: [],
        surfaces: ['popup', 'page'],
        requiresSiteAccess: true,
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    };

    const controller = new ShellLifecycleController({
      modules: [l0Mod, dummyModule, l2Mod],
      profile: 'all',
      storageBackend: storage,
      permStorage,
      chromePermissions,
      syncMenus: () => Promise.resolve(),
      updateBadge: () => Promise.resolve(),
    });

    await controller.addModule('l0-notes');
    await controller.addModule('dummy');
    await controller.enableModule('l2-highlight', 'https://example.com/*');
    await controller.getContext('l2-highlight').storage.set('savedClip', 'keep me');

    // 1. Simulate revocation via Chrome settings (chrome.permissions.onRemoved)
    grantedOrigins.delete('https://example.com/*');
    const afterChromeRevoke = await controller.handlePermissionsRemoved({
      origins: ['https://example.com/*'],
    });
    expect(afterChromeRevoke.modules['l2-highlight']).toMatchObject({
      added: true,
      enabled: false,
      status: 'off',
      grantedOrigins: [],
    });
    expect(map.get('mod:l2-highlight:savedClip')).toBe('keep me');
    expect(afterChromeRevoke.modules['l0-notes']?.enabled).toBe(true);
    expect(afterChromeRevoke.modules['dummy']?.enabled).toBe(true);

    // 2. Re-grant site, then revoke via our Settings (revokeSiteForModule)
    grantedOrigins.add('https://example.com/*');
    await controller.enableModule('l2-highlight', 'https://example.com/*');
    const afterSettingsRevoke = await controller.revokeSiteForModule(
      'l2-highlight',
      'https://example.com/*',
    );
    expect(afterSettingsRevoke.modules['l2-highlight']).toMatchObject({
      added: true,
      enabled: false,
      status: 'off',
      grantedOrigins: [],
    });
    expect(grantedOrigins.has('https://example.com/*')).toBe(false);
    expect(map.get('mod:l2-highlight:savedClip')).toBe('keep me');
    expect(afterSettingsRevoke.modules['l0-notes']?.enabled).toBe(true);
    expect(afterSettingsRevoke.modules['dummy']?.enabled).toBe(true);
  });

  it('restores Pomodoro badge and alarms on startup/install, and reconciles sessions missed while closed', async () => {
    const { map, storage, permStorage } = createMemoryBackend();
    const { adapter: chromePermissions } = createMockPerms();

    const activeAlarms = new Map<string, { name: string; scheduledTime: number }>();
    const badgeCalls: string[] = [];
    const notificationsCreated: { title: string; message: string }[] = [];

    (globalThis as unknown as { chrome?: unknown }).chrome = {
      alarms: {
        create: (
          name: string,
          info: { when?: number; delayInMinutes?: number; periodInMinutes?: number },
        ) => {
          const when =
            info.when ?? Date.now() + (info.delayInMinutes ?? info.periodInMinutes ?? 1) * 60_000;
          activeAlarms.set(name, { name, scheduledTime: when });
          return Promise.resolve();
        },
        get: (name: string) => Promise.resolve(activeAlarms.get(name)),
        clear: (name: string) => {
          activeAlarms.delete(name);
          return Promise.resolve(true);
        },
        getAll: () => Promise.resolve([...activeAlarms.values()]),
      },
      action: {
        setBadgeText: ({ text }: { text: string }) => {
          badgeCalls.push(text);
          return Promise.resolve();
        },
        setBadgeBackgroundColor: () => Promise.resolve(),
      },
      permissions: {
        contains: () => Promise.resolve(true),
      },
      runtime: {
        getURL: (p: string) => `chrome-extension://test-id${p}`,
      },
      notifications: {
        create: (_id: string, opts: { title: string; message: string }) => {
          notificationsCreated.push({ title: opts.title, message: opts.message });
          return Promise.resolve();
        },
      },
    };

    try {
      const controller = new ShellLifecycleController({
        modules: [pomodoroModule],
        profile: 'all',
        storageBackend: storage,
        permStorage,
        chromePermissions,
        syncMenus: () => Promise.resolve(),
        updateBadge: () => Promise.resolve(),
      });

      await controller.addModule('pomodoro');

      // 1. Simulate active session surviving Chrome restart (alarms wiped, state saved in storage)
      const futureEnd = Date.now() + 12 * 60_000;
      map.set('mod:pomodoro:state', {
        mode: 'focus',
        status: 'running',
        endTimestamp: futureEnd,
        remainingMsWhenPaused: 12 * 60_000,
        sessionNumber: 1,
        settings: {
          focusMin: 25,
          shortBreakMin: 5,
          longBreakMin: 15,
          autoStartNext: false,
          playSound: true,
          notifyOnEnd: true,
        },
      });
      activeAlarms.clear();
      badgeCalls.length = 0;

      const restoredController = new ShellLifecycleController({
        modules: [pomodoroModule],
        profile: 'all',
        storageBackend: storage,
        permStorage,
        chromePermissions,
        syncMenus: () => Promise.resolve(),
        updateBadge: () => Promise.resolve(),
      });
      await restoredController.restoreEnabledModules();

      expect(activeAlarms.has('mod:pomodoro:session-end')).toBe(true);
      expect(activeAlarms.has('mod:pomodoro:badge-tick')).toBe(true);
      expect(badgeCalls.at(-1)).toBe('12m');

      // 2. Simulate session that ended while Chrome was closed -> transitions to missed_end and notifies
      map.set('mod:pomodoro:state', {
        mode: 'focus',
        status: 'running',
        endTimestamp: Date.now() - 3 * 60_000,
        remainingMsWhenPaused: 0,
        sessionNumber: 1,
        settings: {
          focusMin: 25,
          shortBreakMin: 5,
          longBreakMin: 15,
          autoStartNext: false,
          playSound: true,
          notifyOnEnd: true,
        },
      });

      await restoredController.restoreEnabledModules();

      const updatedState = map.get('mod:pomodoro:state') as { status: string; mode: string };
      expect(updatedState.status).toBe('missed_end');
      expect(updatedState.mode).toBe('short_break');
      expect(activeAlarms.has('mod:pomodoro:session-end')).toBe(false);
      expect(notificationsCreated.at(-1)?.message).toContain('ended while Chrome was closed');
    } finally {
      delete (globalThis as unknown as { chrome?: unknown }).chrome;
    }
  });
});
