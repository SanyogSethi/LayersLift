import { useEffect, useRef, useState } from 'react';
import { injectModuleContentScript } from '../../../core/activeTab';
import { buildAiPreview, DEFAULT_AI_SERVER_URL, postAiJson } from '../../../core/aiClient';
import { copyText } from '../../../core/clipboard';
import { RESTRICTED_PAGE_MESSAGE } from '../../../core/restricted';
import { createModuleSessionStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import { sendShellMessage } from '../../../ui/shellClient';
import {
  assistantActionLabel,
  DEFAULT_ASSISTANT_SETTINGS,
  formatAssistantErrorMessage,
  prepareAssistantPayload,
  sanitizeAssistantSettings,
  type AssistantAction,
  type AssistantExtractedPage,
  type AssistantSettings,
  type AssistantTurn,
  type PreparedAssistantPayload,
} from '../model';

function hostFromUrl(url: string | undefined): string {
  if (!url) return 'active tab';
  try {
    return new URL(url).hostname || 'active tab';
  } catch {
    return 'active tab';
  }
}

interface ServerAssistantResponse {
  answer?: unknown;
  modelVersion?: unknown;
  finishReason?: unknown;
  truncated?: unknown;
  warning?: unknown;
}

export default function AssistantSidePanelView({ ctx, activeTab }: ModuleUiProps) {
  const [serverUrl, setServerUrl] = useState(DEFAULT_AI_SERVER_URL);
  const [settings, setSettings] = useState<AssistantSettings>(DEFAULT_ASSISTANT_SETTINGS);
  const [extractedPage, setExtractedPage] = useState<AssistantExtractedPage | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [question, setQuestion] = useState('');
  const [pendingPreview, setPendingPreview] = useState<PreparedAssistantPayload | null>(null);
  const [working, setWorking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [failedRetry, setFailedRetry] = useState<{
    action: AssistantAction;
    question: string;
  } | null>(null);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [notesOfferTurn, setNotesOfferTurn] = useState<AssistantTurn | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showPrivacySettings, setShowPrivacySettings] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    const sessionStorage = createModuleSessionStorage('assistant');
    void Promise.all([
      sendShellMessage({ type: 'shell:getState' }),
      ctx.storage.get<Partial<AssistantSettings> | null>('settings', null),
      ctx.storage.get<AssistantTurn[]>('history', []),
      sessionStorage.get<AssistantTurn[]>('sessionTurns', []),
      sessionStorage.get<AssistantExtractedPage | null>('sessionPage', null),
    ]).then(([shellRes, savedSettings, savedHistory, sessionTurns, sessionPage]) => {
      if (cancelled) return;
      const shellPreviewDefault =
        shellRes.ok && shellRes.state ? shellRes.state.previewBeforeSend : true;
      if (shellRes.ok && shellRes.state?.aiServerUrl) {
        setServerUrl(shellRes.state.aiServerUrl);
      }
      const cleanSettings = savedSettings
        ? sanitizeAssistantSettings(savedSettings)
        : { previewBeforeSend: shellPreviewDefault, keepHistory: false };
      setSettings(cleanSettings);
      if (cleanSettings.keepHistory) {
        const persisted =
          Array.isArray(savedHistory) && savedHistory.length > 0
            ? savedHistory
            : Array.isArray(sessionTurns)
              ? sessionTurns
              : [];
        setTurns(persisted);
      } else {
        if (Array.isArray(savedHistory) && savedHistory.length > 0) {
          void ctx.storage.remove('history');
        }
        if (Array.isArray(sessionTurns) && sessionTurns.length > 0) {
          setTurns(sessionTurns);
        }
      }
      if (sessionPage && (!activeTab.url || sessionPage.url === activeTab.url)) {
        setExtractedPage(sessionPage);
      }
    });

    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [ctx, activeTab.url]);

  function saveSettings(next: AssistantSettings): void {
    const clean = sanitizeAssistantSettings(next);
    setSettings(clean);
    void ctx.storage.set('settings', clean);
    if (!clean.keepHistory) {
      void ctx.storage.remove('history');
    } else if (turns.length > 0) {
      void ctx.storage.set('history', turns);
    }
  }

  async function extractActivePage(): Promise<AssistantExtractedPage | null> {
    setErrorMessage(null);
    setStatusMessage(null);
    setExtracting(true);
    try {
      const injected = await injectModuleContentScript(
        activeTab.id,
        activeTab.url,
        '/assistant-content.js',
      );
      if (!injected.ok || activeTab.id === undefined) {
        setErrorMessage(injected.message ?? 'Page access is unavailable.');
        return null;
      }

      const res = (await ctx.messaging.sendToTab(activeTab.id, 'extractPage')) as
        | {
            ok?: boolean;
            title?: string;
            url?: string;
            text?: string;
            wordCount?: number;
          }
        | undefined;
      const pageText = typeof res?.text === 'string' ? res.text.trim() : '';
      if (!pageText) {
        setErrorMessage('No readable text found on this page.');
        return null;
      }

      const pageData: AssistantExtractedPage = {
        title:
          typeof res?.title === 'string' && res.title
            ? res.title
            : activeTab.title || 'Active page',
        url: typeof res?.url === 'string' && res.url ? res.url : activeTab.url || '',
        text: pageText,
        wordCount: typeof res?.wordCount === 'number' ? res.wordCount : 0,
        hostLabel: hostFromUrl(activeTab.url),
      };
      setExtractedPage(pageData);
      void createModuleSessionStorage('assistant').set('sessionPage', pageData);
      return pageData;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not read page text.');
      return null;
    } finally {
      setExtracting(false);
    }
  }

  async function executePreparedSend(prepared: PreparedAssistantPayload): Promise<void> {
    setErrorMessage(null);
    setFailedRetry(null);
    setStatusMessage(null);
    setPendingPreview(null);
    setWorking(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await postAiJson({
        baseUrl: serverUrl,
        path: '/v1/assistant',
        body: prepared.requestBody,
        signal: controller.signal,
      });

      if (!res.ok) {
        setErrorMessage(formatAssistantErrorMessage(res.error));
        setFailedRetry({
          action: prepared.requestBody.action,
          question: prepared.requestBody.question,
        });
        return;
      }

      const data = res.data as ServerAssistantResponse;
      const answer = typeof data.answer === 'string' ? data.answer.trim() : '';
      if (!answer) {
        setErrorMessage('The AI returned an empty response. Try asking again.');
        setFailedRetry({
          action: prepared.requestBody.action,
          question: prepared.requestBody.question,
        });
        return;
      }

      const userLabel =
        prepared.requestBody.action === 'ask'
          ? prepared.requestBody.question
          : assistantActionLabel(prepared.requestBody.action);

      const now = Date.now();
      const userTurn: AssistantTurn = {
        id: crypto.randomUUID(),
        role: 'user',
        action: prepared.requestBody.action,
        text: userLabel,
        createdAt: now,
      };
      const assistantTurn: AssistantTurn = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: answer,
        ...(data.truncated === true ? { truncated: true } : {}),
        ...(typeof data.warning === 'string' ? { warning: data.warning } : {}),
        ...(typeof data.modelVersion === 'string' ? { modelVersion: data.modelVersion } : {}),
        createdAt: now + 1,
      };

      const nextTurns = [...turns, userTurn, assistantTurn];
      setTurns(nextTurns);
      await createModuleSessionStorage('assistant').set('sessionTurns', nextTurns);
      if (settings.keepHistory) {
        await ctx.storage.set('history', nextTurns);
      }
      if (prepared.requestBody.action === 'ask') {
        setQuestion('');
      }
    } finally {
      setWorking(false);
    }
  }

  async function initiateAction(action: AssistantAction, customQuestion?: string): Promise<void> {
    const q = customQuestion ?? question;
    if (action === 'ask' && !q.trim()) {
      setErrorMessage('Ask a question about this page first.');
      return;
    }

    const page = extractedPage ?? (await extractActivePage());
    if (!page) {
      return;
    }

    const prepared = prepareAssistantPayload({
      action,
      question: q,
      pageTitle: page.title,
      pageUrl: page.url,
      pageText: page.text,
      history: turns,
    });

    if (settings.previewBeforeSend) {
      setErrorMessage(null);
      setPendingPreview(prepared);
      return;
    }

    await executePreparedSend(prepared);
  }

  async function handleSaveToNotes(turn: AssistantTurn, forceEnableNotes = false): Promise<void> {
    setErrorMessage(null);
    setStatusMessage(null);

    if (forceEnableNotes) {
      const enabledRes = await sendShellMessage({ type: 'shell:addModule', moduleId: 'notes' });
      if (!enabledRes.ok) {
        setErrorMessage(enabledRes.error ?? 'Could not turn on Quick Notes.');
        return;
      }
      setNotesOfferTurn(null);
    } else {
      const stateRes = await sendShellMessage({ type: 'shell:getState' });
      const notesState = stateRes.state?.modules['notes'];
      if (!notesState?.enabled || notesState.status !== 'on') {
        setNotesOfferTurn(turn);
        return;
      }
    }

    const res = (await ctx.messaging.sendToBackground('saveToNotes', {
      title: extractedPage?.title || 'AI Page Assistant',
      body: turn.text,
    })) as { ok?: boolean; error?: string } | undefined;

    if (res?.ok) {
      setStatusMessage('Saved answer to Quick Notes.');
    } else {
      setErrorMessage(res?.error ?? 'Could not save to Quick Notes.');
    }
  }

  const hostLabel = extractedPage?.hostLabel ?? hostFromUrl(activeTab.url);
  const previewMeta = pendingPreview
    ? buildAiPreview('/v1/assistant', pendingPreview.requestBody)
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
          fontSize: '12px',
          color: 'var(--ink-muted)',
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {extractedPage
            ? `Reading: ${extractedPage.title} · ${hostLabel}`
            : `Page: ${activeTab.title || hostLabel}`}
        </span>
        <div style={{ display: 'flex', gap: '6px' }}>
          {extractedPage ? (
            <Button
              disabled={extracting || working}
              onClick={() => {
                void extractActivePage();
              }}
            >
              Refresh page
            </Button>
          ) : null}
          <Button
            onClick={() => {
              setShowPrivacySettings((v) => !v);
            }}
          >
            {showPrivacySettings ? 'Hide options' : 'Options'}
          </Button>
        </div>
      </div>

      {activeTab.isRestricted ? <Notice tone="danger">{RESTRICTED_PAGE_MESSAGE}</Notice> : null}

      {!extractedPage && !activeTab.isRestricted ? (
        <Card>
          <p style={{ margin: '0 0 8px', fontSize: '13px' }}>
            Page text is cleaned, then sent to the LayersLift server.
          </p>
          <Button
            variant="primary"
            disabled={extracting || working}
            onClick={() => {
              void extractActivePage();
            }}
          >
            {extracting ? 'Reading page...' : 'Read this page'}
          </Button>
        </Card>
      ) : null}

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        <Button
          disabled={working || extracting || activeTab.isRestricted}
          onClick={() => {
            void initiateAction('summarise');
          }}
        >
          Summarise
        </Button>
        <Button
          disabled={working || extracting || activeTab.isRestricted}
          onClick={() => {
            void initiateAction('key_points');
          }}
        >
          Key points
        </Button>
        <Button
          disabled={working || extracting || activeTab.isRestricted}
          onClick={() => {
            void initiateAction('explain_simply');
          }}
        >
          Explain simply
        </Button>
      </div>

      {pendingPreview && previewMeta ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <strong style={{ fontSize: '13px' }}>Preview of what gets sent</strong>
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              {assistantActionLabel(pendingPreview.requestBody.action)} ·{' '}
              {String(pendingPreview.sentChars)} chars ({String(previewMeta.byteLength)} bytes)
              {pendingPreview.wasTruncated
                ? ` · Clipped from ${String(pendingPreview.originalChars)} chars`
                : ''}
            </div>
            {pendingPreview.requestBody.question ? (
              <div style={{ fontSize: '12px' }}>
                <strong>Prompt:</strong> {pendingPreview.requestBody.question}
              </div>
            ) : null}
            <div
              style={{
                fontSize: '12px',
                color: 'var(--ink-muted)',
                background: 'var(--paper)',
                padding: '8px',
                borderRadius: '8px',
                maxHeight: '90px',
                overflow: 'auto',
              }}
            >
              {pendingPreview.requestBody.pageText.slice(0, 600)}
              {pendingPreview.requestBody.pageText.length > 600 ? '...' : ''}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
              Page content is treated as untrusted data. On the free tier, Google may use submitted
              content to improve its products.
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button
                variant="primary"
                disabled={working}
                onClick={() => {
                  void executePreparedSend(pendingPreview);
                }}
              >
                Confirm &amp; Send
              </Button>
              <Button
                onClick={() => {
                  setPendingPreview(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {working ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>Working...</span>
            <Button
              onClick={() => {
                abortRef.current?.abort();
              }}
            >
              Cancel
            </Button>
          </div>
        </Card>
      ) : null}

      {errorMessage ? (
        <Notice tone="danger">
          <div>{errorMessage}</div>
          {failedRetry ? (
            <div style={{ marginTop: '6px' }}>
              <Button
                onClick={() => {
                  void initiateAction(failedRetry.action, failedRetry.question);
                }}
              >
                Retry
              </Button>
            </div>
          ) : null}
        </Notice>
      ) : null}

      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      {notesOfferTurn ? (
        <Notice>
          <div>Quick Notes is currently switched off.</div>
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
            <Button
              variant="primary"
              onClick={() => {
                void handleSaveToNotes(notesOfferTurn, true);
              }}
            >
              Turn on Quick Notes &amp; Save
            </Button>
            <Button
              onClick={() => {
                setNotesOfferTurn(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </Notice>
      ) : null}

      {turns.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {turns.map((turn) => (
            <Card key={turn.id}>
              {turn.role === 'user' ? (
                <div style={{ fontSize: '13px', fontWeight: 600 }}>{turn.text}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {turn.truncated && turn.warning ? (
                    <Notice tone="danger">{turn.warning}</Notice>
                  ) : null}
                  <div style={{ fontSize: '13px', whiteSpace: 'pre-wrap' }}>{turn.text}</div>
                  {turn.modelVersion ? (
                    <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                      Model: {turn.modelVersion}
                    </div>
                  ) : null}
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <Button
                      onClick={() => {
                        void copyText(turn.text).then((ok) => {
                          if (ok) {
                            setCopiedTurnId(turn.id);
                            setTimeout(() => {
                              setCopiedTurnId((curr) => (curr === turn.id ? null : curr));
                            }, 1500);
                          }
                        });
                      }}
                    >
                      {copiedTurnId === turn.id ? 'Copied' : 'Copy'}
                    </Button>
                    <Button
                      onClick={() => {
                        void handleSaveToNotes(turn);
                      }}
                    >
                      Save to Notes
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: '6px' }}>
        <label htmlFor="assistant-question" className="ll-sr-only">
          Ask about this page
        </label>
        <input
          id="assistant-question"
          className="ll-input"
          type="text"
          placeholder="Ask about this page"
          value={question}
          disabled={activeTab.isRestricted}
          onChange={(e) => {
            setQuestion(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !working && !extracting) {
              void initiateAction('ask');
            }
          }}
        />
        <Button
          variant="primary"
          disabled={working || extracting || activeTab.isRestricted}
          onClick={() => {
            void initiateAction('ask');
          }}
        >
          Send
        </Button>
      </div>

      {showPrivacySettings ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label
              htmlFor="as-preview-toggle"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="as-preview-toggle"
                type="checkbox"
                checked={settings.previewBeforeSend}
                style={{ accentColor: 'var(--sage)' }}
                onChange={(e) => {
                  saveSettings({ ...settings, previewBeforeSend: e.target.checked });
                }}
              />
              <span>Preview text before sending</span>
            </label>
            <label
              htmlFor="as-history-toggle"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="as-history-toggle"
                type="checkbox"
                checked={settings.keepHistory}
                style={{ accentColor: 'var(--sage)' }}
                onChange={(e) => {
                  saveSettings({ ...settings, keepHistory: e.target.checked });
                }}
              />
              <span>Keep chat history</span>
            </label>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
              On the Gemini free tier, Google may use submitted content to improve its products.
              Page text is treated as untrusted data.
            </p>
            <Button
              onClick={() => {
                setTurns([]);
                setPendingPreview(null);
                setFailedRetry(null);
                setErrorMessage(null);
                void ctx.storage.remove('history');
                void createModuleSessionStorage('assistant').clearAll();
              }}
            >
              Clear history
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
