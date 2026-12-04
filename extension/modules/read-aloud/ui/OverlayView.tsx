import { useEffect, useState } from 'react';
import { closeOverlayFrame, requestOverlayFrameSession } from '../../../core/messaging';
import { createModuleSessionStorage, subscribeModuleStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Notice } from '../../../ui/components';
import {
  computeReadAloudProgressPercent,
  createInitialReadAloudState,
  splitReadableSentences,
  type ReadAloudSessionState,
} from '../model';

export default function ReadAloudOverlayView({ ctx }: ModuleUiProps) {
  const [session, setSession] = useState<ReadAloudSessionState>(() =>
    createInitialReadAloudState(),
  );
  const [selectionFallback, setSelectionFallback] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const sessionStorage = createModuleSessionStorage('read-aloud');

    const syncFromController = (): void => {
      void Promise.all([
        sessionStorage.get<ReadAloudSessionState>('session', createInitialReadAloudState()),
        ctx.messaging.sendToBackground('getState') as Promise<
          { ok?: boolean; state?: ReadAloudSessionState } | undefined
        >,
      ]).then(([stored, res]) => {
        if (cancelled) return;
        const next = res?.state ?? stored;
        setSession(next);
        setLoading(false);
      });
    };

    void requestOverlayFrameSession('read-aloud').then((frameRes) => {
      if (cancelled) return;
      if (frameRes.ok && frameRes.selectionText) {
        setSelectionFallback(frameRes.selectionText);
      }
    });

    syncFromController();
    const unsub = subscribeModuleStorage('read-aloud', () => {
      if (!cancelled) {
        syncFromController();
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [ctx]);

  async function sendCmd(action: string, payload?: unknown): Promise<void> {
    setLocalError(null);
    let res: { ok?: boolean; state?: ReadAloudSessionState; error?: string } | undefined;
    try {
      res = (await ctx.messaging.sendToBackground(action, payload)) as
        { ok?: boolean; state?: ReadAloudSessionState; error?: string } | undefined;
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (/receiving end|message port closed|connection/i.test(msg)) {
        try {
          res = (await ctx.messaging.sendToBackground(action, payload)) as
            { ok?: boolean; state?: ReadAloudSessionState; error?: string } | undefined;
        } catch (retryErr) {
          setLocalError(retryErr instanceof Error ? retryErr.message : String(retryErr));
          return;
        }
      } else {
        setLocalError(msg);
        return;
      }
    }
    if (res?.state) {
      setSession(res.state);
    }
    if (res?.ok === false && res.error) {
      setLocalError(res.error);
    }
  }

  function handlePlayPauseResume(): void {
    if (session.status === 'playing') {
      void sendCmd('pause');
      return;
    }
    if (session.status === 'paused' && session.sentences.length > 0) {
      void sendCmd('resume');
      return;
    }
    const sentences =
      session.sentences.length > 0 ? session.sentences : splitReadableSentences(selectionFallback);
    if (sentences.length === 0) {
      setLocalError('No readable selection found.');
      return;
    }
    void sendCmd('start', {
      tabId: session.tabId,
      scope: 'selection',
      sentences,
      startIndex: 0,
      settings: session.settings,
    });
  }

  if (loading) {
    return (
      <div style={{ padding: '14px' }}>
        <p style={{ margin: 0 }}>Preparing Read Aloud...</p>
      </div>
    );
  }

  const total = session.sentences.length;
  const currentNum = total > 0 ? Math.min(total, session.currentIndex + 1) : 0;
  const pct = computeReadAloudProgressPercent(session.currentIndex, total);
  const currentSentence = session.sentences[session.currentIndex] ?? selectionFallback;
  const primaryLabel =
    session.status === 'playing' ? 'Pause' : session.status === 'paused' ? 'Resume' : 'Play';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: '14px' }}>
          {total > 0 ? `Sentence ${String(currentNum)} of ${String(total)}` : 'Read Aloud'}
        </strong>
        <Button
          onClick={() => {
            void closeOverlayFrame('read-aloud');
          }}
        >
          Close
        </Button>
      </div>

      {localError || session.errorMessage ? (
        <Notice tone="danger">{localError ?? session.errorMessage}</Notice>
      ) : null}
      {session.statusMessage ? <Notice>{session.statusMessage}</Notice> : null}

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        style={{
          width: '100%',
          height: '6px',
          borderRadius: '999px',
          background: 'var(--beige)',
          overflow: 'hidden',
        }}
      >
        <div style={{ width: `${String(pct)}%`, height: '100%', background: 'var(--sage)' }} />
      </div>

      {currentSentence ? (
        <div
          style={{
            fontSize: '12px',
            color: 'var(--ink-muted)',
            background: 'var(--paper)',
            padding: '8px',
            borderRadius: '8px',
            maxHeight: '54px',
            overflow: 'auto',
          }}
        >
          {currentSentence}
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: '6px' }}>
        <Button
          disabled={total === 0 || session.currentIndex <= 0}
          onClick={() => {
            void sendCmd('step', { delta: -1 });
          }}
        >
          Previous
        </Button>
        <Button variant="primary" style={{ flex: 1 }} onClick={handlePlayPauseResume}>
          {primaryLabel}
        </Button>
        <Button
          disabled={total === 0 || session.currentIndex >= total - 1}
          onClick={() => {
            void sendCmd('step', { delta: 1 });
          }}
        >
          Next
        </Button>
        <Button
          disabled={session.status === 'idle'}
          onClick={() => {
            void sendCmd('stop');
          }}
        >
          Stop
        </Button>
      </div>
    </div>
  );
}
