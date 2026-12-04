import { useEffect, useMemo, useState } from 'react';
import { executeMainWorldScript } from '../../../core/activeTab';
import { copyText, triggerBlobDownload } from '../../../core/clipboard';
import { MISSING_ACTIVE_TAB_MESSAGE, RESTRICTED_PAGE_MESSAGE } from '../../../core/restricted';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  buildProbeConfig,
  DEFAULT_TECH_STACK_SETTINGS,
  detectTechStack,
  formatTechStackCopy,
  formatTechStackJson,
  groupDetectionsByCategory,
  pickScanForTab,
  sanitizePageProbe,
  sanitizeTechStackSettings,
  upsertTabScan,
  type TabTechScanMap,
  type TabTechScanRecord,
  type TechDetection,
  type TechStackSettings,
} from '../model';
import { collectPageSignalsInMainWorld, type RawTechProbeResult } from '../probe';

export default function TechStackPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [settings, setSettings] = useState<TechStackSettings>(DEFAULT_TECH_STACK_SETTINGS);
  const [activeRecord, setActiveRecord] = useState<TabTechScanRecord | null>(null);
  const [selectedTechId, setSelectedTechId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const canScan = activeTab.id !== undefined && !activeTab.isRestricted && Boolean(activeTab.url);

  useEffect(() => {
    let cancelled = false;

    void Promise.all([
      ctx.storage.get<TechStackSettings>('settings', DEFAULT_TECH_STACK_SETTINGS),
      ctx.storage.get<TabTechScanMap>('tabScans', {}),
    ]).then(([savedSettings, savedScans]) => {
      if (cancelled) return;
      setSelectedTechId(null);
      setErrorMessage(null);
      setStatusMessage(null);
      setSettings(sanitizeTechStackSettings(savedSettings));
      const matched = pickScanForTab(savedScans, activeTab.id, activeTab.url);
      setActiveRecord(matched);
    });

    return () => {
      cancelled = true;
    };
  }, [ctx, activeTab.id, activeTab.url]);

  const scanOutput = useMemo(() => {
    if (!activeRecord) return null;
    return detectTechStack(activeRecord.probe, { settings });
  }, [activeRecord, settings]);

  const groupedDetections = useMemo(() => {
    if (!scanOutput) return [];
    return groupDetectionsByCategory(scanOutput.detections);
  }, [scanOutput]);

  const selectedDetection: TechDetection | null = useMemo(() => {
    if (!scanOutput || !selectedTechId) return null;
    return scanOutput.detections.find((d) => d.id === selectedTechId) ?? null;
  }, [scanOutput, selectedTechId]);

  function updateSettings(next: TechStackSettings): void {
    const clean = sanitizeTechStackSettings(next);
    setSettings(clean);
    void ctx.storage.set('settings', clean);
  }

  async function handleScanPage(): Promise<void> {
    if (!canScan || activeTab.id === undefined || !activeTab.url) {
      setErrorMessage(
        activeTab.isRestricted ? RESTRICTED_PAGE_MESSAGE : MISSING_ACTIVE_TAB_MESSAGE,
      );
      return;
    }

    setScanning(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setSelectedTechId(null);

    const probeConfig = buildProbeConfig();
    const res = await executeMainWorldScript<[typeof probeConfig], RawTechProbeResult>(
      activeTab.id,
      activeTab.url,
      collectPageSignalsInMainWorld,
      [probeConfig],
    );

    if (!res.ok) {
      setErrorMessage(res.message);
      setScanning(false);
      return;
    }

    const sanitizedProbe = sanitizePageProbe(res.result);
    const nextRecord: TabTechScanRecord = {
      tabId: activeTab.id,
      url: activeTab.url,
      scannedAt: Date.now(),
      probe: sanitizedProbe,
    };

    const existingScans = await ctx.storage.get<TabTechScanMap>('tabScans', {});
    const updatedMap = upsertTabScan(existingScans, nextRecord);
    await ctx.storage.set('tabScans', updatedMap);
    setActiveRecord(nextRecord);
    setScanning(false);
  }

  if (selectedDetection && scanOutput) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <Card>
          <div style={{ fontWeight: 700, fontSize: '15px', marginBottom: '4px' }}>
            {selectedDetection.name}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
            Confidence: <strong>{selectedDetection.confidence}</strong>
            {selectedDetection.version ? ` · Version: ${selectedDetection.version}` : ''}
          </div>
        </Card>

        <div style={{ fontSize: '13px', fontWeight: 600 }}>Why we think so</div>
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
            {selectedDetection.evidence.map((ev, idx) => (
              <div
                key={`${ev.kind}-${String(idx)}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: '8px',
                  alignItems: 'flex-start',
                  borderBottom:
                    idx < selectedDetection.evidence.length - 1 ? '1px solid var(--beige)' : '0',
                  paddingBottom: idx < selectedDetection.evidence.length - 1 ? '6px' : '0',
                }}
              >
                <span style={{ color: 'var(--ink-muted)', flexShrink: 0 }}>{ev.kind}</span>
                <span
                  className="ll-mono"
                  style={{
                    textAlign: 'right',
                    wordBreak: 'break-word',
                    color: 'var(--ink)',
                  }}
                >
                  {ev.detail}
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Notice>An on-click scan does not see server response headers.</Notice>

        <Button
          onClick={() => {
            setSelectedTechId(null);
          }}
        >
          Back to results
        </Button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <Button
        variant="primary"
        disabled={scanning || !canScan}
        onClick={() => {
          void handleScanPage();
        }}
      >
        {scanning ? 'Scanning page...' : 'Scan this page'}
      </Button>

      <Notice>Response headers are not checked during an on-click page scan.</Notice>

      {!canScan ? (
        <Card>
          <strong style={{ display: 'block', marginBottom: '4px' }}>
            This page cannot be scanned.
          </strong>
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
            {activeTab.isRestricted ? RESTRICTED_PAGE_MESSAGE : MISSING_ACTIVE_TAB_MESSAGE}
          </p>
        </Card>
      ) : null}

      {errorMessage ? <Notice tone="danger">{errorMessage}</Notice> : null}
      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      {canScan && !scanOutput && !errorMessage ? (
        <Card>
          <p
            style={{ margin: 0, fontSize: '13px', color: 'var(--ink-muted)', textAlign: 'center' }}
          >
            Click <strong>Scan this page</strong> to inspect technologies on the active tab.
          </p>
        </Card>
      ) : null}

      {scanOutput && scanOutput.detections.length === 0 ? (
        <Card>
          <strong style={{ display: 'block', textAlign: 'center', marginBottom: '4px' }}>
            Nothing recognised
          </strong>
          <p
            style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)', textAlign: 'center' }}
          >
            The site may hide its tools.
            {scanOutput.hiddenLowConfidenceCount > 0
              ? ` (${String(scanOutput.hiddenLowConfidenceCount)} low-confidence match hidden by settings.)`
              : ''}
          </p>
        </Card>
      ) : null}

      {scanOutput && scanOutput.detections.length > 0 ? (
        <>
          {groupedDetections.map((group) => (
            <div
              key={group.category}
              style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}
            >
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink-muted)' }}>
                {group.category}
              </div>
              <Card>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="ll-btn"
                      style={{
                        width: '100%',
                        justifyContent: 'space-between',
                        textAlign: 'left',
                        padding: '8px 10px',
                      }}
                      onClick={() => {
                        setSelectedTechId(item.id);
                      }}
                    >
                      <span style={{ fontWeight: 600 }}>
                        {item.name}
                        {item.version ? ` ${item.version}` : ''}
                      </span>
                      <span className="ll-badge">{item.confidence}</span>
                    </button>
                  ))}
                </div>
              </Card>
            </div>
          ))}

          <div style={{ display: 'flex', gap: '8px' }}>
            <Button
              style={{ flex: 1 }}
              onClick={() => {
                void copyText(formatTechStackCopy(scanOutput)).then((ok) => {
                  if (ok) setStatusMessage('Copied detected stack.');
                });
              }}
            >
              Copy list
            </Button>
            <Button
              style={{ flex: 1 }}
              onClick={() => {
                triggerBlobDownload(
                  'layerslift-tech-stack.json',
                  new Blob([formatTechStackJson(scanOutput, activeTab.url)], {
                    type: 'application/json',
                  }),
                );
                setStatusMessage('Exported JSON.');
              }}
            >
              Export JSON
            </Button>
          </div>
        </>
      ) : null}

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
              <span>Detection rules</span>
              <span style={{ color: 'var(--ink-muted)' }}>Bundled</span>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              {scanOutput?.rulesetLicense ?? 'MIT (LayersLift Original Ruleset)'}
            </div>
            <label
              htmlFor="tech-stack-show-low"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                minHeight: '44px',
                cursor: 'pointer',
              }}
            >
              <input
                id="tech-stack-show-low"
                type="checkbox"
                checked={settings.showLowConfidence}
                onChange={(e) => {
                  updateSettings({ showLowConfidence: e.target.checked });
                }}
              />
              <span>Show low-confidence results</span>
            </label>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
