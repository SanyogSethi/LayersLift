import { useEffect, useMemo, useState } from 'react';
import { triggerBlobDownload } from '../../../core/clipboard';
import { closeOverlayFrame, requestOverlayFrameSession } from '../../../core/messaging';
import { Button, Notice } from '../../../ui/components';
import {
  DEFAULT_QR_SETTINGS,
  formatQrOverlayLabel,
  generateQrCode,
  renderQrToPngBlob,
} from '../model';

export default function QrOverlayView() {
  const [targetText, setTargetText] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void requestOverlayFrameSession('qr').then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setErrorMsg('Failed to read QR target safely.');
      } else {
        setTargetText(res.selectionText ?? '');
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const outcome = useMemo(() => generateQrCode(targetText, DEFAULT_QR_SETTINGS), [targetText]);

  function close(): void {
    void closeOverlayFrame('qr');
  }

  async function handleDownload(): Promise<void> {
    if (!outcome.ok) return;
    try {
      const blob = await renderQrToPngBlob(outcome.qr, DEFAULT_QR_SETTINGS.sizePx);
      triggerBlobDownload('layerslift-qr.png', blob);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
    }
  }

  if (loading) {
    return (
      <div style={{ padding: '14px' }}>
        <p style={{ margin: 0 }}>Generating QR code...</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '14px' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
        <div
          style={{
            width: '128px',
            height: '128px',
            flexShrink: 0,
            borderRadius: '8px',
            border: '1px solid var(--tan)',
            background: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {outcome.ok ? (
            <svg
              role="img"
              aria-label="QR preview"
              viewBox={`0 0 ${String(outcome.qr.size)} ${String(outcome.qr.size)}`}
              width={116}
              height={116}
              style={{ shapeRendering: 'crispEdges' }}
            >
              <rect width={outcome.qr.size} height={outcome.qr.size} fill="#FFFFFF" />
              <path d={outcome.qr.svgPathData} fill="#111111" />
            </svg>
          ) : (
            <span style={{ fontSize: '12px', color: 'var(--ink-muted)', padding: '6px' }}>QR</span>
          )}
        </div>

        <div
          style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}
        >
          <strong
            style={{
              fontSize: '14px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={targetText}
          >
            {formatQrOverlayLabel(targetText)}
          </strong>

          {errorMsg ? (
            <Notice tone="danger">{errorMsg}</Notice>
          ) : !outcome.ok ? (
            <Notice>{outcome.message}</Notice>
          ) : null}

          <div style={{ display: 'flex', gap: '8px' }}>
            <Button
              variant="primary"
              disabled={!outcome.ok}
              onClick={() => {
                void handleDownload();
              }}
            >
              Download
            </Button>
            <Button onClick={close}>Close</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
