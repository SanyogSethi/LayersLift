import { useEffect, useState } from 'react';
import { injectModuleContentScript } from '../../../core/activeTab';
import { getAvailableTtsVoices, type TtsVoiceInfo } from '../../../core/speech';
import { createModuleSessionStorage, subscribeModuleStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  computeReadAloudProgressPercent,
  createInitialReadAloudState,
  DEFAULT_READ_ALOUD_SETTINGS,
  sanitizeReadAloudSettings,
  splitReadableSentences,
  type ReadAloudSessionState,
  type ReadAloudSettings,
} from '../model';

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

export default function ReadAloudPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [session, setSession] = useState<ReadAloudSessionState>(() =>
    createInitialReadAloudState(),
  );
  const [settings, setSettings] = useState<ReadAloudSettings>(DEFAULT_READ_ALOUD_SETTINGS);
  const [scopeOverride, setScopeOverride] = useState<'page' | 'selection' | null>(null);
  const [voices, setVoices] = useState<TtsVoiceInfo[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const scope =
    scopeOverride ??
    (session.status === 'playing' || session.status === 'paused' ? session.scope : 'page');

  useEffect(() => {
    let cancelled = false;
    const sessionStorage = createModuleSessionStorage('read-aloud');
    const syncState = () => {
      void Promise.all([
        sessionStorage.get<ReadAloudSessionState>('session', createInitialReadAloudState()),
        ctx.storage.get<ReadAloudSettings>('settings', DEFAULT_READ_ALOUD_SETTINGS),
        ctx.messaging.sendToBackground('getState') as Promise<
          { ok?: boolean; state?: ReadAloudSessionState } | undefined
        >,
      ]).then(([savedSession, savedSettings, bgRes]) => {
        if (cancelled) return;
        setSession(bgRes?.state ?? savedSession);
        setSettings(sanitizeReadAloudSettings(savedSettings));
      });
    };
    syncState();
    void getAvailableTtsVoices().then((list) => {
      if (!cancelled) {
        setVoices(list);
      }
    });
    const unsub = subscribeModuleStorage('read-aloud', () => {
      if (!cancelled) {
        syncState();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [ctx]);

  async function sendCmd(
    action: string,
    payload?: unknown,
  ): Promise<{ ok?: boolean; error?: string }> {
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
          const rMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
          setLocalError(rMsg);
          return { ok: false, error: rMsg };
        }
      } else {
        setLocalError(msg);
        return { ok: false, error: msg };
      }
    }
    if (res?.state) {
      setSession(res.state);
    }
    if (res?.ok === false && res.error) {
      setLocalError(res.error);
    }
    return res ?? {};
  }

  async function handlePlayOrResume(): Promise<void> {
    setLocalError(null);
    if (session.status === 'playing') {
      await sendCmd('pause');
      return;
    }
    if (session.status === 'paused' && session.sentences.length > 0 && scopeOverride === null) {
      await sendCmd('resume');
      return;
    }

    const injected = await injectModuleContentScript(
      activeTab.id,
      activeTab.url,
      '/read-aloud-content.js',
    );
    if (!injected.ok || activeTab.id === undefined) {
      setLocalError(injected.message ?? 'Page access is unavailable.');
      return;
    }

    try {
      const res = (await ctx.messaging.sendToTab(activeTab.id, 'extractText', {
        scope,
        readImageAlts: settings.readImageAlts,
      })) as { ok?: boolean; text?: string } | undefined;
      const sentences = splitReadableSentences(res?.text ?? '');
      if (sentences.length === 0) {
        setLocalError('No readable text on this page.');
        return;
      }
      setScopeOverride(null);
      await sendCmd('start', {
        tabId: activeTab.id,
        scope,
        sentences,
        startIndex: 0,
        settings,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not extract readable text.');
    }
  }

  function updateSettings(next: ReadAloudSettings): void {
    const clean = sanitizeReadAloudSettings(next);
    setSettings(clean);
    void sendCmd('updateSettings', clean);
  }

  const total = session.sentences.length;
  const currentNum = total > 0 ? Math.min(total, session.currentIndex + 1) : 0;
  const pct = computeReadAloudProgressPercent(session.currentIndex, total);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '8px' }}>
        <Button
          variant={scope === 'page' ? 'primary' : 'default'}
          aria-pressed={scope === 'page'}
          style={{ flex: 1 }}
          onClick={() => {
            setScopeOverride('page');
          }}
        >
          Whole page
        </Button>
        <Button
          variant={scope === 'selection' ? 'primary' : 'default'}
          aria-pressed={scope === 'selection'}
          style={{ flex: 1 }}
          onClick={() => {
            setScopeOverride('selection');
          }}
        >
          Selection
        </Button>
      </div>

      {localError || session.errorMessage ? (
        <Notice tone="danger">{localError ?? session.errorMessage}</Notice>
      ) : null}
      {session.statusMessage ? <Notice>{session.statusMessage}</Notice> : null}

      <div style={{ display: 'flex', gap: '6px' }}>
        <Button
          disabled={total === 0 || session.currentIndex <= 0}
          onClick={() => {
            void sendCmd('step', { delta: -1 });
          }}
        >
          Previous
        </Button>
        <Button
          variant="primary"
          style={{ flex: 1 }}
          onClick={() => {
            void handlePlayOrResume();
          }}
        >
          {session.status === 'playing' ? 'Pause' : session.status === 'paused' ? 'Resume' : 'Play'}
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

      <Card>
        <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
          {total > 0 ? `Sentence ${String(currentNum)} of ${String(total)}` : 'Ready to read'}
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          style={{
            width: '100%',
            height: '8px',
            borderRadius: '999px',
            background: 'var(--beige)',
            overflow: 'hidden',
          }}
        >
          <div style={{ width: `${String(pct)}%`, height: '100%', background: 'var(--sage)' }} />
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label htmlFor="ra-voice">Voice</label>
            <select
              id="ra-voice"
              className="ll-input"
              style={{ width: '160px' }}
              value={settings.voiceName}
              onChange={(e) => {
                updateSettings({ ...settings, voiceName: e.target.value });
              }}
            >
              <option value="">System voice</option>
              {voices.map((v) => (
                <option key={v.voiceName} value={v.voiceName}>
                  {v.voiceName}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label htmlFor="ra-speed">Speed</label>
            <select
              id="ra-speed"
              className="ll-input"
              style={{ width: '160px' }}
              value={String(settings.rate)}
              onChange={(e) => {
                updateSettings({ ...settings, rate: Number.parseFloat(e.target.value) || 1.0 });
              }}
            >
              {SPEED_OPTIONS.map((r) => (
                <option key={r} value={String(r)}>
                  {String(r)}×
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
          Right-click a selection to read only that.
        </span>
        <Button
          onClick={() => {
            setShowSettings((v) => !v);
          }}
        >
          {showSettings ? 'Hide options' : 'Options'}
        </Button>
      </div>

      {showSettings ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label
              htmlFor="ra-highlight"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="ra-highlight"
                type="checkbox"
                checked={settings.highlightSentence}
                onChange={(e) => {
                  updateSettings({ ...settings, highlightSentence: e.target.checked });
                }}
              />
              <span>Highlight current sentence</span>
            </label>
            <label
              htmlFor="ra-scroll"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="ra-scroll"
                type="checkbox"
                checked={settings.scrollWithVoice}
                onChange={(e) => {
                  updateSettings({ ...settings, scrollWithVoice: e.target.checked });
                }}
              />
              <span>Scroll with the voice</span>
            </label>
            <label
              htmlFor="ra-alts"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="ra-alts"
                type="checkbox"
                checked={settings.readImageAlts}
                onChange={(e) => {
                  updateSettings({ ...settings, readImageAlts: e.target.checked });
                }}
              />
              <span>Read image descriptions</span>
            </label>
            <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              Uses voices available to your browser.
            </span>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
