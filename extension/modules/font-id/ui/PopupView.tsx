import { useEffect, useState } from 'react';
import { injectModuleContentScript } from '../../../core/activeTab';
import { copyText } from '../../../core/clipboard';
import { subscribeModuleStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  formatFontCssDeclaration,
  formatPageFontsCopyText,
  type InspectedFontInfo,
  type PageFontSummary,
} from '../model';

const DEFAULT_INSPECTED: InspectedFontInfo = {
  fontStack: 'Inter, system-ui, sans-serif',
  likelyFamily: 'Inter',
  fontSize: '16px',
  fontWeight: '400',
  lineHeight: '24px',
  colourHex: '#2F2A24',
  tagName: 'body',
};

export default function FontIdentifierPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [inspected, setInspected] = useState<InspectedFontInfo | null>(null);
  const [pageFonts, setPageFonts] = useState<PageFontSummary | null>(null);
  const [pickingActive, setPickingActive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadLast = () => {
      void ctx.storage.get<InspectedFontInfo | null>('lastInspected', null).then((saved) => {
        if (!cancelled && saved) {
          setInspected(saved);
        }
      });
    };
    loadLast();
    if (activeTab.id !== undefined && !activeTab.isRestricted) {
      const tabId = activeTab.id;
      void injectModuleContentScript(tabId, activeTab.url, '/font-id-content.js').then((inj) => {
        if (!inj.ok || cancelled) return;
        void ctx.messaging
          .sendToTab(tabId, 'getPickState')
          .then((res) => {
            if (cancelled) return;
            const stateRes = res as { ok?: boolean; picking?: boolean } | undefined;
            if (stateRes?.ok) {
              setPickingActive(Boolean(stateRes.picking));
            }
          })
          .catch(() => undefined);
      });
    }
    const unsub = subscribeModuleStorage('font-id', () => {
      if (!cancelled) {
        loadLast();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [ctx, activeTab.id, activeTab.url, activeTab.isRestricted]);

  async function ensureInjected(): Promise<boolean> {
    const injected = await injectModuleContentScript(
      activeTab.id,
      activeTab.url,
      '/font-id-content.js',
    );
    if (!injected.ok) {
      setErrorMessage(injected.message ?? 'Page access is unavailable.');
      return false;
    }
    return true;
  }

  async function handleStartPick(): Promise<void> {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!(await ensureInjected()) || activeTab.id === undefined) return;

    const acquired = await ctx.locks.acquire('pick-mode', () => {
      setPickingActive(false);
    });
    if (!acquired) {
      setErrorMessage('Another pick tool is active.');
      return;
    }

    try {
      await ctx.messaging.sendToTab(activeTab.id, 'startPick');
      setPickingActive(true);
      setStatusMessage('Hover text on the page and click to lock. Press Esc to exit.');
    } catch (err) {
      ctx.locks.release('pick-mode');
      setErrorMessage(err instanceof Error ? err.message : 'Failed to start page font picker.');
    }
  }

  async function handleStopPick(): Promise<void> {
    if (activeTab.id !== undefined) {
      try {
        await ctx.messaging.sendToTab(activeTab.id, 'stopPick');
      } catch {
        // Tab closed or navigated cleanly
      }
    }
    ctx.locks.release('pick-mode');
    setPickingActive(false);
    setStatusMessage(null);
  }

  async function handleScanPage(): Promise<void> {
    setErrorMessage(null);
    setStatusMessage(null);
    setScanning(true);
    try {
      if (!(await ensureInjected()) || activeTab.id === undefined) {
        setScanning(false);
        return;
      }
      const res = (await ctx.messaging.sendToTab(activeTab.id, 'scanPage')) as
        | { ok?: boolean; summary?: PageFontSummary; inspectedSample?: InspectedFontInfo }
        | undefined;
      if (res?.ok && res.summary) {
        setPageFonts(res.summary);
        if (!inspected && res.inspectedSample) {
          setInspected(res.inspectedSample);
        }
      } else {
        setErrorMessage('Could not scan fonts on this page.');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Font scan failed.');
    } finally {
      setScanning(false);
    }
  }

  function showCopiedNotice(msg: string): void {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage(null);
    }, 1800);
  }

  const current = inspected ?? DEFAULT_INSPECTED;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '8px' }}>
        <Button
          variant="primary"
          style={{ flex: 1 }}
          onClick={() => {
            if (pickingActive) {
              void handleStopPick();
            } else {
              void handleStartPick();
            }
          }}
        >
          {pickingActive ? 'Stop picking' : 'Pick text on page'}
        </Button>
        <Button
          disabled={scanning}
          onClick={() => {
            void handleScanPage();
          }}
        >
          {scanning ? 'Scanning...' : 'Scan page'}
        </Button>
      </div>

      {errorMessage ? <Notice tone="danger">{errorMessage}</Notice> : null}
      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      <Card>
        <div
          style={{
            fontSize: '20px',
            fontWeight: 600,
            fontFamily: current.fontStack,
            color: current.colourHex,
            padding: '4px 0',
          }}
        >
          Aa Bb Cc 123
        </div>
        {!inspected ? (
          <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
            Sample preview — click Pick text on page or Scan page to inspect the active tab.
          </div>
        ) : null}
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ color: 'var(--ink-muted)' }}>Font stack</span>
            <span style={{ textAlign: 'right', wordBreak: 'break-word' }}>{current.fontStack}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ color: 'var(--ink-muted)' }}>Likely in use</span>
            <strong>{current.likelyFamily}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ color: 'var(--ink-muted)' }}>Size / weight</span>
            <span>
              {current.fontSize} / {current.fontWeight}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ color: 'var(--ink-muted)' }}>Line height</span>
            <span>{current.lineHeight}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ color: 'var(--ink-muted)' }}>Colour</span>
            <span style={{ fontFamily: 'var(--font-mono)' }}>{current.colourHex}</span>
          </div>
        </div>
      </Card>

      <div style={{ display: 'flex', gap: '8px' }}>
        <Button
          variant="primary"
          style={{ flex: 1 }}
          onClick={() => {
            void copyText(formatFontCssDeclaration(current)).then((ok) => {
              if (ok) showCopiedNotice('Copied CSS rules.');
            });
          }}
        >
          Copy CSS
        </Button>
        <Button
          onClick={() => {
            void copyText(current.likelyFamily).then((ok) => {
              if (ok) showCopiedNotice(`Copied ${current.likelyFamily}.`);
            });
          }}
        >
          Copy name
        </Button>
      </div>

      {pageFonts ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
            <strong>Fonts on this page</strong>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
              <span>{pageFonts.headings.join(', ') || 'None'}</span>
              <span style={{ color: 'var(--ink-muted)' }}>Headings</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
              <span>{pageFonts.body.join(', ') || 'None'}</span>
              <span style={{ color: 'var(--ink-muted)' }}>Body</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
              <span>{pageFonts.code.join(', ') || 'None'}</span>
              <span style={{ color: 'var(--ink-muted)' }}>Code</span>
            </div>
            <Button
              onClick={() => {
                void copyText(formatPageFontsCopyText(pageFonts)).then((ok) => {
                  if (ok) showCopiedNotice('Copied page font list.');
                });
              }}
            >
              Copy all
            </Button>
          </div>
        </Card>
      ) : null}

      <Notice>The rendered font can differ from the listed one if it failed to load.</Notice>
      <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)', textAlign: 'center' }}>
        Text inside images cannot be identified.
      </p>
    </div>
  );
}
