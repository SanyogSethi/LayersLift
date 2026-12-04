import { useEffect, useRef, useState } from 'react';
import { copyText } from '../../../core/clipboard';
import { closeOverlayFrame, requestOverlayFrameSession } from '../../../core/messaging';
import {
  getCurrentWindowId,
  openSidePanelSync,
  setPendingSidePanelModule,
} from '../../../core/pip';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Notice } from '../../../ui/components';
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

type DocumentWithPolicy = Document & {
  featurePolicy?: { allowsFeature?: (feature: string) => boolean };
  permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
};

function inspectFeaturePolicy(feature: string): boolean | null {
  const doc = document as DocumentWithPolicy;
  const policy = doc.permissionsPolicy ?? doc.featurePolicy;
  if (!policy?.allowsFeature) {
    return null;
  }
  try {
    return policy.allowsFeature(feature);
  } catch {
    return null;
  }
}

export default function TranslatorOverlayView({ ctx }: ModuleUiProps) {
  const [originalText, setOriginalText] = useState('');
  const [detectedLang, setDetectedLang] = useState<string>('en');
  const [targetLang, setTargetLang] = useState(DEFAULT_TRANSLATOR_SETTINGS.defaultTargetLang);
  const [showOriginal, setShowOriginal] = useState(true);
  const [translatedText, setTranslatedText] = useState('');
  const [availability, setAvailability] = useState<BuiltInAvailability | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [translating, setTranslating] = useState(false);
  const [policyBlocked, setPolicyBlocked] = useState(
    () => inspectFeaturePolicy('translator') === false,
  );
  const [errorDetails, setErrorDetails] = useState<string | null>(() =>
    inspectFeaturePolicy('translator') === false
      ? 'Permissions-Policy blocked built-in translation on this page.'
      : null,
  );
  const [copied, setCopied] = useState(false);
  const [changingLang, setChangingLang] = useState(false);
  const [loading, setLoading] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const windowIdRef = useRef<number | undefined>(undefined);
  const translatorSupported = getBrowserTranslatorApi() !== null;

  useEffect(() => {
    let cancelled = false;
    void getCurrentWindowId().then((winId) => {
      windowIdRef.current = winId;
    });

    const detectorAllowed = inspectFeaturePolicy('language-detector');

    void Promise.all([
      requestOverlayFrameSession('translator'),
      ctx.storage.get<TranslatorSettings>('settings', DEFAULT_TRANSLATOR_SETTINGS),
    ]).then(async ([sessionRes, savedSettings]) => {
      if (cancelled) return;
      const text = sessionRes.ok ? (sessionRes.selectionText ?? '') : '';
      setOriginalText(text);
      setTargetLang(
        savedSettings.defaultTargetLang || DEFAULT_TRANSLATOR_SETTINGS.defaultTargetLang,
      );
      setShowOriginal(savedSettings.showOriginalInOverlay);
      setLoading(false);

      const detectorApi = getBrowserLanguageDetectorApi();
      if (detectorApi && detectorAllowed !== false && text.trim()) {
        try {
          const avail = await detectorApi.availability();
          if (avail !== 'unavailable') {
            const det = await detectorApi.create();
            try {
              const found = await det.detect(text);
              const first = found.at(0);
              const top = first?.detectedLanguage;
              if (top && top !== 'und') {
                setDetectedLang((prev) => (cancelled ? prev : top));
              }
            } finally {
              det.destroy?.();
            }
          }
        } catch {
          // Keep fallback 'en'
        }
      }
    });

    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [ctx]);

  useEffect(() => {
    if (policyBlocked || inspectFeaturePolicy('translator') === false) {
      return;
    }
    const api = getBrowserTranslatorApi();
    if (!api) return;
    let cancelled = false;
    void api
      .availability({ sourceLanguage: detectedLang, targetLanguage: targetLang })
      .then((a) => {
        if (!cancelled) {
          setAvailability(a);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setAvailability(null);
          const formatted = formatTranslatorError(err);
          ctx.logError(err, 'translator.overlay.availability');
          if (formatted.name === 'NotAllowedError' || formatted.name === 'SecurityError') {
            setPolicyBlocked(true);
          }
          setErrorDetails(formatted.display);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ctx, detectedLang, policyBlocked, targetLang]);

  function handleTranslateClick(): void {
    setErrorDetails(null);
    const api = getBrowserTranslatorApi();
    if (!api) {
      setErrorDetails('Translation needs desktop Chrome with the built-in translator.');
      return;
    }
    if (inspectFeaturePolicy('translator') === false) {
      setPolicyBlocked(true);
      setErrorDetails('Permissions-Policy blocked built-in translation on this page.');
      return;
    }

    const userActivation = (navigator as { userActivation?: { isActive?: boolean } })
      .userActivation;
    const userActive = userActivation?.isActive ?? true;
    if (!userActive && (availability === 'downloadable' || availability === 'downloading')) {
      setErrorDetails(
        'NotAllowedError: User activation is required to download this language pack.',
      );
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

    // Direct call from click without any await before Translator.create()
    void api
      .create({
        sourceLanguage: detectedLang,
        targetLanguage: targetLang,
        signal: controller.signal,
        monitor(monitor) {
          monitor.addEventListener('downloadprogress', (evt) => {
            watchdog.reset();
            setDownloadProgress(computeDownloadProgressPercent(evt));
          });
        },
      })
      .then(async (tr) => {
        try {
          const out = await tr.translate(originalText);
          setTranslatedText(out);
          setAvailability('available');
          setDownloadProgress(null);
        } finally {
          tr.destroy?.();
        }
      })
      .catch((err: unknown) => {
        const formatted = formatTranslatorError(err);
        ctx.logError(err, 'translator.overlay.create');
        if (formatted.name === 'NotAllowedError' || formatted.name === 'SecurityError') {
          setPolicyBlocked(true);
        }
        const activationSuffix = userActive ? '' : ' (user activation inactive)';
        setErrorDetails(`${formatted.display}${activationSuffix}`);
        setDownloadProgress(null);
      })
      .finally(() => {
        watchdog.dispose();
        setTranslating(false);
      });
  }

  function handleOpenInSidePanel(): void {
    void setPendingSidePanelModule('translator');
    void ctx.storage.set('sidePanelDraft', {
      text: originalText,
      sourceLang: detectedLang,
      targetLang,
      createdAt: Date.now(),
    });
    void openSidePanelSync(windowIdRef.current).then((opened) => {
      if (opened) {
        void closeOverlayFrame('translator');
      } else {
        setErrorDetails(
          'Could not open side panel automatically. Click the LayersLift toolbar icon.',
        );
      }
    });
  }

  function close(): void {
    void closeOverlayFrame('translator');
  }

  if (loading) {
    return (
      <div style={{ padding: '14px' }}>
        <p style={{ margin: 0 }}>Preparing translator...</p>
      </div>
    );
  }

  const offerSidePanel =
    policyBlocked ||
    !translatorSupported ||
    availability === 'unavailable' ||
    errorDetails !== null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: '14px' }}>
          {getLanguageLabel(detectedLang)} &rarr; {getLanguageLabel(targetLang)}
        </strong>
        <Button onClick={close}>Close</Button>
      </div>

      {!translatorSupported ? (
        <Notice>Translation needs desktop Chrome with the built-in translator.</Notice>
      ) : null}

      {!policyBlocked && availability === 'unavailable' ? (
        <Notice tone="danger">This language pair is not available.</Notice>
      ) : null}

      {downloadProgress !== null ? (
        <div style={{ fontSize: '12px' }}>
          <div>Downloading language pack... ({downloadProgress}%)</div>
          <progress
            value={downloadProgress}
            max={100}
            style={{ width: '100%', accentColor: 'var(--sage)' }}
          />
        </div>
      ) : null}

      {errorDetails ? (
        <Notice tone="danger">
          <div>{errorDetails}</div>
          {!policyBlocked ? (
            <div style={{ fontSize: '12px', marginTop: '4px' }}>
              Check <code>chrome://on-device-translation-internals</code> if packs fail to download.
            </div>
          ) : null}
        </Notice>
      ) : null}

      {offerSidePanel ? (
        <div style={{ display: 'flex', gap: '8px' }}>
          <Button variant="primary" onClick={handleOpenInSidePanel}>
            Open in side panel
          </Button>
        </div>
      ) : null}

      {showOriginal ? (
        <div
          style={{
            fontSize: '12px',
            color: 'var(--ink-muted)',
            background: 'var(--paper)',
            padding: '8px',
            borderRadius: '8px',
            maxHeight: '56px',
            overflow: 'auto',
          }}
        >
          {originalText}
        </div>
      ) : null}

      {translatedText ? (
        <div
          style={{
            fontSize: '14px',
            background: 'var(--surface)',
            border: '1px solid var(--beige)',
            borderRadius: '8px',
            padding: '8px',
            maxHeight: '84px',
            overflow: 'auto',
          }}
        >
          {translatedText}
        </div>
      ) : null}

      {changingLang ? (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <label htmlFor="tr-ov-target" className="ll-sr-only">
            Target language
          </label>
          <select
            id="tr-ov-target"
            className="ll-input"
            value={targetLang}
            onChange={(e) => {
              setTargetLang(e.target.value);
              setTranslatedText('');
              setErrorDetails(null);
              setChangingLang(false);
            }}
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: '8px' }}>
        {translatedText ? (
          <Button
            variant="primary"
            onClick={() => {
              void copyText(translatedText).then((ok) => {
                if (ok) {
                  setCopied(true);
                  setTimeout(() => {
                    setCopied(false);
                  }, 1500);
                }
              });
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={
              !translatorSupported || translating || policyBlocked || availability === 'unavailable'
            }
            onClick={handleTranslateClick}
          >
            {translating ? 'Translating...' : errorDetails ? 'Retry' : 'Translate'}
          </Button>
        )}
        <Button
          onClick={() => {
            setChangingLang((v) => !v);
          }}
        >
          Change language
        </Button>
      </div>
    </div>
  );
}
