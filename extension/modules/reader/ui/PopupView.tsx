import { useEffect, useState } from 'react';
import { injectModuleContentScript, openModuleOverlayFromUi } from '../../../core/activeTab';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  DEFAULT_READER_SETTINGS,
  sanitizeReaderSettings,
  type ReaderLineWidth,
  type ReaderSettings,
} from '../model';

export default function ReaderPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const [noArticleFound, setNoArticleFound] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void ctx.storage.get<ReaderSettings>('settings', DEFAULT_READER_SETTINGS).then((saved) => {
      if (!cancelled && saved.rememberStyle) {
        setSettings(sanitizeReaderSettings(saved));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ctx]);

  function updateSettings(next: ReaderSettings): void {
    const clean = sanitizeReaderSettings(next);
    setSettings(clean);
    if (clean.rememberStyle) {
      void ctx.storage.set('settings', clean);
    } else {
      void ctx.storage.remove('settings');
    }
    if (activeTab.id !== undefined && !activeTab.isRestricted) {
      void ctx.messaging.sendToTab(activeTab.id, 'updateStyle', clean).catch(() => undefined);
    }
  }

  async function openReader(useSelection: boolean): Promise<void> {
    setErrorMessage(null);
    setStatusMessage(null);
    setNoArticleFound(false);

    const injected = await injectModuleContentScript(
      activeTab.id,
      activeTab.url,
      '/reader-content.js',
    );
    if (!injected.ok || activeTab.id === undefined) {
      setErrorMessage(injected.message ?? 'Page access is unavailable.');
      return;
    }

    try {
      const res = (await ctx.messaging.sendToTab(activeTab.id, 'extractArticle', {
        useSelection,
        settings,
      })) as { ok?: boolean; empty?: boolean; payload?: unknown; message?: string } | undefined;

      if (res?.empty) {
        setNoArticleFound(true);
        return;
      }
      if (!res?.ok || !res.payload) {
        setErrorMessage(res?.message ?? 'Could not open reader view.');
        return;
      }
      const opened = await openModuleOverlayFromUi(
        activeTab.id,
        'reader',
        JSON.stringify(res.payload),
      );
      if (!opened.ok) {
        setErrorMessage(opened.error ?? 'Could not open reader view.');
        return;
      }
      setStatusMessage('Reader view opened on the active tab.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to open reader view.');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <Button
        variant="primary"
        onClick={() => {
          void openReader(false);
        }}
      >
        Open reader view
      </Button>

      {errorMessage ? <Notice tone="danger">{errorMessage}</Notice> : null}
      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      {noArticleFound ? (
        <Card>
          <div
            style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '8px' }}
          >
            <strong>No article found</strong>
            <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              This page has no main text to show.
            </span>
            <Button
              onClick={() => {
                void openReader(true);
              }}
            >
              Use selected text
            </Button>
          </div>
        </Card>
      ) : null}

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
              Text size
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Button
                aria-label="Decrease text size"
                onClick={() => {
                  updateSettings({ ...settings, fontSizePx: settings.fontSizePx - 2 });
                }}
              >
                A&minus;
              </Button>
              <strong style={{ minWidth: '48px', textAlign: 'center' }}>
                {settings.fontSizePx} px
              </strong>
              <Button
                aria-label="Increase text size"
                onClick={() => {
                  updateSettings({ ...settings, fontSizePx: settings.fontSizePx + 2 });
                }}
              >
                A+
              </Button>
            </div>
          </div>

          <div>
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
              Line width
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              {(['narrow', 'medium', 'wide'] as readonly ReaderLineWidth[]).map((w) => (
                <Button
                  key={w}
                  variant={settings.lineWidth === w ? 'primary' : 'default'}
                  aria-pressed={settings.lineWidth === w}
                  style={{ flex: 1, textTransform: 'capitalize' }}
                  onClick={() => {
                    updateSettings({ ...settings, lineWidth: w });
                  }}
                >
                  {w}
                </Button>
              ))}
            </div>
          </div>

          <label
            htmlFor="reader-keep-images"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
          >
            <input
              id="reader-keep-images"
              type="checkbox"
              checked={settings.keepImages}
              onChange={(e) => {
                updateSettings({ ...settings, keepImages: e.target.checked });
              }}
            />
            <span>Keep images</span>
          </label>

          <label
            htmlFor="reader-keep-links"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
          >
            <input
              id="reader-keep-links"
              type="checkbox"
              checked={settings.keepLinks}
              onChange={(e) => {
                updateSettings({ ...settings, keepLinks: e.target.checked });
              }}
            />
            <span>Keep links</span>
          </label>

          <label
            htmlFor="reader-remember-style"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
          >
            <input
              id="reader-remember-style"
              type="checkbox"
              checked={settings.rememberStyle}
              onChange={(e) => {
                updateSettings({ ...settings, rememberStyle: e.target.checked });
              }}
            />
            <span>Remember my style</span>
          </label>
        </div>
      </Card>

      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
        Esc closes reader view. The original page stays untouched underneath.
      </div>
    </div>
  );
}
