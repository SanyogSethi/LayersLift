import { describe, expect, it, vi } from 'vitest';
import { CoreEventBus } from '../../../core/events';
import type { StorageBackend } from '../../../core/storage';
import type { ModuleContext } from '../../../core/types';
import {
  attachReadAloudTabLifecycle,
  readAloudBackground,
  setReadAloudSessionBackendForTest,
} from '../background';
import {
  computeReadAloudProgressPercent,
  createInitialReadAloudState,
  splitReadableSentences,
  type ReadAloudSessionState,
} from '../model';

function createMemoryStorageBackend(): StorageBackend {
  const map = new Map<string, unknown>();
  return {
    get(keys) {
      if (keys === null) return Promise.resolve(Object.fromEntries(map.entries()));
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (map.has(k)) out[k] = map.get(k);
      }
      return Promise.resolve(out);
    },
    set(items) {
      for (const [k, v] of Object.entries(items)) map.set(k, v);
      return Promise.resolve();
    },
    remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) map.delete(k);
      return Promise.resolve();
    },
  };
}

function createTestContext(
  store: Map<string, unknown>,
  bus: CoreEventBus,
  lockState: { holder: string | null },
): ModuleContext {
  return {
    moduleId: 'read-aloud',
    storage: {
      get: <T>(key: string, fallback: T) => Promise.resolve((store.get(key) as T) ?? fallback),
      set: (key: string, value: unknown) => {
        store.set(key, value);
        return Promise.resolve();
      },
      remove: (key: string) => {
        store.delete(key);
        return Promise.resolve();
      },
      clearAll: () => {
        store.clear();
        return Promise.resolve();
      },
    },
    messaging: {
      sendToBackground: () => Promise.resolve(undefined),
      sendToTab: () => Promise.resolve(undefined),
    },
    events: bus,
    locks: {
      acquire: (res) => {
        if (res === 'speech' && lockState.holder && lockState.holder !== 'read-aloud') {
          return Promise.resolve(false);
        }
        lockState.holder = 'read-aloud';
        return Promise.resolve(true);
      },
      release: () => {
        lockState.holder = null;
      },
      isHeldByOther: () => lockState.holder !== null && lockState.holder !== 'read-aloud',
    },
    alarms: {
      create: () => Promise.resolve(),
      clear: () => Promise.resolve(true),
      clearAll: () => Promise.resolve(),
      get: () => Promise.resolve(undefined),
    },
    menus: { sync: () => Promise.resolve() },
    permissions: {
      hasGranted: () => Promise.resolve(true),
      requestFromGesture: () => Promise.resolve({ granted: true, pending: false }),
    },
    logError: () => undefined,
  };
}

describe('Read Aloud model and lifecycle', () => {
  it('splits sentences cleanly and tracks reading progress percentage', () => {
    const sentences = splitReadableSentences(
      'First clear sentence. Second question here? Third exclamation!\nNext paragraph line.',
    );
    expect(sentences).toEqual([
      'First clear sentence.',
      'Second question here?',
      'Third exclamation!',
      'Next paragraph line.',
    ]);
    expect(computeReadAloudProgressPercent(0, 4)).toBe(25);
    expect(computeReadAloudProgressPercent(3, 4)).toBe(100);
  });

  it('acquires shared speech lock and stops when the reading tab closes or navigates', async () => {
    const bus = new CoreEventBus();
    const store = new Map<string, unknown>();
    const sessionBackend = createMemoryStorageBackend();
    setReadAloudSessionBackendForTest(sessionBackend);
    const lockState = { holder: null as string | null };
    const stopCalls: number[] = [];

    (globalThis as unknown as { chrome?: unknown }).chrome = {
      tts: {
        speak: vi.fn().mockResolvedValue(undefined),
        stop: () => {
          stopCalls.push(1);
        },
        pause: vi.fn(),
        resume: vi.fn(),
      },
    };

    const ctx = createTestContext(store, bus, lockState);

    try {
      attachReadAloudTabLifecycle(ctx);

      await readAloudBackground.onMessage?.(
        ctx,
        'start',
        {
          tabId: 42,
          scope: 'page',
          sentences: ['Sentence one.', 'Sentence two.'],
        },
        { isExtensionPage: true },
      );
      expect(lockState.holder).toBe('read-aloud');
      const playingData = await sessionBackend.get('mod:read-aloud:session');
      expect((playingData['mod:read-aloud:session'] as ReadAloudSessionState).status).toBe(
        'playing',
      );

      // Navigating or closing tab 42 stops speech and releases speech lock immediately
      await bus.emit('tab:closedOrNavigated', { tabId: 42, reason: 'closed' });
      expect(lockState.holder).toBe(null);
      const afterData = await sessionBackend.get('mod:read-aloud:session');
      const after = afterData['mod:read-aloud:session'] as ReadAloudSessionState;
      expect(after.status).toBe('stopped');
      expect(after.statusMessage).toBe('Tab closed: reading stops.');
      expect(stopCalls.length).toBeGreaterThanOrEqual(1);
    } finally {
      setReadAloudSessionBackendForTest(null);
      delete (globalThis as unknown as { chrome?: unknown }).chrome;
    }
  });

  it('stops TTS cleanly on Pause and replays current sentence on Resume using persistent session storage across worker restart', async () => {
    const sessionBackend = createMemoryStorageBackend();
    setReadAloudSessionBackendForTest(sessionBackend);
    const speakMock = vi.fn().mockResolvedValue(undefined);
    const stopMock = vi.fn();
    const pauseMock = vi.fn();
    const resumeMock = vi.fn();

    (globalThis as unknown as { chrome?: unknown }).chrome = {
      tts: {
        speak: speakMock,
        stop: stopMock,
        pause: pauseMock,
        resume: resumeMock,
      },
    };

    const lockState = { holder: null as string | null };
    const ctx1 = createTestContext(new Map(), new CoreEventBus(), lockState);

    try {
      await readAloudBackground.onMessage?.(
        ctx1,
        'start',
        {
          tabId: 9,
          scope: 'selection',
          sentences: ['Sentence one.', 'Sentence two.', 'Sentence three.'],
        },
        { isExtensionPage: true },
      );
      await readAloudBackground.onMessage?.(ctx1, 'step', { delta: 1 }, { isExtensionPage: true });
      speakMock.mockClear();
      stopMock.mockClear();

      // Pause stops TTS, releases lock, and writes paused position into session storage
      await readAloudBackground.onMessage?.(ctx1, 'pause', undefined, { isExtensionPage: true });
      expect(stopMock).toHaveBeenCalledTimes(1);
      expect(pauseMock).not.toHaveBeenCalled();
      expect(lockState.holder).toBe(null);

      const pausedData = await sessionBackend.get('mod:read-aloud:session');
      const pausedState = pausedData['mod:read-aloud:session'] as ReadAloudSessionState;
      expect(pausedState.status).toBe('paused');
      expect(pausedState.currentIndex).toBe(1);

      // Simulate worker restart with fresh empty local storage & lock state, sharing only sessionBackend
      const freshLockState = { holder: null as string | null };
      const ctxAfterRestart = createTestContext(new Map(), new CoreEventBus(), freshLockState);

      const resumed = (await readAloudBackground.onMessage?.(ctxAfterRestart, 'resume', undefined, {
        isExtensionPage: true,
      })) as { ok: boolean; state: ReadAloudSessionState };

      expect(resumed.ok).toBe(true);
      expect(resumed.state.status).toBe('playing');
      expect(resumed.state.currentIndex).toBe(1);
      expect(freshLockState.holder).toBe('read-aloud');
      expect(resumeMock).not.toHaveBeenCalled();
      expect(speakMock).toHaveBeenCalledWith(
        'Sentence two.',
        expect.objectContaining({ rate: createInitialReadAloudState().settings.rate }),
      );
    } finally {
      setReadAloudSessionBackendForTest(null);
      delete (globalThis as unknown as { chrome?: unknown }).chrome;
    }
  });
});
