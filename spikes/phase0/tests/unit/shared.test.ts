import { describe, expect, it, vi } from 'vitest';
import { CaptureQueue, scaleCropRect } from '../../src/shared/capture';
import { CleanupScope } from '../../src/shared/cleanup';
import { isBackgroundRequest } from '../../src/shared/messages';
import {
  completePendingPermissionGrants,
  pendingKeyForModule,
  reconcileModulePermissionState,
  requestModulePermission,
  type ChromePermissionsAdapter,
  type PermissionStorageAdapter,
} from '../../src/shared/permissions';
import { computeOverlayPosition } from '../../src/shared/rect';
import { isRestrictedUrl } from '../../src/shared/restricted';
import {
  computeDownloadPercent,
  formatErrorDetails,
  runDirectGestureTranslate,
} from '../../src/shared/translator';

describe('computeOverlayPosition', () => {
  it('places overlay below selection when space is available', () => {
    const pos = computeOverlayPosition(
      { left: 100, top: 80, width: 120, height: 24 },
      { width: 360, height: 220 },
      { width: 1280, height: 800 },
    );
    expect(pos).toEqual({ left: 100, top: 112, placement: 'below' });
  });

  it('flips above selection when near bottom of viewport', () => {
    const pos = computeOverlayPosition(
      { left: 100, top: 700, width: 120, height: 24 },
      { width: 360, height: 220 },
      { width: 1280, height: 800 },
    );
    expect(pos).toEqual({ left: 100, top: 472, placement: 'above' });
  });

  it('clamps horizontally and vertically within viewport margins', () => {
    const pos = computeOverlayPosition(
      { left: 1150, top: 2, width: 100, height: 20 },
      { width: 360, height: 220 },
      { width: 1280, height: 800 },
    );
    expect(pos).toEqual({ left: 912, top: 30, placement: 'below' });
  });
});

describe('CaptureQueue and scaleCropRect', () => {
  it('enforces minimum spacing between consecutive captures', async () => {
    let fakeNow = 1000;
    const sleeps: number[] = [];
    const queue = new CaptureQueue({
      minIntervalMs: 550,
      now: () => fakeNow,
      sleep: (ms) => {
        sleeps.push(ms);
        fakeNow += ms;
        return Promise.resolve();
      },
    });

    const timestamps: number[] = [];
    await Promise.all([
      queue.enqueue(() => {
        timestamps.push(fakeNow);
        return Promise.resolve('first');
      }),
      queue.enqueue(() => {
        timestamps.push(fakeNow);
        return Promise.resolve('second');
      }),
    ]);

    expect(sleeps).toEqual([550]);
    expect(timestamps).toEqual([1000, 1550]);
  });

  it('scales crop rectangles by devicePixelRatio', () => {
    expect(scaleCropRect({ x: 10, y: 20, width: 100, height: 50 }, 2)).toEqual({
      x: 20,
      y: 40,
      width: 200,
      height: 100,
    });
  });
});

describe('isRestrictedUrl', () => {
  it('identifies chrome internal pages and Web Store as restricted', () => {
    expect(isRestrictedUrl('chrome://settings')).toBe(true);
    expect(isRestrictedUrl('chrome-extension://abcdef/popup.html')).toBe(true);
    expect(isRestrictedUrl('https://chromewebstore.google.com/detail/foo')).toBe(true);
    expect(isRestrictedUrl('https://chrome.google.com/webstore/detail/foo')).toBe(true);
    expect(isRestrictedUrl('about:blank')).toBe(true);
    expect(isRestrictedUrl(undefined)).toBe(true);
  });

  it('allows normal http/https pages', () => {
    expect(isRestrictedUrl('https://example.com/article')).toBe(false);
    expect(isRestrictedUrl('http://127.0.0.1:3000/test')).toBe(false);
  });
});

describe('runtime message validators', () => {
  it('validates background requests and rejects invalid shapes', () => {
    expect(isBackgroundRequest({ type: 'SPIKE1_GET_STATE' })).toBe(true);
    expect(
      isBackgroundRequest({ type: 'SPIKE1_ENABLE_DYNAMIC_SCRIPT', origins: ['https://*/*'] }),
    ).toBe(true);
    expect(
      isBackgroundRequest({ type: 'SPIKE2_OPEN_FOR_TAB', tabId: 12, selectionText: 'hello' }),
    ).toBe(true);
    expect(isBackgroundRequest({ type: 'SPIKE2_FRAME_INIT' })).toBe(true);
    expect(isBackgroundRequest({ type: 'SPIKE2_FRAME_CLOSE' })).toBe(true);
    expect(isBackgroundRequest({ type: 'SPIKE1_ENABLE_DYNAMIC_SCRIPT', origins: [123] })).toBe(
      false,
    );
    expect(
      isBackgroundRequest({ type: 'SPIKE2_OPEN_FOR_TAB', tabId: 1.5, selectionText: 'a' }),
    ).toBe(false);
    expect(isBackgroundRequest({ type: 'UNKNOWN' })).toBe(false);
    expect(isBackgroundRequest(null)).toBe(false);
  });
});

describe('CleanupScope', () => {
  it('removes DOM nodes, aborts signal listeners, disconnects observers, and clears timers', () => {
    vi.useFakeTimers();
    try {
      const scope = new CleanupScope();
      const removeSpy = vi.fn();
      const fakeElement = { remove: removeSpy } as unknown as Element;
      const disconnectSpy = vi.fn();
      const tickSpy = vi.fn();
      const callbackSpy = vi.fn();
      const abortSpy = vi.fn();

      scope.trackNode(fakeElement);
      scope.trackObserver({ disconnect: disconnectSpy });
      scope.trackInterval(tickSpy, 50);
      scope.signal.addEventListener('abort', abortSpy);
      scope.onCleanup(callbackSpy);

      vi.advanceTimersByTime(120);
      expect(tickSpy).toHaveBeenCalledTimes(2);

      scope.dispose();
      expect(scope.isDisposed).toBe(true);
      expect(scope.signal.aborted).toBe(true);
      expect(abortSpy).toHaveBeenCalledTimes(1);
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
      expect(removeSpy).toHaveBeenCalledTimes(1);
      expect(callbackSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(500);
      expect(tickSpy).toHaveBeenCalledTimes(2);

      // Calling dispose twice is idempotent
      scope.dispose();
      expect(callbackSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('runDirectGestureTranslate', () => {
  it('calls Translator.create() synchronously before any await and reports progress', async () => {
    let createCalledSynchronously = false;
    const progressEvents: number[] = [];

    const mockMonitor = new EventTarget();
    const createSpy = vi.fn((opts: { monitor?: (m: EventTarget) => void }) => {
      createCalledSynchronously = true;
      opts.monitor?.(mockMonitor);
      const progressEvent = Object.assign(new Event('downloadprogress'), {
        loaded: 0.5,
        total: 1,
      });
      mockMonitor.dispatchEvent(progressEvent);
      return Promise.resolve({
        translate: (text: string) => Promise.resolve(`es:${text}`),
      });
    });

    (globalThis as unknown as { Translator?: unknown }).Translator = {
      availability: vi.fn(),
      create: createSpy,
    };

    try {
      const promise = runDirectGestureTranslate({
        sourceLanguage: 'en',
        targetLanguage: 'es',
        text: 'hello',
        onProgress(info) {
          progressEvents.push(info.percent);
        },
      });
      // Must have called Translator.create() synchronously on the click turn!
      expect(createCalledSynchronously).toBe(true);
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(progressEvents).toEqual([50]);

      await expect(promise).resolves.toEqual({
        translated: 'es:hello',
        sourceLanguage: 'en',
        targetLanguage: 'es',
      });
    } finally {
      delete (globalThis as unknown as { Translator?: unknown }).Translator;
    }
  });

  it('rejects with TimeoutError only after timeoutMs with no downloadprogress (resets on progress)', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const mockMonitor = new EventTarget();
    (globalThis as unknown as { Translator?: unknown }).Translator = {
      availability: vi.fn(),
      create: vi.fn((opts: { signal?: AbortSignal; monitor?: (m: EventTarget) => void }) => {
        opts.monitor?.(mockMonitor);
        opts.signal?.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise(() => {
          // Stalled after initial monitor setup unless resolved
        });
      }),
    };

    try {
      const progressPercents: number[] = [];
      const promise = runDirectGestureTranslate({
        sourceLanguage: 'en',
        targetLanguage: 'hi',
        text: 'hello',
        timeoutMs: 60_000,
        onProgress(info) {
          progressPercents.push(info.percent);
        },
      });
      const rejection = expect(promise).rejects.toMatchObject({
        name: 'TimeoutError',
      });

      // 40s passes, then downloadprogress arrives -> timer resets, must NOT abort yet!
      await vi.advanceTimersByTimeAsync(40_000);
      expect(aborted).toBe(false);
      mockMonitor.dispatchEvent(
        Object.assign(new Event('downloadprogress'), { loaded: 0.4, total: 1 }),
      );
      expect(progressPercents).toEqual([40]);

      // Another 40s passes (80s total, only 40s since last progress) -> still alive!
      await vi.advanceTimersByTimeAsync(40_000);
      expect(aborted).toBe(false);

      // Final 20s passes with no progress (60s idle since last event) -> TimeoutError!
      await vi.advanceTimersByTimeAsync(20_000);
      await rejection;
      expect(aborted).toBe(true);
    } finally {
      delete (globalThis as unknown as { Translator?: unknown }).Translator;
      vi.useRealTimers();
    }
  });

  it('formats error name/message and computes download percentages', () => {
    const err = new DOMException('Model unavailable', 'NotSupportedError');
    expect(formatErrorDetails(err)).toEqual({
      name: 'NotSupportedError',
      message: 'Model unavailable',
      formatted: 'NotSupportedError: Model unavailable',
    });
    expect(computeDownloadPercent(0.25, 1)).toBe(25);
    expect(computeDownloadPercent(50, 200)).toBe(25);
  });
});

function createMemoryStorage(): {
  store: Map<string, unknown>;
  adapter: PermissionStorageAdapter;
} {
  const store = new Map<string, unknown>();
  return {
    store,
    adapter: {
      getAll: () => Promise.resolve(Object.fromEntries(store.entries())),
      set: (items) => {
        for (const [k, v] of Object.entries(items)) {
          store.set(k, v);
        }
        return Promise.resolve();
      },
      remove: (keys) => {
        for (const k of keys) {
          store.delete(k);
        }
        return Promise.resolve();
      },
    },
  };
}

describe('PermissionService (popup teardown, onAdded, already-granted, expiry)', () => {
  it('completes enabling via onAdded when popup closes before request() resolves', async () => {
    const { store, adapter: storage } = createMemoryStorage();
    let requestCalledSynchronously = false;
    let grantedInChrome = false;
    const enabledModules: string[] = [];

    const chromePermissions: ChromePermissionsAdapter = {
      request: vi.fn(() => {
        requestCalledSynchronously = true;
        // Simulates popup closing before the promise resolves
        return new Promise<boolean>(() => {});
      }),
      contains: vi.fn(() => Promise.resolve(grantedInChrome)),
      remove: vi.fn(() => Promise.resolve(true)),
    };

    void requestModulePermission({
      moduleId: 'mod-site',
      origins: ['https://example.com/*'],
      now: () => 1000,
      id: 'req-1',
      storage,
      chromePermissions,
    });

    // request() must be invoked synchronously before any await
    expect(requestCalledSynchronously).toBe(true);
    await Promise.resolve();
    expect(store.has(pendingKeyForModule('mod-site'))).toBe(true);

    // Chrome grants permission and fires permissions.onAdded in the service worker
    grantedInChrome = true;
    const completed = await completePendingPermissionGrants({
      storage,
      chromePermissions,
      now: () => 2000,
      enableModule: (action) => {
        enabledModules.push(action.moduleId);
        return Promise.resolve();
      },
    });

    expect(completed.map((c) => c.moduleId)).toEqual(['mod-site']);
    expect(enabledModules).toEqual(['mod-site']);
    expect(store.has(pendingKeyForModule('mod-site'))).toBe(false);
  });

  it('completes enabling when permission was already granted and onAdded does not fire', async () => {
    const { store, adapter: storage } = createMemoryStorage();
    const enabledModules: string[] = [];

    const chromePermissions: ChromePermissionsAdapter = {
      request: vi.fn(() => Promise.resolve(true)),
      contains: vi.fn(() => Promise.resolve(true)),
      remove: vi.fn(() => Promise.resolve(true)),
    };

    const result = await requestModulePermission({
      moduleId: 'mod-already',
      origins: ['https://example.com/*'],
      now: () => 1000,
      id: 'req-2',
      storage,
      chromePermissions,
      onInContextSettled: async ({ action, granted }) => {
        if (granted) {
          await completePendingPermissionGrants({
            storage,
            chromePermissions,
            targetModuleId: action.moduleId,
            now: () => 1005,
            enableModule: (a) => {
              enabledModules.push(a.moduleId);
              return Promise.resolve();
            },
          });
        }
      },
    });

    expect(result.granted).toBe(true);
    expect(enabledModules).toEqual(['mod-already']);
    expect(store.has(pendingKeyForModule('mod-already'))).toBe(false);
  });

  it('expires denied pending requests and reports real contains() state on reopen', async () => {
    const { store, adapter: storage } = createMemoryStorage();
    const enabledModules: string[] = [];

    const chromePermissions: ChromePermissionsAdapter = {
      request: vi.fn(() => new Promise<boolean>(() => {})),
      contains: vi.fn(() => Promise.resolve(false)),
      remove: vi.fn(() => Promise.resolve(true)),
    };

    void requestModulePermission({
      moduleId: 'mod-denied',
      origins: ['https://example.com/*'],
      ttlMs: 5000,
      now: () => 1000,
      id: 'req-3',
      storage,
      chromePermissions,
    });
    await Promise.resolve();

    // Reopen 1s later while still pending and not granted
    const whileActive = await reconcileModulePermissionState({
      moduleId: 'mod-denied',
      origins: ['https://example.com/*'],
      storage,
      chromePermissions,
      now: () => 2000,
      enableModule: () => Promise.resolve(),
    });
    expect(whileActive).toMatchObject({
      granted: false,
      pendingActive: true,
      pendingExpired: false,
    });

    // Reopen 10s later -> expired and cleaned up, real contains() is false
    const afterExpiry = await reconcileModulePermissionState({
      moduleId: 'mod-denied',
      origins: ['https://example.com/*'],
      storage,
      chromePermissions,
      now: () => 11_000,
      enableModule: (a) => {
        enabledModules.push(a.moduleId);
        return Promise.resolve();
      },
    });
    expect(afterExpiry).toMatchObject({
      granted: false,
      pendingActive: false,
      pendingExpired: true,
      pendingAction: null,
    });
    expect(enabledModules).toEqual([]);
    expect(store.has(pendingKeyForModule('mod-denied'))).toBe(false);
  });
});
