import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildAiPreview, postAiJson } from '../../core/aiClient';
import { CaptureQueue, scaleCropRect } from '../../core/capture';
import { CleanupScope } from '../../core/cleanup';
import { escapeCsvCell } from '../../core/clipboard';
import { CoreEventBus } from '../../core/events';
import {
  ServiceWorkerLockCoordinator,
  SharedResourceLocks,
  type PersistedLocksState,
  type SessionLockStorageAdapter,
} from '../../core/locks';
import { isRuntimeMessage, isTrustedOverlayFrameSender } from '../../core/messaging';
import { OffscreenAudioService } from '../../core/offscreen';
import { computeOverlayPosition } from '../../core/overlay';
import { cleanPageText } from '../../core/pageText';
import {
  buildManifestForProfile,
  profileIncludesModule,
  TEST_MODULE_IDS,
} from '../../core/profiles';
import {
  completePendingPermissionGrants,
  pruneAndListPendingActions,
  reconcileModulePermissionState,
  requestModulePermission,
  revokeUnusedPermissionsAndOrigins,
  type ChromePermissionsAdapter,
  type PermissionStorageAdapter,
} from '../../core/permissions';
import { getPrivacyReportEntries, getRegisteredModules } from '../../core/registry';
import { isRestrictedUrl } from '../../core/restricted';
import {
  StorageQuotaError,
  createModuleStorage,
  exportAllStorageData,
  importAllStorageData,
  type StorageBackend,
} from '../../core/storage';

describe('Build profiles & manifests', () => {
  it('requires tts only in profiles including read-aloud and never includes <all_urls>', () => {
    const allManifest = buildManifestForProfile('all');
    const readingManifest = buildManifestForProfile('reading');
    const devManifest = buildManifestForProfile('developer');

    expect(allManifest.minimum_chrome_version).toBe('138');
    expect(allManifest.permissions).toContain('tts');
    expect(allManifest.permissions).toContain('offscreen');
    expect(readingManifest.permissions).toContain('tts');
    expect(readingManifest.permissions).not.toContain('offscreen');
    expect(devManifest.permissions).not.toContain('tts');
    expect(devManifest.permissions).not.toContain('offscreen');

    for (const m of [allManifest, readingManifest, devManifest]) {
      expect(m.permissions).not.toContain('<all_urls>');
      expect(m.optional_host_permissions).toEqual(['https://*/*', 'http://*/*']);
    }
  });

  it('excludes test modules from all, reading, and developer profiles unless explicitly in test/dev mode', () => {
    expect(getRegisteredModules({ profile: 'all' }).map((m) => m.def.id)).toEqual([
      'notes',
      'readability',
      'read-aloud',
      'translator',
      'reader',
      'assistant',
      'colour',
      'font-id',
      'json-format',
      'tech-stack',
      'qr',
      'pomodoro',
      'typing-test',
    ]);
    expect(getRegisteredModules({ profile: 'reading' }).map((m) => m.def.id)).toEqual([
      'notes',
      'readability',
      'read-aloud',
      'translator',
      'reader',
      'assistant',
    ]);
    expect(getRegisteredModules({ profile: 'developer' }).map((m) => m.def.id)).toEqual([
      'colour',
      'font-id',
      'json-format',
      'tech-stack',
    ]);

    for (const profile of ['all', 'reading', 'developer'] as const) {
      const ids = getRegisteredModules({ profile, includeTestModules: false }).map((m) => m.def.id);
      for (const testId of TEST_MODULE_IDS) {
        expect(ids).not.toContain(testId);
        expect(profileIncludesModule(profile, testId)).toBe(false);
      }
    }
    const devModules = getRegisteredModules({ profile: 'all', includeTestModules: true });
    expect(devModules.map((m) => m.def.id)).toEqual([
      'notes',
      'readability',
      'read-aloud',
      'translator',
      'reader',
      'assistant',
      'colour',
      'font-id',
      'json-format',
      'tech-stack',
      'qr',
      'pomodoro',
      'typing-test',
      'dummy',
      'dummy-two',
    ]);
    const entries = getPrivacyReportEntries({ profile: 'all', includeTestModules: true });
    expect(entries.map((e) => e.id)).toEqual([
      'notes',
      'readability',
      'read-aloud',
      'translator',
      'reader',
      'assistant',
      'colour',
      'font-id',
      'json-format',
      'tech-stack',
      'qr',
      'pomodoro',
      'typing-test',
      'dummy',
      'dummy-two',
    ]);
  });
});

describe('Storage wrapper, migrations, quota handling, and backup', () => {
  it('namespaces keys as mod:<id>:<key>, runs migrations, and catches quota errors', async () => {
    const map = new Map<string, unknown>([['mod:notes:title', 'Legacy note']]);
    let throwQuota = false;
    const backend: StorageBackend = {
      get: (keys) => {
        if (keys === null) return Promise.resolve(Object.fromEntries(map.entries()));
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) if (map.has(k)) out[k] = map.get(k);
        return Promise.resolve(out);
      },
      set: (items) => {
        if (throwQuota) {
          return Promise.reject(new Error('QUOTA_BYTES quota exceeded'));
        }
        for (const [k, v] of Object.entries(items)) map.set(k, v);
        return Promise.resolve();
      },
      remove: (keys) => {
        for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k);
        return Promise.resolve();
      },
    };

    const storage = createModuleStorage('notes', backend, {
      version: 2,
      migrate: (_from, existing) => ({
        ...existing,
        migrated: true,
      }),
    });

    expect(await storage.get('title', '')).toBe('Legacy note');
    expect(await storage.get('migrated', false)).toBe(true);
    expect(map.get('mod:notes:_schemaVersion')).toBe(2);

    throwQuota = true;
    await expect(storage.set('big', 'x')).rejects.toBeInstanceOf(StorageQuotaError);

    throwQuota = false;
    map.set('pendingPerm:foo', { stale: true });
    const exported = await exportAllStorageData(backend);
    expect(exported.data['pendingPerm:foo']).toBeUndefined();

    const importedCount = await importAllStorageData(
      { version: 1, data: { 'mod:notes:extra': 1, badKey: 2 } },
      backend,
    );
    expect(importedCount).toBe(1);
    expect(map.get('mod:notes:extra')).toBe(1);
    expect(map.has('badKey')).toBe(false);
  });
});

describe('Shared permission service (Phase 0 invariants)', () => {
  it('calls request() synchronously, expires stale pending actions, completes via onAdded/reconcile, and handles already-granted', async () => {
    const store = new Map<string, unknown>();
    const storage: PermissionStorageAdapter = {
      getAll: () => Promise.resolve(Object.fromEntries(store.entries())),
      set: (items) => {
        for (const [k, v] of Object.entries(items)) store.set(k, v);
        return Promise.resolve();
      },
      remove: (keys) => {
        for (const k of keys) store.delete(k);
        return Promise.resolve();
      },
    };
    const grantedOrigins = new Set<string>();
    let requestCalledSync = false;
    const chromePermissions: ChromePermissionsAdapter = {
      request: (spec) => {
        requestCalledSync = true;
        for (const o of spec.origins ?? []) grantedOrigins.add(o);
        return Promise.resolve(true);
      },
      contains: (spec) => Promise.resolve((spec.origins ?? []).every((o) => grantedOrigins.has(o))),
      remove: (spec) => {
        for (const o of spec.origins ?? []) grantedOrigins.delete(o);
        return Promise.resolve(true);
      },
      getAll: () => Promise.resolve({ permissions: [], origins: [...grantedOrigins] }),
    };

    let nowMs = 1_000;
    let settledCount = 0;
    const reqPromise = requestModulePermission({
      moduleId: 'dummy-two',
      origins: ['https://example.com/*'],
      now: () => nowMs,
      ttlMs: 5_000,
      storage,
      chromePermissions,
      onInContextSettled: ({ granted }) => {
        if (granted) settledCount += 1;
      },
    });
    expect(requestCalledSync).toBe(true);
    const reqResult = await reqPromise;
    expect(reqResult.granted).toBe(true);
    expect(settledCount).toBe(1);

    // Expired pending action is pruned cleanly
    store.set('pendingPerm:stale-mod', {
      id: 'x',
      moduleId: 'stale-mod',
      permissions: [],
      origins: ['https://denied.example/*'],
      createdAt: 1_000,
      expiresAt: 2_000,
    });
    nowMs = 3_000;
    const pruned = await pruneAndListPendingActions({ storage, now: () => nowMs });
    expect(pruned.expired.map((a) => a.moduleId)).toEqual(['stale-mod']);
    expect(store.has('pendingPerm:stale-mod')).toBe(false);

    // Active pending action completed when grant exists (simulating SW onAdded / popup reopen)
    store.set('pendingPerm:dummy-two', {
      id: 'y',
      moduleId: 'dummy-two',
      permissions: [],
      origins: ['https://example.com/*'],
      createdAt: 3_000,
      expiresAt: 10_000,
    });
    const enabledIds: string[] = [];
    await completePendingPermissionGrants({
      storage,
      chromePermissions,
      now: () => 4_000,
      enableModule: (a) => {
        enabledIds.push(a.moduleId);
        return Promise.resolve();
      },
    });
    expect(enabledIds).toEqual(['dummy-two']);
    expect(store.has('pendingPerm:dummy-two')).toBe(false);

    // Externally revoked origin is detected by reconcileModulePermissionState
    grantedOrigins.clear();
    const rec = await reconcileModulePermissionState({
      moduleId: 'dummy-two',
      permissions: [],
      origins: ['https://example.com/*'],
      storage,
      chromePermissions,
      enableModule: () => Promise.resolve(),
    });
    expect(rec.granted).toBe(false);

    // Shared permission & origin revocation skips permissions still in use
    grantedOrigins.add('https://shared.example/*');
    grantedOrigins.add('https://only-removed.example/*');
    await revokeUnusedPermissionsAndOrigins({
      removedModuleId: 'a',
      removedPermissions: [],
      removedOrigins: ['https://shared.example/*', 'https://only-removed.example/*'],
      remainingModules: [{ id: 'b', permissions: [], origins: ['https://shared.example/*'] }],
      requiredPermissions: [],
      chromePermissions,
    });
    expect(grantedOrigins.has('https://shared.example/*')).toBe(true);
    expect(grantedOrigins.has('https://only-removed.example/*')).toBe(false);
  });
});

describe('Shared resource locks, events, capture, overlay, AI client, and validators', () => {
  it('arbitrates all 4 shared locks (pick-mode, keyboard-focus, speech, capture)', async () => {
    const locks = new SharedResourceLocks();
    const revoked: string[] = [];

    // 1. pick-mode: starting another cancels the first cleanly
    expect(locks.acquire('pick-mode', 'font-id', () => revoked.push('font-id'))).toBe(true);
    expect(locks.acquire('pick-mode', 'blocker')).toBe(true);
    expect(revoked).toEqual(['font-id']);
    expect(locks.getHolder('pick-mode')).toBe('blocker');

    // 2. keyboard-focus: transfers top holder and triggers revoke callback
    expect(locks.acquire('keyboard-focus', 'dummy', () => revoked.push('focus:dummy'))).toBe(true);
    expect(locks.acquire('keyboard-focus', 'dummy-two')).toBe(true);
    expect(revoked).toContain('focus:dummy');
    expect(locks.getHolder('keyboard-focus')).toBe('dummy-two');

    // 3. speech: single voice session; blocked while another holds it, succeeds after release
    expect(locks.acquire('speech', 'read-aloud')).toBe(true);
    expect(locks.acquire('speech', 'dummy-two')).toBe(false);
    expect(locks.getHolder('speech')).toBe('read-aloud');
    locks.release('speech', 'read-aloud');
    expect(locks.acquire('speech', 'dummy-two')).toBe(true);

    // 4. capture: serialized queue, hide/restore hosts, and typing-test prompt
    const events: string[] = [];
    const p1 = locks.runCaptureTask(
      'annotate',
      async () => {
        await new Promise((r) => setTimeout(r, 15));
        events.push('cap1');
        return 1;
      },
      {
        hideHosts: () => events.push('hide1'),
        restoreHosts: () => events.push('restore1'),
      },
    );
    const p2 = locks.runCaptureTask(
      'shot-explain',
      () => {
        events.push('cap2');
        return Promise.resolve(2);
      },
      {
        hideHosts: () => events.push('hide2'),
        restoreHosts: () => events.push('restore2'),
      },
    );
    expect(await Promise.all([p1, p2])).toEqual([1, 2]);
    expect(events).toEqual(['hide1', 'cap1', 'restore1', 'hide2', 'cap2', 'restore2']);

    locks.setTypingTestActive(true);
    await expect(
      locks.runCaptureTask('annotate', () => Promise.resolve('shot'), {
        confirmIfTypingTest: () => Promise.resolve(false),
      }),
    ).rejects.toThrow('typing test');
  });

  it('arbitrates ServiceWorkerLockCoordinator across tabs, persists in session storage across restarts, and releases on tab close/nav', async () => {
    let persisted: PersistedLocksState | null = null;
    const sessionAdapter: SessionLockStorageAdapter = {
      get: () => Promise.resolve(persisted ? structuredClone(persisted) : null),
      set: (state) => {
        persisted = structuredClone(state);
        return Promise.resolve();
      },
    };
    const revokedEvents: string[] = [];
    const sw1 = new ServiceWorkerLockCoordinator({
      storage: sessionAdapter,
      onRevokeOwner: (resource, prev) => {
        revokedEvents.push(`${resource}:${prev.holderModuleId}:${String(prev.ownerTabId)}`);
      },
    });

    // Tab 10 acquires speech -> Tab 20 & extension page blocked
    const r1 = await sw1.acquire('speech', { holderModuleId: 'read-aloud', ownerTabId: 10 });
    expect(r1.acquired).toBe(true);
    const rBlockedTab2 = await sw1.acquire('speech', {
      holderModuleId: 'read-aloud',
      ownerTabId: 20,
    });
    expect(rBlockedTab2.acquired).toBe(false);
    const rBlockedExt = await sw1.acquire('speech', {
      holderModuleId: 'dummy-two',
      ownerContext: 'popup.html',
    });
    expect(rBlockedExt.acquired).toBe(false);

    // Tab 10 marks typing test running
    await sw1.setTypingTestRunning({ moduleId: 'typing-test', tabId: 10, running: true });

    // Simulate MV3 service worker restart (brand new coordinator backed by same session storage)
    const swRestarted = new ServiceWorkerLockCoordinator({
      storage: sessionAdapter,
      onRevokeOwner: (resource, prev) => {
        revokedEvents.push(`${resource}:${prev.holderModuleId}:${String(prev.ownerTabId)}`);
      },
    });
    const rBlockedAfterRestart = await swRestarted.acquire('speech', {
      holderModuleId: 'dummy-two',
      ownerTabId: 20,
    });
    expect(rBlockedAfterRestart.acquired).toBe(false);
    expect(await swRestarted.isTypingTestRunning()).toBe(true);
    const capBlocked = await swRestarted.acquire('capture', {
      holderModuleId: 'annotate',
      ownerContext: 'sidepanel.html',
    });
    expect(capBlocked.acquired).toBe(false);
    expect(capBlocked.typingTestRunning).toBe(true);

    // Tab 10 closes/navigates -> releases speech + typing test automatically; Tab 20 & popup can acquire now
    await swRestarted.releaseForTab(10);
    expect(await swRestarted.isTypingTestRunning()).toBe(false);
    expect(
      (await swRestarted.acquire('speech', { holderModuleId: 'dummy-two', ownerTabId: 20 }))
        .acquired,
    ).toBe(true);
    expect(
      (
        await swRestarted.acquire('capture', {
          holderModuleId: 'annotate',
          ownerContext: 'sidepanel.html',
        })
      ).acquired,
    ).toBe(true);

    // pick-mode across Tab 20 and popup notifies previous owner
    await swRestarted.acquire('pick-mode', { holderModuleId: 'font-id', ownerTabId: 20 });
    await swRestarted.acquire('pick-mode', { holderModuleId: 'blocker', ownerContext: 'popup' });
    expect(revokedEvents).toContain('pick-mode:font-id:20');
  });

  it('routes typed core events without cross-module imports', async () => {
    const bus = new CoreEventBus();
    const received: string[] = [];
    const off = bus.on('notes:save', (p) => {
      received.push((p as { text: string }).text);
    });
    await bus.emit('notes:save', { text: 'Saved snippet' });
    off();
    await bus.emit('notes:save', { text: 'After off' });
    expect(received).toEqual(['Saved snippet']);
  });

  it('cleans text, escapes CSV formula prefixes, scales DPR, and positions overlays', () => {
    expect(cleanPageText('  Hello\r\n\r\n\r\nworld\t!  ')).toBe('Hello\n\nworld !');
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+1+2')).toBe("'+1+2");
    expect(scaleCropRect({ x: 10, y: 10, width: 50, height: 20 }, 2)).toEqual({
      x: 20,
      y: 20,
      width: 100,
      height: 40,
    });
    expect(
      computeOverlayPosition(
        { left: 10, top: 760, width: 100, height: 20 },
        { width: 300, height: 200 },
        { width: 1200, height: 800 },
      ).placement,
    ).toBe('above');
  });

  it('validates runtime messages, frame senders, restricted URLs, AI client, and CleanupScope', async () => {
    expect(isRuntimeMessage({ type: 'mod:dummy:increment' })).toBe(true);
    expect(isRuntimeMessage({ type: 'mod:bad' })).toBe(false);
    expect(
      isTrustedOverlayFrameSender(
        { id: 'ext1', url: 'chrome-extension://ext1/overlay-frame.html?moduleId=dummy' },
        '/overlay-frame.html',
        'ext1',
      ),
    ).toBe(true);
    expect(
      isTrustedOverlayFrameSender(
        { id: 'ext1', url: 'https://evil.example/frame.html' },
        '/overlay-frame.html',
        'ext1',
      ),
    ).toBe(false);
    expect(isRestrictedUrl('https://chromewebstore.google.com/detail/xyz')).toBe(true);
    expect(isRestrictedUrl('https://example.com')).toBe(false);

    const preview = buildAiPreview('/v1/assistant', { prompt: 'Summarize' });
    expect(preview.endpoint).toBe('/v1/assistant');

    const res = await postAiJson({
      baseUrl: 'http://localhost:8787',
      path: '/health',
      fetchImpl: () => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    });
    expect(res).toEqual({ ok: true, data: { ok: true } });

    const queue = new CaptureQueue({ minIntervalMs: 1, sleep: () => Promise.resolve() });
    expect(await queue.enqueue(() => Promise.resolve('ok'))).toBe('ok');

    vi.useFakeTimers();
    const scope = new CleanupScope();
    const tick = vi.fn();
    scope.trackInterval(tick, 25);
    vi.advanceTimersByTime(60);
    expect(tick).toHaveBeenCalledTimes(2);
    scope.dispose();
    vi.advanceTimersByTime(100);
    expect(tick).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('coordinates shared MV3 AUDIO_PLAYBACK offscreen document creation, reuse, concurrency, and idle close', async () => {
    vi.useFakeTimers();
    let docExists = false;
    let createCount = 0;
    let closeCount = 0;
    let chimeCount = 0;
    let capturedReason: string[] = [];

    const service = new OffscreenAudioService({
      hasDocument: () => Promise.resolve(docExists),
      createDocument: async (opts) => {
        createCount += 1;
        capturedReason = opts.reasons;
        await Promise.resolve();
        docExists = true;
      },
      closeDocument: () => {
        closeCount += 1;
        docExists = false;
        return Promise.resolve();
      },
      sendChime: () => {
        chimeCount += 1;
        return Promise.resolve(true);
      },
    });

    const [ok1, ok2] = await Promise.all([service.playChime(), service.playChime()]);
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(createCount).toBe(1);
    expect(capturedReason).toEqual(['AUDIO_PLAYBACK']);
    expect(chimeCount).toBe(2);

    // Subsequent call reuses already-open offscreen document
    expect(await service.playChime()).toBe(true);
    expect(createCount).toBe(1);
    expect(chimeCount).toBe(3);

    // Closes cleanly after idle delay
    await vi.advanceTimersByTimeAsync(3_100);
    expect(closeCount).toBe(1);
    expect(docExists).toBe(false);
    vi.useRealTimers();
  });

  it(
    'builds profile bundles containing icons (16/32/48/128) and zero code from excluded modules',
    { timeout: 30_000 },
    async () => {
      const extRoot = path.resolve(import.meta.dirname, '../..');
      const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'll-profile-prune-'));
      try {
        async function buildAndCollectText(profile: 'reading' | 'developer'): Promise<{
          manifest: { permissions?: string[]; icons?: Record<string, string> };
          files: string[];
          bundleText: string;
        }> {
          const outDir = path.join(tmpOut, profile);
          execFileSync('npx', ['wxt', 'build'], {
            cwd: extRoot,
            env: {
              ...process.env,
              LAYERSLIFT_PROFILE: profile,
              LAYERSLIFT_OUT_DIR: outDir,
            },
            stdio: 'pipe',
          });
          const mv3Dir = path.join(outDir, 'chrome-mv3');
          const files = await fs.readdir(mv3Dir, { recursive: true });
          const manifest = JSON.parse(
            await fs.readFile(path.join(mv3Dir, 'manifest.json'), 'utf8'),
          ) as { permissions?: string[]; icons?: Record<string, string> };
          let bundleText = '';
          for (const rel of files) {
            if (rel.endsWith('.js') || rel.endsWith('.html')) {
              bundleText +=
                `\n/* ${rel} */\n` + (await fs.readFile(path.join(mv3Dir, rel), 'utf8'));
            }
          }
          return { manifest, files, bundleText };
        }

        const reading = await buildAndCollectText('reading');
        const developer = await buildAndCollectText('developer');

        for (const build of [reading, developer]) {
          expect(build.manifest.icons).toEqual({
            '16': 'icon-16.png',
            '32': 'icon-32.png',
            '48': 'icon-48.png',
            '128': 'icon-128.png',
          });
          for (const sz of [16, 32, 48, 128]) {
            expect(build.files).toContain(`icon-${String(sz)}.png`);
          }
          expect(build.manifest.permissions).not.toContain('offscreen');
          expect(build.files).not.toContain('offscreen.html');
          expect(build.files).not.toContain('typing-test-content.js');
          expect(build.bundleText).not.toContain('Pomodoro Timer');
          expect(build.bundleText).not.toContain('Typing Speed Test');
          expect(build.bundleText).not.toContain('Simulated startup failure from dummy');
        }

        // Reading includes Quick Notes, Readability, Read Aloud, Translator, Reader; excludes Developer/All-only modules
        expect(reading.bundleText).toContain('Quick Notes');
        expect(reading.bundleText).toContain('Readability Analyzer');
        expect(reading.bundleText).toContain('Read Aloud');
        expect(reading.bundleText).toContain('Universal Translator');
        expect(reading.bundleText).toContain('Distraction-Free Reader');
        expect(reading.bundleText).toContain('Summarise, pull key points, explain simply');
        expect(reading.files).toContain('assistant-content.js');
        expect(reading.bundleText).not.toContain('Colour Picker');
        expect(reading.bundleText).not.toContain('Font Identifier');
        expect(reading.bundleText).not.toContain('JSON Formatter');
        expect(reading.bundleText).not.toContain('Website Tech Stack Detector');
        expect(reading.bundleText).not.toContain('QR Code Generator');
        expect(reading.files).not.toContain('qr-content.js');
        expect(reading.files).not.toContain('font-id-content.js');
        expect(reading.files).not.toContain('json-format-content.js');

        // Developer includes Colour Picker, Font Identifier, JSON Formatter, Website Tech Stack Detector; excludes Reading/All-only modules
        expect(developer.bundleText).toContain('Colour Picker');
        expect(developer.bundleText).toContain('Font Identifier');
        expect(developer.bundleText).toContain('JSON Formatter');
        expect(developer.bundleText).toContain('Website Tech Stack Detector');
        expect(developer.bundleText).not.toContain('Quick Notes');
        expect(developer.bundleText).not.toContain('Readability Analyzer');
        expect(developer.bundleText).not.toContain('Read Aloud');
        expect(developer.bundleText).not.toContain('Universal Translator');
        expect(developer.bundleText).not.toContain('Distraction-Free Reader');
        expect(developer.bundleText).not.toContain('Summarise, pull key points, explain simply');
        expect(developer.bundleText).not.toContain('QR Code Generator');
        expect(developer.files).not.toContain('qr-content.js');
        expect(developer.files).not.toContain('readability-content.js');
        expect(developer.files).not.toContain('read-aloud-content.js');
        expect(developer.files).not.toContain('translator-content.js');
        expect(developer.files).not.toContain('reader-content.js');
        expect(developer.files).not.toContain('assistant-content.js');
      } finally {
        await fs.rm(tmpOut, { recursive: true, force: true });
      }
    },
  );
});
