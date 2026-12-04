import { useEffect, useRef, useState } from 'react';
import {
  closeOverlayFrame,
  requestOverlayFrameSession,
  setTypingTestRunningRemote,
} from '../../../core/messaging';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  applyTypingInput,
  computeTypingStats,
  createTypingSession,
  evaluateSelectionLength,
  type SelectionEvaluation,
  type TypingSessionState,
} from '../model';

export default function TypingTestOverlayView({ ctx }: ModuleUiProps) {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [evalState, setEvalState] = useState<SelectionEvaluation | null>(null);
  const [session, setSession] = useState<TypingSessionState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const useFirstBtnRef = useRef<HTMLButtonElement | null>(null);
  const restartBtnRef = useRef<HTMLButtonElement | null>(null);
  const loadingContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    loadingContainerRef.current?.focus();
    let cancelled = false;
    void requestOverlayFrameSession(ctx.moduleId)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setErrorMsg(res.error ?? 'Failed to load selected text.');
          setLoading(false);
          return;
        }
        const evaluated = evaluateSelectionLength(res.selectionText ?? '');
        setEvalState(evaluated);
        if (evaluated.status === 'ready') {
          setSession(createTypingSession(evaluated.text));
          void setTypingTestRunningRemote(ctx.moduleId, true).catch(() => undefined);
        }
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      void setTypingTestRunningRemote(ctx.moduleId, false).catch(() => undefined);
    };
  }, [ctx.moduleId]);

  const startedAtMs = session?.startedAtMs ?? null;
  const endedAtMs = session?.endedAtMs ?? null;

  // Keep focus inside the iframe across every screen (error, too_short, too_long, typing, results)
  useEffect(() => {
    if (loading) {
      return;
    }
    if (errorMsg || evalState?.status === 'too_short') {
      closeBtnRef.current?.focus();
      return;
    }
    if (evalState?.status === 'too_long' && !session) {
      useFirstBtnRef.current?.focus();
      return;
    }
    if (session && endedAtMs === null) {
      inputRef.current?.focus();
      return;
    }
    if (session && endedAtMs !== null) {
      restartBtnRef.current?.focus();
    }
  }, [loading, errorMsg, evalState, session, endedAtMs]);

  useEffect(() => {
    if (startedAtMs === null || endedAtMs !== null) {
      return;
    }
    const id = setInterval(() => {
      setNow(Date.now());
    }, 200);
    return () => {
      clearInterval(id);
    };
  }, [startedAtMs, endedAtMs]);

  useEffect(() => {
    if (!session || session.endedAtMs === null) {
      return;
    }
    void setTypingTestRunningRemote(ctx.moduleId, false).catch(() => undefined);
    const finalStats = computeTypingStats(session, session.endedAtMs);
    void ctx.storage.set('lastResult', {
      netWpm: finalStats.netWpm,
      rawWpm: finalStats.rawWpm,
      accuracy: finalStats.accuracy,
      finishedAt: session.endedAtMs,
    });
  }, [ctx, session]);

  function handleClose(): void {
    void setTypingTestRunningRemote(ctx.moduleId, false)
      .catch(() => undefined)
      .finally(() => {
        void closeOverlayFrame(ctx.moduleId);
      });
  }

  if (loading) {
    return (
      <div ref={loadingContainerRef} tabIndex={-1} style={{ padding: '12px', outline: 'none' }}>
        <p style={{ margin: 0 }}>Preparing typing test...</p>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <Notice tone="danger">{errorMsg}</Notice>
        <button ref={closeBtnRef} type="button" className="ll-btn" onClick={handleClose}>
          Close
        </button>
      </div>
    );
  }

  if (evalState?.status === 'too_short') {
    return (
      <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <Notice>Select at least 20 characters to start a test.</Notice>
        <div>
          <button ref={closeBtnRef} type="button" className="ll-btn" onClick={handleClose}>
            Close
          </button>
        </div>
      </div>
    );
  }

  if (evalState?.status === 'too_long' && !session) {
    return (
      <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <Notice>Selection is over 1,000 characters ({evalState.originalLength} characters).</Notice>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            ref={useFirstBtnRef}
            type="button"
            className="ll-btn ll-btn-primary"
            onClick={() => {
              setSession(createTypingSession(evalState.truncated));
              void setTypingTestRunningRemote(ctx.moduleId, true).catch(() => undefined);
            }}
          >
            Use first 1,000
          </button>
          <Button onClick={handleClose}>Cancel</Button>
        </div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  const stats = computeTypingStats(session, now);
  const finished = session.endedAtMs !== null;

  return (
    <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: '15px' }}>Typing test · selected text</strong>
        <Button aria-label="Close typing test" onClick={handleClose}>
          ×
        </Button>
      </div>

      <div
        style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '8px' }}
      >
        <Card>
          <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>Net WPM</div>
          <strong className="ll-mono" style={{ fontSize: '18px' }}>
            {stats.netWpm}
          </strong>
        </Card>
        <Card>
          <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>Accuracy</div>
          <strong className="ll-mono" style={{ fontSize: '18px' }}>
            {stats.accuracy === null ? '-' : `${String(stats.accuracy)}%`}
          </strong>
        </Card>
        <Card>
          <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>Time</div>
          <strong className="ll-mono" style={{ fontSize: '18px' }}>
            {stats.timeFormatted}
          </strong>
        </Card>
        <Card>
          <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>Errors</div>
          <strong className="ll-mono" style={{ fontSize: '18px' }}>
            {stats.errorKeystrokes}
          </strong>
        </Card>
      </div>

      {finished ? (
        <Card>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: '6px 12px',
              fontSize: '13px',
            }}
          >
            <div>
              Raw WPM: <strong className="ll-mono">{stats.rawWpm}</strong>
            </div>
            <div>
              Characters: <strong className="ll-mono">{stats.characters}</strong>
            </div>
            <div>
              Correct characters: <strong className="ll-mono">{stats.correctCharacters}</strong>
            </div>
            <div>
              Uncorrected errors: <strong className="ll-mono">{stats.uncorrectedErrors}</strong>
            </div>
            <div>
              Keystrokes: <strong className="ll-mono">{stats.totalKeystrokes}</strong>
            </div>
            <div>
              Most missed:{' '}
              <strong className="ll-mono">
                {stats.topMissedKeys.length === 0
                  ? 'None'
                  : stats.topMissedKeys.map((m) => `${m.key}(${String(m.count)})`).join(', ')}
              </strong>
            </div>
          </div>
        </Card>
      ) : (
        <>
          <div
            className="ll-mono"
            style={{
              maxHeight: '96px',
              overflowY: 'auto',
              padding: '8px 10px',
              borderRadius: '8px',
              background: 'var(--paper)',
              border: '1px solid var(--tan)',
              lineHeight: 1.55,
              fontSize: '13px',
              wordBreak: 'break-word',
            }}
          >
            {Array.from(session.targetText).map((ch, idx) => {
              const typed = session.typedText[idx];
              let style: Record<string, string> = {};
              if (typed !== undefined) {
                style =
                  typed === ch
                    ? { color: 'var(--sage-text)', fontWeight: '600' }
                    : {
                        color: 'var(--danger)',
                        background: '#f9ebe8',
                        textDecoration: 'underline',
                      };
              } else if (idx === session.typedText.length) {
                style = { background: 'var(--beige)', borderRadius: '2px' };
              }
              return (
                <span key={idx} style={style}>
                  {ch}
                </span>
              );
            })}
          </div>

          <label htmlFor="typing-test-input" className="ll-sr-only">
            Type the passage shown above
          </label>
          <input
            ref={inputRef}
            id="typing-test-input"
            className="ll-input ll-mono"
            type="text"
            autoFocus
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="Start typing. The timer starts on your first key."
            value={session.typedText}
            onPaste={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
            }}
            onChange={(e) => {
              const t = Date.now();
              setNow(t);
              setSession((prev) => (prev ? applyTypingInput(prev, e.target.value, t) : prev));
            }}
          />

          <div
            aria-label={`Progress ${String(stats.progressPct)}%`}
            style={{
              height: '6px',
              borderRadius: '999px',
              background: 'var(--beige)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${String(stats.progressPct)}%`,
                height: '100%',
                background: 'var(--sage)',
              }}
            />
          </div>
        </>
      )}

      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          ref={restartBtnRef}
          type="button"
          className="ll-btn ll-btn-primary"
          onClick={() => {
            setSession(createTypingSession(session.targetText));
            setNow(Date.now());
            void setTypingTestRunningRemote(ctx.moduleId, true).catch(() => undefined);
            setTimeout(() => {
              inputRef.current?.focus();
            }, 0);
          }}
        >
          Restart
        </button>
        <Button onClick={handleClose}>Close (Esc)</Button>
      </div>
    </div>
  );
}
