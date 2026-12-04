import { speakTtsUtterance, stopTtsSpeech } from '../../core/speech';
import { createModuleSessionStorage, type StorageBackend } from '../../core/storage';
import type { ModuleBackgroundHandlers, ModuleContext, ModuleStorageApi } from '../../core/types';
import {
  createInitialReadAloudState,
  DEFAULT_READ_ALOUD_SETTINGS,
  sanitizeReadAloudSettings,
  splitReadableSentences,
  type ReadAloudSessionState,
  type ReadAloudSettings,
} from './model';

let unsubscribeTabEvent: (() => void) | null = null;
let playbackGeneration = 0;
let sessionBackendOverride: StorageBackend | null = null;

export function getReadAloudSessionStorage(): ModuleStorageApi {
  return sessionBackendOverride
    ? createModuleSessionStorage('read-aloud', sessionBackendOverride)
    : createModuleSessionStorage('read-aloud');
}

export function setReadAloudSessionBackendForTest(backend: StorageBackend | null): void {
  sessionBackendOverride = backend;
}

export async function clearReadAloudSession(): Promise<void> {
  await getSession().remove('session');
}

export async function ensureReadAloudSessionInitialized(): Promise<void> {
  const sessionStorage = getSession();
  const existing = await sessionStorage.get<ReadAloudSessionState | null>('session', null);
  if (!existing) {
    await sessionStorage.set('session', createInitialReadAloudState());
  }
}

function getSession(): ModuleStorageApi {
  return getReadAloudSessionStorage();
}

async function readSessionState(): Promise<ReadAloudSessionState> {
  return getSession().get<ReadAloudSessionState>('session', createInitialReadAloudState());
}

async function writeSessionState(state: ReadAloudSessionState): Promise<void> {
  await getSession().set('session', state);
}

async function updateTabFollowAlong(
  ctx: ModuleContext,
  state: ReadAloudSessionState,
): Promise<void> {
  if (state.tabId === null) return;
  try {
    await ctx.messaging.sendToTab(state.tabId, 'syncFollowAlong', {
      status: state.status,
      sentence: state.sentences[state.currentIndex] ?? '',
      currentIndex: state.currentIndex,
      totalSentences: state.sentences.length,
      rate: state.settings.rate,
      highlight: state.settings.highlightSentence && state.status === 'playing',
      scroll: state.settings.scrollWithVoice,
    });
  } catch {
    // Tab may have closed or not had content script injected
  }
}

async function stopSession(
  ctx: ModuleContext,
  options?: {
    statusMessage?: string | null;
    errorMessage?: string | null;
    nextStatus?: 'idle' | 'stopped';
  },
): Promise<ReadAloudSessionState> {
  playbackGeneration += 1;
  stopTtsSpeech();
  ctx.locks.release('speech');

  const current = await readSessionState();
  const next: ReadAloudSessionState = {
    ...current,
    status: options?.nextStatus ?? 'idle',
    statusMessage: options?.statusMessage ?? null,
    errorMessage: options?.errorMessage ?? null,
  };
  await writeSessionState(next);
  if (current.tabId !== null) {
    try {
      await ctx.messaging.sendToTab(current.tabId, 'clearFollowAlong');
    } catch {
      // Ignore if tab is already gone
    }
  }
  return next;
}

async function speakSentenceAtIndex(
  ctx: ModuleContext,
  index: number,
  generation: number,
): Promise<void> {
  const session = await readSessionState();
  if (generation !== playbackGeneration || session.status !== 'playing') {
    return;
  }

  if (index < 0 || index >= session.sentences.length) {
    await stopSession(ctx, { statusMessage: 'Finished reading.', nextStatus: 'idle' });
    return;
  }

  const nextState: ReadAloudSessionState = {
    ...session,
    currentIndex: index,
    statusMessage: null,
    errorMessage: null,
  };
  await writeSessionState(nextState);
  await updateTabFollowAlong(ctx, nextState);

  const sentence = nextState.sentences[index] ?? '';
  await speakTtsUtterance(sentence, {
    rate: nextState.settings.rate,
    ...(nextState.settings.voiceName ? { voiceName: nextState.settings.voiceName } : {}),
    onEnd: () => {
      if (generation !== playbackGeneration) return;
      void speakSentenceAtIndex(ctx, index + 1, generation);
    },
    onError: (msg) => {
      if (generation !== playbackGeneration) return;
      const friendly = msg.toLowerCase().includes('voice')
        ? 'No installed voice for this language.'
        : msg;
      void stopSession(ctx, { errorMessage: friendly, nextStatus: 'stopped' });
    },
  });
}

async function startSpeakingSession(
  ctx: ModuleContext,
  params: {
    tabId: number | null;
    scope: 'page' | 'selection';
    sentences: string[];
    startIndex?: number;
    settings?: ReadAloudSettings;
  },
): Promise<{ ok: boolean; state: ReadAloudSessionState; error?: string }> {
  if (params.sentences.length === 0) {
    const emptyState: ReadAloudSessionState = {
      ...(await readSessionState()),
      status: 'idle',
      sentences: [],
      errorMessage: 'No readable text on this page.',
      statusMessage: null,
    };
    await writeSessionState(emptyState);
    return { ok: false, state: emptyState, error: 'No readable text on this page.' };
  }

  const acquired = await ctx.locks.acquire('speech', () => {
    void stopSession(ctx, { statusMessage: 'Stopped because another voice started.' });
  });
  if (!acquired) {
    const current = await readSessionState();
    return {
      ok: false,
      state: current,
      error: 'Another voice feature is currently using speech.',
    };
  }

  playbackGeneration += 1;
  const gen = playbackGeneration;
  stopTtsSpeech();

  const savedSettings =
    params.settings ??
    (await ctx.storage.get<ReadAloudSettings>('settings', DEFAULT_READ_ALOUD_SETTINGS));
  const settings = sanitizeReadAloudSettings(savedSettings);
  const startIndex = Math.max(0, Math.min(params.sentences.length - 1, params.startIndex ?? 0));

  const nextState: ReadAloudSessionState = {
    status: 'playing',
    tabId: params.tabId,
    scope: params.scope,
    sentences: params.sentences,
    currentIndex: startIndex,
    statusMessage: null,
    errorMessage: null,
    settings,
  };
  await writeSessionState(nextState);
  await speakSentenceAtIndex(ctx, startIndex, gen);
  return { ok: true, state: nextState };
}

export function attachReadAloudTabLifecycle(ctx: ModuleContext): void {
  unsubscribeTabEvent?.();
  unsubscribeTabEvent = ctx.events.on('tab:closedOrNavigated', async (payload) => {
    const p = payload as { tabId?: number; reason?: string } | undefined;
    if (typeof p?.tabId !== 'number') return;
    const session = await readSessionState();
    if (
      session.tabId === p.tabId &&
      (session.status === 'playing' || session.status === 'paused')
    ) {
      await stopSession(ctx, {
        statusMessage:
          p.reason === 'navigated' ? 'Page changed: reading stops.' : 'Tab closed: reading stops.',
        nextStatus: 'stopped',
      });
    }
  });
}

export function detachReadAloudLifecycle(ctx: ModuleContext): void {
  unsubscribeTabEvent?.();
  unsubscribeTabEvent = null;
  playbackGeneration += 1;
  stopTtsSpeech();
  ctx.locks.release('speech');
}

export const readAloudBackground: ModuleBackgroundHandlers = {
  async onContextMenuClick(ctx, info, tab) {
    if (info.menuItemId !== 'read-selection' || !info.selectionText) return;
    const sentences = splitReadableSentences(info.selectionText);
    await startSpeakingSession(ctx, {
      tabId: tab?.id ?? null,
      scope: 'selection',
      sentences,
    });
  },

  async onMessage(ctx, type, payload) {
    const current = await readSessionState();

    switch (type) {
      case 'getState': {
        return { ok: true, state: current };
      }
      case 'start': {
        const p = payload as {
          tabId?: number | null;
          scope?: 'page' | 'selection';
          sentences?: string[];
          startIndex?: number;
          settings?: ReadAloudSettings;
        };
        return startSpeakingSession(ctx, {
          tabId: typeof p.tabId === 'number' ? p.tabId : null,
          scope: p.scope === 'selection' ? 'selection' : 'page',
          sentences: Array.isArray(p.sentences) ? p.sentences : [],
          ...(p.startIndex !== undefined ? { startIndex: p.startIndex } : {}),
          ...(p.settings ? { settings: p.settings } : {}),
        });
      }
      case 'pause': {
        if (current.status === 'playing') {
          playbackGeneration += 1;
          stopTtsSpeech();
          ctx.locks.release('speech');
          const paused: ReadAloudSessionState = {
            ...current,
            status: 'paused',
            statusMessage: null,
            errorMessage: null,
          };
          await writeSessionState(paused);
          await updateTabFollowAlong(ctx, paused);
          return { ok: true, state: paused };
        }
        return { ok: true, state: current };
      }
      case 'resume': {
        if (current.status === 'paused' && current.sentences.length > 0) {
          const acquired = await ctx.locks.acquire('speech', () => {
            void stopSession(ctx, { statusMessage: 'Stopped because another voice started.' });
          });
          if (!acquired) {
            return {
              ok: false,
              state: current,
              error: 'Another voice feature is currently using speech.',
            };
          }
          playbackGeneration += 1;
          const gen = playbackGeneration;
          stopTtsSpeech();
          const playing: ReadAloudSessionState = {
            ...current,
            status: 'playing',
            statusMessage: null,
            errorMessage: null,
          };
          await writeSessionState(playing);
          await speakSentenceAtIndex(ctx, playing.currentIndex, gen);
          return { ok: true, state: playing };
        }
        return { ok: true, state: current };
      }
      case 'stop': {
        const stopped = await stopSession(ctx, { nextStatus: 'idle' });
        return { ok: true, state: stopped };
      }
      case 'step': {
        const p = payload as { delta?: number } | undefined;
        const delta = p?.delta === -1 ? -1 : 1;
        if (current.sentences.length === 0) {
          return { ok: true, state: current };
        }
        const nextIdx = Math.max(
          0,
          Math.min(current.sentences.length - 1, current.currentIndex + delta),
        );
        return startSpeakingSession(ctx, {
          tabId: current.tabId,
          scope: current.scope,
          sentences: current.sentences,
          startIndex: nextIdx,
          settings: current.settings,
        });
      }
      case 'updateSettings': {
        const clean = sanitizeReadAloudSettings(payload as Partial<ReadAloudSettings>);
        await ctx.storage.set('settings', clean);
        const updated: ReadAloudSessionState = { ...current, settings: clean };
        await writeSessionState(updated);
        if (updated.status === 'playing') {
          await startSpeakingSession(ctx, {
            tabId: updated.tabId,
            scope: updated.scope,
            sentences: updated.sentences,
            startIndex: updated.currentIndex,
            settings: clean,
          });
        }
        return { ok: true, state: updated };
      }
      default:
        return { ok: false, error: `Unknown read-aloud action: ${type}` };
    }
  },
};
