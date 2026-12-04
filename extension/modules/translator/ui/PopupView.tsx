import { useEffect, useRef, useState } from 'react';
import { copyText } from '../../../core/clipboard';
import { speakTtsUtterance, stopTtsSpeech } from '../../../core/speech';
import { subscribeModuleStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  computeDownloadProgressPercent,
  createStallWatchdog,
  DEFAULT_TRANSLATOR_SETTINGS,
  DOWNLOAD_STALL_TIMEOUT_MS,
  formatTranslatorError,
  getBrowserLanguageDetectorApi,
  getBrowserTranslatorApi,
  getLanguageLabel,
  SUPPORTED_LANGUAGES,
  type BuiltInAvailability,
  type TranslatorSettings,
} from '../model';

export default function TranslatorPopupView({ ctx }: ModuleUiProps) {
  const [sourceLang, setSourceLang] = useState<string>('auto');
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [targetLang, setTargetLang] = useState<string>(
    DEFAULT_TRANSLATOR_SETTINGS.defaultTargetLang,
  );
  const [inputText, setInputText] = useState<string>('');
  const [outputText, setOutputText] = useState<string>('');
  const [settings, setSettings] = useState<TranslatorSettings>(DEFAULT_TRANSLATOR_SETTINGS);
  const [availability, setAvailability] = useState<BuiltInAvailability | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [translating, setTranslating] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const appliedDraftTsRef = useRef<number | null>(null);
  const translatorSupported = getBrowserTranslatorApi() !== null;

  useEffect(() => {
    let cancelled = false;
    const isSidePanel =
      typeof window !== 'undefined' && window.location.pathname.endsWith('/sidepanel.html');
    const applyDraft = () => {
      if (!isSidePanel) return;
      void ctx.storage
        .get<{
          text?: string;
          sourceLang?: string;
          targetLang?: string;
          createdAt?: number;
        } | null>('sidePanelDraft', null)
        .then((draft) => {
          if (
            cancelled ||
            !draft?.text ||
            typeof draft.createdAt !== 'number' ||
            Date.now() - draft.createdAt > 15_000 ||
            appliedDraftTsRef.current === draft.createdAt
          ) {
            return;
          }
          appliedDraftTsRef.current = draft.createdAt;
          setInputText(draft.text);
          if (draft.sourceLang) {
            setSourceLang(draft.sourceLang);
          }
          if (draft.targetLang) {
            setTargetLang(draft.targetLang);
          }
          setOutputText('');
          setErrorDetails(null);
        });
    };

    void ctx.storage
      .get<TranslatorSettings>('settings', DEFAULT_TRANSLATOR_SETTINGS)
      .then((saved) => {
        if (cancelled) return;
        setSettings(saved);
        if (saved.defaultTargetLang) {
          setTargetLang(saved.defaultTargetLang);
        }
      });
    applyDraft();
    const unsub = subscribeModuleStorage('translator', () => {
      if (!cancelled) {
        applyDraft();
      }
    });
    return () => {
      cancelled = true;
      unsub();
      abortRef.current?.abort();
    };
  }, [ctx]);

  // Run auto-detection BEFORE the Translate click so Translator.create() keeps user activation
  useEffect(() => {
    if (sourceLang !== 'auto') {
      return;
    }
    const trimmed = inputText.trim();
    if (!trimmed) {
      return;
    }
    const detectorApi = getBrowserLanguageDetectorApi();
    if (!detectorApi) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const avail = await detectorApi.availability();
          if (cancelled || avail === 'unavailable') return;
          const detector = await detectorApi.create();
          try {
            const results = await detector.detect(trimmed);
            const first = results.at(0);
            const top = first?.detectedLanguage;
            if (top && top !== 'und') {
              setDetectedLang((prev) => (cancelled ? prev : top));
            }
          } finally {
            detector.destroy?.();
          }
        } catch {
          // Leave default fallback source 'en' when detection fails
        }
      })();
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [inputText, sourceLang]);

  // Check availability for the active source -> target pair cleanly
  const resolvedSourceLang = sourceLang === 'auto' ? (detectedLang ?? 'en') : sourceLang;
  useEffect(() => {
    const api = getBrowserTranslatorApi();
    if (!api) return;
    let cancelled = false;
    void api
      .availability({ sourceLanguage: resolvedSourceLang, targetLanguage: targetLang })
      .then((avail) => {
        if (!cancelled) {
          setAvailability(avail);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAvailability(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedSourceLang, targetLang]);

  function saveSettings(next: TranslatorSettings): void {
    setSettings(next);
    void ctx.storage.set('settings', next);
  }

  function handleTranslateClick(): void {
    setErrorDetails(null);
    setStatusMessage(null);

    const text = inputText.trim();
    if (!text) {
      setErrorDetails('Enter text to translate.');
      return;
    }

    const api = getBrowserTranslatorApi();
    if (!api) {
      setErrorDetails('Translation needs desktop Chrome with the built-in translator.');
      return;
    }

    if (resolvedSourceLang === targetLang) {
      setOutputText(text);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const watchdog = createStallWatchdog(controller, DOWNLOAD_STALL_TIMEOUT_MS);

    setTranslating(true);
    setDownloadProgress(
      availability === 'downloadable' || availability === 'downloading' ? 0 : null,
    );

    // Call Translator.create() directly from the click with zero await before it
    void api
      .create({
        sourceLanguage: resolvedSourceLang,
        targetLanguage: targetLang,
        signal: controller.signal,
        monitor(monitor) {
          monitor.addEventListener('downloadprogress', (evt) => {
            watchdog.reset();
            setDownloadProgress(computeDownloadProgressPercent(evt));
          });
        },
      })
      .then(async (translator) => {
        try {
          const translated = await translator.translate(text);
          setOutputText(translated);
          setAvailability('available');
          setDownloadProgress(null);
        } finally {
          translator.destroy?.();
        }
      })
      .catch((err: unknown) => {
        const formatted = formatTranslatorError(err);
        ctx.logError(err, 'translator.create');
        setErrorDetails(formatted.display);
        setDownloadProgress(null);
      })
      .finally(() => {
        watchdog.dispose();
        setTranslating(false);
      });
  }

  function handleSwap(): void {
    if (sourceLang === 'auto' && !detectedLang) {
      setSourceLang(targetLang);
      setTargetLang('en');
    } else {
      const nextSource = targetLang;
      const nextTarget = resolvedSourceLang;
      setSourceLang(nextSource);
      setTargetLang(nextTarget);
    }
    if (outputText.trim()) {
      setInputText(outputText);
      setOutputText('');
    }
  }

  async function handleListen(): Promise<void> {
    if (!outputText.trim()) return;
    if (speaking) {
      stopTtsSpeech();
      ctx.locks.release('speech');
      setSpeaking(false);
      return;
    }

    const acquired = await ctx.locks.acquire('speech', () => {
      stopTtsSpeech();
      setSpeaking(false);
    });
    if (!acquired) {
      setErrorDetails('Another voice tool is currently speaking.');
      return;
    }
    setSpeaking(true);
    await speakTtsUtterance(outputText, {
      lang: targetLang,
      onEnd: () => {
        ctx.locks.release('speech');
        setSpeaking(false);
      },
      onError: (msg) => {
        ctx.locks.release('speech');
        setSpeaking(false);
        setErrorDetails(msg);
      },
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {!translatorSupported ? (
        <Notice>Translation needs desktop Chrome with the built-in translator.</Notice>
      ) : null}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <label htmlFor="tr-from">From</label>
          <select
            id="tr-from"
            className="ll-input"
            style={{ width: '172px' }}
            value={sourceLang}
            onChange={(e) => {
              setSourceLang(e.target.value);
              if (e.target.value !== 'auto') {
                setDetectedLang(null);
              }
            }}
          >
            <option value="auto">
              {detectedLang ? `Detect (${getLanguageLabel(detectedLang)})` : 'Detect language'}
            </option>
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <label htmlFor="tr-to">To</label>
          <select
            id="tr-to"
            className="ll-input"
            style={{ width: '172px' }}
            value={targetLang}
            onChange={(e) => {
              setTargetLang(e.target.value);
            }}
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {availability === 'unavailable' ? (
        <Notice tone="danger">This language pair is not available.</Notice>
      ) : null}

      {downloadProgress !== null ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
            <span>Downloading language pack... First use only</span>
            <strong>{downloadProgress}%</strong>
          </div>
          <progress
            value={downloadProgress}
            max={100}
            style={{ width: '100%', accentColor: 'var(--sage)', marginTop: '6px' }}
          />
        </Card>
      ) : null}

      {errorDetails ? (
        <Notice tone="danger">
          <div>{errorDetails}</div>
          <div style={{ marginTop: '6px', fontSize: '12px' }}>
            If automatic download stalls, check{' '}
            <code>chrome://on-device-translation-internals</code>.
          </div>
          <div style={{ marginTop: '8px' }}>
            <Button onClick={handleTranslateClick}>Retry</Button>
          </div>
        </Notice>
      ) : null}

      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      <label htmlFor="tr-input" className="ll-sr-only">
        Type or paste text
      </label>
      <textarea
        id="tr-input"
        className="ll-input"
        rows={4}
        placeholder="Type or paste text"
        value={inputText}
        onChange={(e) => {
          setInputText(e.target.value);
        }}
      />

      <Button
        variant="primary"
        disabled={!translatorSupported || translating || availability === 'unavailable'}
        onClick={handleTranslateClick}
      >
        {translating ? 'Translating...' : 'Translate'}
      </Button>

      <Card>
        <div
          aria-live="polite"
          style={{ minHeight: '64px', fontSize: '14px', whiteSpace: 'pre-wrap' }}
        >
          {outputText || (
            <span style={{ color: 'var(--ink-muted)' }}>Translation appears here</span>
          )}
        </div>
      </Card>

      <div style={{ display: 'flex', gap: '8px' }}>
        <Button
          disabled={!outputText.trim()}
          onClick={() => {
            void copyText(outputText).then((ok) => {
              if (ok) {
                setStatusMessage('Copied translation.');
                setTimeout(() => {
                  setStatusMessage(null);
                }, 1500);
              }
            });
          }}
        >
          Copy
        </Button>
        <Button
          disabled={!outputText.trim()}
          onClick={() => {
            void handleListen();
          }}
        >
          {speaking ? 'Stop voice' : 'Listen'}
        </Button>
        <Button onClick={handleSwap}>Swap</Button>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
          Translated on your device. Desktop Chrome only.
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="tr-default-target">Default target</label>
              <select
                id="tr-default-target"
                className="ll-input"
                style={{ width: '150px' }}
                value={settings.defaultTargetLang}
                onChange={(e) => {
                  saveSettings({ ...settings, defaultTargetLang: e.target.value });
                  setTargetLang(e.target.value);
                }}
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
            <label
              htmlFor="tr-show-original"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="tr-show-original"
                type="checkbox"
                checked={settings.showOriginalInOverlay}
                onChange={(e) => {
                  saveSettings({ ...settings, showOriginalInOverlay: e.target.checked });
                }}
              />
              <span>Show the original too</span>
            </label>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
