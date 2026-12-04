import { useEffect, useMemo, useState } from 'react';
import { triggerBlobDownload } from '../../../core/clipboard';
import { MISSING_ACTIVE_TAB_MESSAGE, RESTRICTED_PAGE_MESSAGE } from '../../../core/restricted';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  DEFAULT_QR_SETTINGS,
  generateQrCode,
  renderQrToPngBlob,
  sanitizeQrSettings,
  type QrEcc,
  type QrSettings,
} from '../model';

export default function QrPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [sourceTab, setSourceTab] = useState<'page' | 'custom'>('page');
  const [customText, setCustomText] = useState('');
  const [settings, setSettings] = useState<QrSettings>(DEFAULT_QR_SETTINGS);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void ctx.storage.get<QrSettings>('settings', DEFAULT_QR_SETTINGS).then((saved) => {
      if (!cancelled) {
        setSettings(sanitizeQrSettings(saved));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ctx]);

  const activeInput = useMemo(() => {
    if (sourceTab === 'page') {
      return activeTab.isRestricted ? '' : (activeTab.url ?? '');
    }
    return customText;
  }, [sourceTab, activeTab, customText]);

  const outcome = useMemo(() => generateQrCode(activeInput, settings), [activeInput, settings]);

  function updateSettings(next: QrSettings): void {
    const clean = sanitizeQrSettings(next);
    setSettings(clean);
    void ctx.storage.set('settings', clean);
  }

  async function handleDownloadPng(): Promise<void> {
    if (!outcome.ok) return;
    setErrorMsg(null);
    try {
      const blob = await renderQrToPngBlob(outcome.qr, settings.sizePx);
      triggerBlobDownload('layerslift-qr.png', blob);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export PNG.');
    }
  }

  function handleDownloadSvg(): void {
    if (!outcome.ok) return;
    triggerBlobDownload(
      'layerslift-qr.svg',
      new Blob([outcome.qr.svgMarkup], { type: 'image/svg+xml' }),
    );
  }

  async function handleCopyImage(): Promise<void> {
    if (!outcome.ok) return;
    setErrorMsg(null);
    try {
      const blob = await renderQrToPngBlob(outcome.qr, settings.sizePx);
      if (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard.write === 'function') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setStatusMessage('Copied PNG image to clipboard.');
        setTimeout(() => {
          setStatusMessage(null);
        }, 1800);
        return;
      }
      setErrorMsg('Image clipboard copy is unavailable in this window.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not copy QR image.');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '8px' }}>
        <Button
          variant={sourceTab === 'page' ? 'primary' : 'default'}
          aria-pressed={sourceTab === 'page'}
          style={{ flex: 1 }}
          onClick={() => {
            setSourceTab('page');
            setErrorMsg(null);
          }}
        >
          This page
        </Button>
        <Button
          variant={sourceTab === 'custom' ? 'primary' : 'default'}
          aria-pressed={sourceTab === 'custom'}
          style={{ flex: 1 }}
          onClick={() => {
            setSourceTab('custom');
            setErrorMsg(null);
          }}
        >
          Custom text
        </Button>
      </div>

      {sourceTab === 'page' && activeTab.isRestricted ? (
        <Notice>{RESTRICTED_PAGE_MESSAGE}</Notice>
      ) : sourceTab === 'page' && activeTab.url === undefined ? (
        <Notice>{MISSING_ACTIVE_TAB_MESSAGE}</Notice>
      ) : null}

      <div>
        <label htmlFor="qr-input" className="ll-sr-only">
          QR text or URL
        </label>
        <input
          id="qr-input"
          className="ll-input"
          type="text"
          readOnly={sourceTab === 'page'}
          placeholder="Enter text or a URL to make a code."
          value={activeInput}
          onChange={(e) => {
            setCustomText(e.target.value);
          }}
        />
      </div>

      {errorMsg ? <Notice tone="danger">{errorMsg}</Notice> : null}
      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      <Card>
        {outcome.ok ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '6px' }}>
            <svg
              role="img"
              aria-label="QR preview"
              viewBox={`0 0 ${String(outcome.qr.size)} ${String(outcome.qr.size)}`}
              width={184}
              height={184}
              style={{
                background: '#FFFFFF',
                borderRadius: '6px',
                border: '1px solid var(--beige)',
                shapeRendering: 'crispEdges',
              }}
            >
              <rect width={outcome.qr.size} height={outcome.qr.size} fill="#FFFFFF" />
              <path d={outcome.qr.svgPathData} fill="#111111" />
            </svg>
          </div>
        ) : (
          <div
            style={{
              textAlign: 'center',
              padding: '20px 8px',
              borderRadius: '8px',
              background: outcome.reason === 'too_long' ? 'var(--beige)' : 'transparent',
            }}
          >
            <p style={{ margin: 0, fontSize: '13px' }}>{outcome.message}</p>
          </div>
        )}
      </Card>

      <div style={{ display: 'flex', gap: '8px' }}>
        <Button
          variant="primary"
          disabled={!outcome.ok}
          style={{ flex: 1 }}
          onClick={() => {
            void handleDownloadPng();
          }}
        >
          Download PNG
        </Button>
        <Button disabled={!outcome.ok} onClick={handleDownloadSvg}>
          SVG
        </Button>
        <Button
          disabled={!outcome.ok}
          onClick={() => {
            void handleCopyImage();
          }}
        >
          Copy image
        </Button>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
          Made on your device. Nothing is sent out.
        </span>
        <Button
          onClick={() => {
            setShowSettings((v) => !v);
          }}
        >
          {showSettings ? 'Hide settings' : 'Settings'}
        </Button>
      </div>

      {showSettings ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="qr-size-px">Size (px)</label>
              <input
                id="qr-size-px"
                className="ll-input"
                type="number"
                min={128}
                max={2048}
                step={32}
                style={{ width: '96px' }}
                value={settings.sizePx}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  if (!Number.isNaN(parsed)) {
                    updateSettings({ ...settings, sizePx: parsed });
                  }
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="qr-ecc">Error correction</label>
              <select
                id="qr-ecc"
                className="ll-input"
                style={{ width: '132px' }}
                value={settings.ecc}
                onChange={(e) => {
                  updateSettings({ ...settings, ecc: e.target.value as QrEcc });
                }}
              >
                <option value="L">Low</option>
                <option value="M">Medium</option>
                <option value="Q">Quartile</option>
                <option value="H">High</option>
              </select>
            </div>

            <label
              htmlFor="qr-quiet-zone"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="qr-quiet-zone"
                type="checkbox"
                checked={settings.quietZone}
                onChange={(e) => {
                  updateSettings({ ...settings, quietZone: e.target.checked });
                }}
              />
              <span>Add quiet-zone margin</span>
            </label>

            <Button
              onClick={() => {
                setCustomText('');
                updateSettings(DEFAULT_QR_SETTINGS);
              }}
            >
              Reset
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
