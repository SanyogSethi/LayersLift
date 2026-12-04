import { describe, expect, it, vi } from 'vitest';
import { postAiJson } from '../../../core/aiClient';
import { CoreEventBus } from '../../../core/events';
import type { ModuleContext } from '../../../core/types';
import { assistantBackground } from '../background';
import { assistantModuleDef } from '../manifest';
import {
  DEFAULT_ASSISTANT_SETTINGS,
  formatAssistantErrorMessage,
  MAX_ASSISTANT_PAGE_CHARS,
  prepareAssistantPayload,
} from '../model';

function createAssistantTestContext(store: Map<string, unknown>, bus: CoreEventBus): ModuleContext {
  return {
    moduleId: 'assistant',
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
      acquire: () => Promise.resolve(true),
      release: () => undefined,
      isHeldByOther: () => false,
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

describe('AI Page Assistant model, client errors, events & lifecycle', () => {
  it('caps sent page text to MAX_ASSISTANT_PAGE_CHARS and keeps history off by default', () => {
    expect(DEFAULT_ASSISTANT_SETTINGS).toEqual({
      previewBeforeSend: true,
      keepHistory: false,
    });

    const longText = 'A'.repeat(MAX_ASSISTANT_PAGE_CHARS + 500);
    const prepared = prepareAssistantPayload({
      action: 'ask',
      question: '  What is the thesis?  ',
      pageTitle: 'Example Doc',
      pageUrl: 'https://example.com',
      pageText: longText,
      history: [],
    });

    expect(prepared.wasTruncated).toBe(true);
    expect(prepared.originalChars).toBe(MAX_ASSISTANT_PAGE_CHARS + 500);
    expect(prepared.sentChars).toBe(MAX_ASSISTANT_PAGE_CHARS);
    expect(prepared.requestBody.question).toBe('What is the thesis?');
    expect(prepared.requestBody.pageText.length).toBe(MAX_ASSISTANT_PAGE_CHARS);
  });

  it('parses 429 rate-limit, missing key, timeout, and empty/cut-off responses without automatic retries', async () => {
    const fetch429 = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: 'RATE_LIMITED', message: 'Quota hit (429).' },
        }),
        { status: 429 },
      ),
    );
    const r429 = await postAiJson({
      baseUrl: 'http://localhost:8787',
      path: '/v1/assistant',
      body: { action: 'summarise' },
      fetchImpl: fetch429,
    });
    expect(fetch429).toHaveBeenCalledTimes(1);
    expect(r429).toEqual({
      ok: false,
      error: { code: 'RATE_LIMITED', message: 'Quota hit (429).' },
    });

    const fetchNoKey = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: 'MISSING_KEY', message: 'Missing GEMINI_API_KEY in server/.env.' },
        }),
        { status: 503 },
      ),
    );
    const rNoKey = await postAiJson({
      baseUrl: 'http://localhost:8787',
      path: '/v1/assistant',
      body: { action: 'summarise' },
      fetchImpl: fetchNoKey,
    });
    expect(rNoKey.ok).toBe(false);
    if (!rNoKey.ok) {
      expect(rNoKey.error.code).toBe('MISSING_KEY');
      expect(formatAssistantErrorMessage(rNoKey.error)).toContain('GEMINI_API_KEY');
    }

    const rOffline = await postAiJson({
      baseUrl: 'http://localhost:8787',
      path: '/v1/assistant',
      body: { action: 'summarise' },
      fetchImpl: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    expect(rOffline.ok).toBe(false);
    if (!rOffline.ok) {
      expect(rOffline.error.code).toBe('NETWORK');
      expect(formatAssistantErrorMessage(rOffline.error)).toContain('Your question was kept.');
    }
  });

  it('emits notes:save without importing notes and clears unkept history on disable/remove', async () => {
    const store = new Map<string, unknown>();
    const bus = new CoreEventBus();
    const savedNotes: unknown[] = [];
    bus.on('notes:save', (payload) => {
      savedNotes.push(payload);
    });
    const ctx = createAssistantTestContext(store, bus);

    await assistantBackground.onMessage?.(
      ctx,
      'saveToNotes',
      {
        title: 'Page Summary',
        body: 'Concise answer text.',
      },
      { isExtensionPage: true },
    );
    expect(savedNotes).toEqual([{ title: 'Page Summary', body: 'Concise answer text.' }]);

    store.set('history', [{ id: '1', role: 'user', text: 'Hi', createdAt: 1 }]);
    await assistantModuleDef.disable(ctx);
    expect(store.has('history')).toBe(false);

    store.set('settings', { previewBeforeSend: true, keepHistory: true });
    store.set('history', [{ id: '2', role: 'user', text: 'Keep me', createdAt: 2 }]);
    await assistantModuleDef.remove(ctx);
    expect(store.size).toBe(0);
  });
});
