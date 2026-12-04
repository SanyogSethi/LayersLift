import { useEffect, useMemo, useRef, useState } from 'react';
import { injectModuleContentScript } from '../../../core/activeTab';
import { copyText, triggerBlobDownload } from '../../../core/clipboard';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  collectAllContainerPaths,
  DEFAULT_JSON_SETTINGS,
  inspectJsonNode,
  LARGE_JSON_THRESHOLD_BYTES,
  matchesJsonSearch,
  processJsonText,
  type JsonFormatSettings,
  type JsonProcessResult,
} from '../model';

interface TreeNodeProps {
  keyLabel: string | null;
  path: string;
  value: unknown;
  expandedPaths: Set<string>;
  selectedPath: string;
  searchQuery: string;
  wrapLines: boolean;
  onToggleExpand: (path: string) => void;
  onSelect: (path: string, value: unknown) => void;
}

function JsonTreeBranch({
  keyLabel,
  path,
  value,
  expandedPaths,
  selectedPath,
  searchQuery,
  wrapLines,
  onToggleExpand,
  onSelect,
}: TreeNodeProps) {
  if (searchQuery.trim() && !matchesJsonSearch(keyLabel, value, searchQuery)) {
    return null;
  }

  const info = inspectJsonNode(path, keyLabel, value);
  const displayKey = keyLabel !== null ? `${keyLabel}: ` : '';
  const isExpanded = expandedPaths.has(path || '$');
  const isSelected = selectedPath === (path || '$');

  if (!info.isContainer) {
    return (
      <button
        type="button"
        style={{
          display: 'block',
          width: '100%',
          textAlign: 'left',
          border: 0,
          background: isSelected ? 'var(--beige)' : 'transparent',
          padding: '2px 4px',
          borderRadius: '4px',
          fontFamily: 'var(--font-mono)',
          fontSize: '12px',
          whiteSpace: wrapLines ? 'pre-wrap' : 'nowrap',
          wordBreak: wrapLines ? 'break-word' : 'normal',
          cursor: 'pointer',
          color: 'var(--ink)',
        }}
        onClick={() => {
          onSelect(path || '$', value);
        }}
      >
        <span style={{ color: 'var(--sage-text)' }}>{displayKey}</span>
        <span>{info.summary}</span>
      </button>
    );
  }

  return (
    <div style={{ paddingLeft: keyLabel === null ? '0' : '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
        <button
          type="button"
          aria-expanded={isExpanded}
          style={{
            border: 0,
            background: isSelected ? 'var(--beige)' : 'transparent',
            padding: '2px 4px',
            borderRadius: '4px',
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
            cursor: 'pointer',
            color: 'var(--ink)',
            textAlign: 'left',
          }}
          onClick={() => {
            onSelect(path || '$', value);
            onToggleExpand(path || '$');
          }}
        >
          <span>{isExpanded ? '▾ ' : '▸ '}</span>
          <span style={{ color: 'var(--sage-text)' }}>{displayKey}</span>
          <span>{info.summary}</span>
        </button>
      </div>
      {isExpanded ? (
        <div
          style={{ borderLeft: '1px solid var(--beige)', marginLeft: '6px', paddingLeft: '6px' }}
        >
          {info.childEntries.map((child) => (
            <JsonTreeBranch
              key={child.childPath}
              keyLabel={child.keyLabel}
              path={child.childPath}
              value={child.value}
              expandedPaths={expandedPaths}
              selectedPath={selectedPath}
              searchQuery={searchQuery}
              wrapLines={wrapLines}
              onToggleExpand={onToggleExpand}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function JsonFormatterPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [rawInput, setRawInput] = useState('');
  const [settings, setSettings] = useState<JsonFormatSettings>(DEFAULT_JSON_SETTINGS);
  const [viewMode, setViewMode] = useState<'input' | 'tree' | 'settings'>('input');
  const [parsedValue, setParsedValue] = useState<unknown>(undefined);
  const [formattedText, setFormattedText] = useState('');
  const [hasTree, setHasTree] = useState(false);
  const [unsafeIntegers, setUnsafeIntegers] = useState(false);
  const [isLargeWorking, setIsLargeWorking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [treeSearch, setTreeSearch] = useState('');
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set(['$']));
  const [selectedNode, setSelectedNode] = useState<{ path: string; value: unknown }>({
    path: '$',
    value: undefined,
  });

  const workerRef = useRef<Worker | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    void ctx.storage.get<JsonFormatSettings>('settings', DEFAULT_JSON_SETTINGS).then((saved) => {
      if (!cancelled) {
        setSettings(saved);
      }
    });
    return () => {
      cancelled = true;
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [ctx]);

  function saveSettings(next: JsonFormatSettings): void {
    setSettings(next);
    void ctx.storage.set('settings', next);
  }

  function applyOutcome(result: JsonProcessResult, updateEditorText: boolean): void {
    if (!result.ok) {
      setErrorMessage(
        `Invalid JSON at line ${String(result.error.line)}, column ${String(result.error.column)}: ${result.error.message}`,
      );
      setStatusMessage(null);
      return;
    }

    setErrorMessage(null);
    setUnsafeIntegers(result.hasUnsafeIntegers);
    setParsedValue(result.parsed);
    setHasTree(true);
    setFormattedText(result.outputText);
    setExpandedPaths(new Set(['$']));
    setSelectedNode({ path: '$', value: result.parsed });

    if (updateEditorText) {
      setRawInput(result.outputText);
    }

    if (result.mode === 'validate') {
      setStatusMessage('Valid JSON.');
    } else if (result.mode === 'format') {
      setStatusMessage('Formatted JSON.');
      setViewMode('tree');
    } else {
      setStatusMessage('Minified JSON.');
    }
  }

  async function runJsonProcess(
    sourceText: string,
    mode: 'format' | 'minify' | 'validate',
    overrideSettings = settings,
  ): Promise<void> {
    setErrorMessage(null);
    const bytes = new TextEncoder().encode(sourceText).byteLength;

    if (bytes >= LARGE_JSON_THRESHOLD_BYTES && typeof Worker !== 'undefined') {
      setIsLargeWorking(true);
      const reqId = (reqSeqRef.current += 1);
      try {
        const result = await new Promise<JsonProcessResult>((resolve) => {
          workerRef.current ??= new Worker(new URL('../worker.ts', import.meta.url), {
            type: 'module',
          });
          const w = workerRef.current;
          const handleMsg = (evt: MessageEvent<{ id: number; result: JsonProcessResult }>) => {
            if (evt.data.id === reqId) {
              w.removeEventListener('message', handleMsg);
              resolve(evt.data.result);
            }
          };
          w.addEventListener('message', handleMsg);
          w.postMessage({ id: reqId, rawJson: sourceText, mode, settings: overrideSettings });
        });
        setIsLargeWorking(false);
        applyOutcome(result, mode !== 'validate');
        return;
      } catch {
        setIsLargeWorking(false);
      }
    }

    const syncResult = processJsonText(sourceText, mode, overrideSettings);
    applyOutcome(syncResult, mode !== 'validate');
  }

  async function handleFormatCurrentTab(): Promise<void> {
    setErrorMessage(null);
    setStatusMessage(null);
    const injected = await injectModuleContentScript(
      activeTab.id,
      activeTab.url,
      '/json-format-content.js',
    );
    if (!injected.ok || activeTab.id === undefined) {
      setErrorMessage(injected.message ?? 'Page access is unavailable.');
      return;
    }

    try {
      const res = (await ctx.messaging.sendToTab(activeTab.id, 'extractTabJson')) as
        { ok?: boolean; text?: string } | undefined;
      if (!res?.ok || typeof res.text !== 'string') {
        setErrorMessage('Could not read JSON text from this tab.');
        return;
      }
      setRawInput(res.text);
      await runJsonProcess(res.text, 'format');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to extract tab text.');
    }
  }

  const allContainerPaths = useMemo(
    () => (hasTree ? collectAllContainerPaths(parsedValue) : []),
    [hasTree, parsedValue],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '6px' }}>
        <Button
          variant={viewMode === 'input' ? 'primary' : 'default'}
          style={{ flex: 1 }}
          onClick={() => {
            setViewMode('input');
          }}
        >
          Input
        </Button>
        <Button
          variant={viewMode === 'tree' ? 'primary' : 'default'}
          disabled={!hasTree}
          style={{ flex: 1 }}
          onClick={() => {
            setViewMode('tree');
          }}
        >
          Tree
        </Button>
        <Button
          variant={viewMode === 'settings' ? 'primary' : 'default'}
          onClick={() => {
            setViewMode('settings');
          }}
        >
          Settings
        </Button>
      </div>

      {isLargeWorking ? <Notice>Large file: formatting in the background...</Notice> : null}
      {unsafeIntegers ? <Notice>Very large numbers may lose precision.</Notice> : null}
      {errorMessage ? <Notice tone="danger">{errorMessage}</Notice> : null}
      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      {viewMode === 'input' ? (
        <>
          <label htmlFor="json-input-area" className="ll-sr-only">
            Paste JSON here
          </label>
          <textarea
            id="json-input-area"
            className="ll-input"
            placeholder="Paste JSON here"
            rows={8}
            style={{
              minHeight: '170px',
              fontFamily: 'var(--font-mono)',
              fontSize: '12px',
              whiteSpace: settings.wrapLines ? 'pre-wrap' : 'pre',
            }}
            value={rawInput}
            onChange={(e) => {
              setRawInput(e.target.value);
            }}
          />

          <div style={{ display: 'flex', gap: '8px' }}>
            <Button
              variant="primary"
              style={{ flex: 1 }}
              onClick={() => {
                void runJsonProcess(rawInput, 'format');
              }}
            >
              Format
            </Button>
            <Button
              onClick={() => {
                void runJsonProcess(rawInput, 'minify');
              }}
            >
              Minify
            </Button>
            <Button
              onClick={() => {
                void runJsonProcess(rawInput, 'validate');
              }}
            >
              Validate
            </Button>
          </div>

          <Button
            onClick={() => {
              void handleFormatCurrentTab();
            }}
          >
            Format JSON on this tab
          </Button>
        </>
      ) : null}

      {viewMode === 'tree' && hasTree ? (
        <>
          <div style={{ display: 'flex', gap: '8px' }}>
            <label htmlFor="json-tree-search" className="ll-sr-only">
              Search JSON
            </label>
            <input
              id="json-tree-search"
              className="ll-input"
              type="search"
              placeholder="Search"
              value={treeSearch}
              onChange={(e) => {
                setTreeSearch(e.target.value);
              }}
            />
            <Button
              onClick={() => {
                if (expandedPaths.size >= allContainerPaths.length) {
                  setExpandedPaths(new Set(['$']));
                } else {
                  setExpandedPaths(new Set(allContainerPaths));
                }
              }}
            >
              {expandedPaths.size >= allContainerPaths.length ? 'Collapse all' : 'Expand all'}
            </Button>
          </div>

          <Card>
            <div style={{ maxHeight: '220px', overflow: 'auto' }}>
              <JsonTreeBranch
                keyLabel={null}
                path=""
                value={parsedValue}
                expandedPaths={expandedPaths}
                selectedPath={selectedNode.path}
                searchQuery={treeSearch}
                wrapLines={settings.wrapLines}
                onToggleExpand={(p) => {
                  const next = new Set(expandedPaths);
                  if (next.has(p)) {
                    next.delete(p);
                  } else {
                    next.add(p);
                  }
                  setExpandedPaths(next);
                }}
                onSelect={(p, val) => {
                  setSelectedNode({ path: p, value: val });
                }}
              />
            </div>
          </Card>

          <div
            style={{ fontSize: '12px', fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}
          >
            Path: {selectedNode.path}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            <Button
              onClick={() => {
                void copyText(selectedNode.path).then((ok) => {
                  if (ok) setStatusMessage(`Copied path: ${selectedNode.path}`);
                });
              }}
            >
              Copy path
            </Button>
            <Button
              onClick={() => {
                const text =
                  typeof selectedNode.value === 'string'
                    ? selectedNode.value
                    : selectedNode.value === undefined
                      ? 'undefined'
                      : JSON.stringify(selectedNode.value, null, settings.indent);
                void copyText(text).then((ok) => {
                  if (ok) setStatusMessage('Copied value.');
                });
              }}
            >
              Copy value
            </Button>
            <Button
              onClick={() => {
                void copyText(formattedText).then((ok) => {
                  if (ok) setStatusMessage('Copied all JSON.');
                });
              }}
            >
              Copy all
            </Button>
            <Button
              onClick={() => {
                triggerBlobDownload(
                  'formatted.json',
                  new Blob([formattedText], { type: 'application/json' }),
                );
              }}
            >
              Download
            </Button>
          </div>
        </>
      ) : null}

      {viewMode === 'settings' ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="json-indent">Indent</label>
              <select
                id="json-indent"
                className="ll-input"
                style={{ width: '132px' }}
                value={String(settings.indent)}
                onChange={(e) => {
                  const nextIndent: 2 | 4 = e.target.value === '4' ? 4 : 2;
                  saveSettings({ ...settings, indent: nextIndent });
                }}
              >
                <option value="2">2 spaces</option>
                <option value="4">4 spaces</option>
              </select>
            </div>

            <label
              htmlFor="json-sort-keys"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="json-sort-keys"
                type="checkbox"
                checked={settings.sortKeys}
                onChange={(e) => {
                  saveSettings({ ...settings, sortKeys: e.target.checked });
                }}
              />
              <span>Sort keys</span>
            </label>

            <label
              htmlFor="json-wrap-lines"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="json-wrap-lines"
                type="checkbox"
                checked={settings.wrapLines}
                onChange={(e) => {
                  saveSettings({ ...settings, wrapLines: e.target.checked });
                }}
              />
              <span>Wrap long lines</span>
            </label>

            <Button
              onClick={() => {
                setRawInput('');
                setFormattedText('');
                setParsedValue(undefined);
                setHasTree(false);
                setUnsafeIntegers(false);
                setErrorMessage(null);
                setStatusMessage(null);
                setViewMode('input');
              }}
            >
              Clear
            </Button>
          </div>
        </Card>
      ) : null}

      <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
        Everything runs on your device.
      </p>
    </div>
  );
}
