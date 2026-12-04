import { useCallback, useEffect, useState } from 'react';
import { injectModuleContentScript } from '../../../core/activeTab';
import { copyText } from '../../../core/clipboard';
import { MISSING_ACTIVE_TAB_MESSAGE, RESTRICTED_PAGE_MESSAGE } from '../../../core/restricted';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice, Switch } from '../../../ui/components';
import {
  analyzeReadability,
  DEFAULT_READABILITY_SETTINGS,
  formatKeyDetailsCopy,
  formatReadabilityReport,
  sanitizeReadabilitySettings,
  type ArticleBlockInput,
  type KeyDetailsInput,
  type ReadabilityResult,
  type ReadabilitySettings,
} from '../model';

interface ExtractTabResponse {
  ok?: boolean;
  text?: string;
  title?: string;
  headings?: string[];
  blocks?: ArticleBlockInput[];
  longActive?: boolean;
  keyActive?: boolean;
}

export default function ReadabilityPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [scopeMode, setScopeMode] = useState<'page' | 'selection'>('page');
  const [settings, setSettings] = useState<ReadabilitySettings>(DEFAULT_READABILITY_SETTINGS);
  const [extractedText, setExtractedText] = useState<string>('');
  const [keyInput, setKeyInput] = useState<KeyDetailsInput | undefined>(undefined);
  const [result, setResult] = useState<ReadabilityResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [longHighlightOn, setLongHighlightOn] = useState(false);
  const [keyHighlightOn, setKeyHighlightOn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const runAnalysis = useCallback(
    async (nextScope: 'page' | 'selection', nextSettings: ReadabilitySettings): Promise<void> => {
      setLoading(true);
      setErrorMessage(null);
      setStatusMessage(null);

      const injected = await injectModuleContentScript(
        activeTab.id,
        activeTab.url,
        '/readability-content.js',
      );
      if (!injected.ok || activeTab.id === undefined) {
        setResult(null);
        setLongHighlightOn(false);
        setKeyHighlightOn(false);
        setErrorMessage(injected.message ?? 'Page access is unavailable.');
        setLoading(false);
        return;
      }

      try {
        const res = (await ctx.messaging.sendToTab(activeTab.id, 'extract', {
          scope: nextScope,
        })) as ExtractTabResponse | undefined;
        const text = res?.ok && typeof res.text === 'string' ? res.text : '';
        const nextKeyInput: KeyDetailsInput | undefined =
          nextScope === 'page' && Array.isArray(res?.blocks)
            ? {
                ...(typeof res.title === 'string' ? { pageTitle: res.title } : {}),
                ...(Array.isArray(res.headings) ? { headings: res.headings } : {}),
                blocks: res.blocks,
              }
            : undefined;
        setExtractedText(text);
        setKeyInput(nextKeyInput);
        setLongHighlightOn(Boolean(res?.longActive));
        setKeyHighlightOn(Boolean(res?.keyActive));
        setResult(analyzeReadability(text, nextSettings, nextKeyInput));
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to analyze page text.');
      } finally {
        setLoading(false);
      }
    },
    [activeTab.id, activeTab.url, ctx],
  );

  useEffect(() => {
    let cancelled = false;
    void ctx.storage
      .get<ReadabilitySettings>('settings', DEFAULT_READABILITY_SETTINGS)
      .then((saved) => {
        if (cancelled) return;
        const clean = sanitizeReadabilitySettings(saved);
        setSettings(clean);
        if (activeTab.id !== undefined && !activeTab.isRestricted) {
          void runAnalysis('page', clean);
        } else {
          setResult(null);
          setLongHighlightOn(false);
          setKeyHighlightOn(false);
          setErrorMessage(
            activeTab.isRestricted ? RESTRICTED_PAGE_MESSAGE : MISSING_ACTIVE_TAB_MESSAGE,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ctx, activeTab.id, activeTab.isRestricted, runAnalysis]);

  async function syncHighlights(
    nextLong: boolean,
    nextKey: boolean,
    nextResult: ReadabilityResult | null,
  ): Promise<void> {
    if (!nextResult?.ok || activeTab.id === undefined) return;
    setErrorMessage(null);
    const injected = await injectModuleContentScript(
      activeTab.id,
      activeTab.url,
      '/readability-content.js',
    );
    if (!injected.ok) {
      setErrorMessage(injected.message ?? 'Page access is unavailable.');
      return;
    }

    const res = (await ctx.messaging.sendToTab(activeTab.id, 'setHighlights', {
      longEnabled: nextLong,
      longSentences: nextResult.metrics.longSentences,
      keyEnabled: nextKey,
      keySentences: nextResult.metrics.keyDetails,
    })) as { ok?: boolean; longHighlighted?: number; keyHighlighted?: number } | undefined;

    if (!nextLong && !nextKey) {
      setStatusMessage('Cleared highlights.');
      return;
    }

    const parts: string[] = [];
    if (nextKey) {
      parts.push(`${String(res?.keyHighlighted ?? 0)} likely key details`);
    }
    if (nextLong) {
      parts.push(`${String(res?.longHighlighted ?? 0)} long sentences`);
    }
    setStatusMessage(`Highlighted ${parts.join(' and ')}.`);
  }

  function updateSettings(next: ReadabilitySettings): void {
    const clean = sanitizeReadabilitySettings(next);
    setSettings(clean);
    void ctx.storage.set('settings', clean);
    if (extractedText) {
      const updated = analyzeReadability(extractedText, clean, keyInput);
      setResult(updated);
      if (longHighlightOn || keyHighlightOn) {
        void syncHighlights(longHighlightOn, keyHighlightOn, updated);
      }
    }
  }

  async function handleClearHighlight(): Promise<void> {
    if (activeTab.id === undefined) return;
    const injected = await injectModuleContentScript(
      activeTab.id,
      activeTab.url,
      '/readability-content.js',
    );
    if (!injected.ok) return;
    await ctx.messaging.sendToTab(activeTab.id, 'clearHighlight');
    setLongHighlightOn(false);
    setKeyHighlightOn(false);
    setStatusMessage('Cleared highlights.');
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '8px' }}>
        <Button
          variant={scopeMode === 'page' ? 'primary' : 'default'}
          aria-pressed={scopeMode === 'page'}
          style={{ flex: 1 }}
          onClick={() => {
            setScopeMode('page');
            void runAnalysis('page', settings);
          }}
        >
          Whole page
        </Button>
        <Button
          variant={scopeMode === 'selection' ? 'primary' : 'default'}
          aria-pressed={scopeMode === 'selection'}
          style={{ flex: 1 }}
          onClick={() => {
            setScopeMode('selection');
            void runAnalysis('selection', settings);
          }}
        >
          Selection
        </Button>
      </div>

      <Notice>
        Scores and likely key details work on English text (100+ words) locally on device.
      </Notice>

      {loading ? (
        <Card>
          <p style={{ margin: 0 }}>Analyzing text...</p>
        </Card>
      ) : null}

      {errorMessage ? <Notice tone="danger">{errorMessage}</Notice> : null}
      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      {!loading && result && !result.ok ? (
        <Card>
          <p style={{ margin: 0, textAlign: 'center', fontSize: '13px' }}>{result.message}</p>
        </Card>
      ) : null}

      {!loading && result?.ok ? (
        <>
          <Card>
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              Flesch Reading Ease (0–100, higher is easier)
            </div>
            <div style={{ fontSize: '26px', fontWeight: 700, margin: '4px 0 8px' }}>
              {result.metrics.fleschEase}
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={result.metrics.easeBarPercent}
              style={{
                width: '100%',
                height: '8px',
                borderRadius: '999px',
                background: 'var(--beige)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${String(result.metrics.easeBarPercent)}%`,
                  height: '100%',
                  background: 'var(--sage)',
                }}
              />
            </div>
          </Card>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '8px',
            }}
          >
            <Card>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Grade level</div>
              <strong style={{ fontSize: '18px' }}>{result.metrics.gradeLevel}</strong>
            </Card>
            <Card>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Reading time</div>
              <strong style={{ fontSize: '18px' }}>{result.metrics.readingTimeMin} min</strong>
            </Card>
            <Card>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Words</div>
              <strong style={{ fontSize: '18px' }}>{result.metrics.wordCount}</strong>
            </Card>
            <Card>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Sentences</div>
              <strong style={{ fontSize: '18px' }}>{result.metrics.sentenceCount}</strong>
            </Card>
            <Card>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Likely key details</div>
              <strong style={{ fontSize: '18px' }}>{result.metrics.keyDetailsCount}</strong>
            </Card>
            <Card>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Long sentences</div>
              <strong style={{ fontSize: '18px' }}>{result.metrics.longSentenceCount}</strong>
            </Card>
          </div>

          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  minHeight: '44px',
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 500 }}>
                  Highlight key details ({result.metrics.keyDetailsCount})
                </span>
                <Switch
                  checked={keyHighlightOn}
                  disabled={result.metrics.keyDetailsCount === 0}
                  label="Highlight key details"
                  onChange={(next) => {
                    setKeyHighlightOn(next);
                    void syncHighlights(longHighlightOn, next, result);
                  }}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  minHeight: '44px',
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 500 }}>
                  Highlight long sentences ({result.metrics.longSentenceCount})
                </span>
                <Switch
                  checked={longHighlightOn}
                  disabled={result.metrics.longSentenceCount === 0}
                  label="Highlight long sentences"
                  onChange={(next) => {
                    setLongHighlightOn(next);
                    void syncHighlights(next, keyHighlightOn, result);
                  }}
                />
              </div>

              <div
                aria-label="Highlight legend"
                style={{
                  display: 'flex',
                  gap: '12px',
                  flexWrap: 'wrap',
                  fontSize: '12px',
                  color: 'var(--ink-muted)',
                  paddingTop: '4px',
                  borderTop: '1px solid var(--beige)',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span
                    style={{
                      padding: '1px 6px',
                      borderRadius: '3px',
                      backgroundColor: 'rgba(93, 134, 108, 0.22)',
                      color: 'var(--ink)',
                    }}
                  >
                    Abc
                  </span>
                  <span>Likely key details</span>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span
                    style={{
                      textDecorationLine: 'underline',
                      textDecorationStyle: 'solid',
                      textDecorationColor: '#8F3A2E',
                      textDecorationThickness: '2px',
                      textUnderlineOffset: '3px',
                      color: 'var(--ink)',
                    }}
                  >
                    Abc
                  </span>
                  <span>Long sentences</span>
                </span>
              </div>
            </div>
          </Card>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Button
              disabled={result.metrics.keyDetailsCount === 0}
              onClick={() => {
                void copyText(formatKeyDetailsCopy(result.metrics.keyDetails)).then((ok) => {
                  if (ok) setStatusMessage('Copied likely key details.');
                });
              }}
            >
              Copy key details
            </Button>
            <Button
              onClick={() => {
                void copyText(formatReadabilityReport(result.metrics)).then((ok) => {
                  if (ok) setStatusMessage('Copied readability report.');
                });
              }}
            >
              Copy report
            </Button>
            <Button
              disabled={!longHighlightOn && !keyHighlightOn}
              onClick={() => {
                void handleClearHighlight();
              }}
            >
              Clear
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="readability-long-words">Long sentence (words)</label>
              <input
                id="readability-long-words"
                className="ll-input"
                type="number"
                min={8}
                max={80}
                style={{ width: '92px' }}
                value={settings.longSentenceWords}
                onChange={(e) => {
                  const n = Number.parseInt(e.target.value, 10);
                  if (!Number.isNaN(n)) {
                    updateSettings({ ...settings, longSentenceWords: n });
                  }
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="readability-wpm">Reading speed (WPM)</label>
              <input
                id="readability-wpm"
                className="ll-input"
                type="number"
                min={80}
                max={600}
                style={{ width: '92px' }}
                value={settings.readingSpeedWpm}
                onChange={(e) => {
                  const n = Number.parseInt(e.target.value, 10);
                  if (!Number.isNaN(n)) {
                    updateSettings({ ...settings, readingSpeedWpm: n });
                  }
                }}
              />
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
