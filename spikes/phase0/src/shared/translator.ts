export interface TranslatorAvailabilityGlobal {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    signal?: AbortSignal;
    monitor?: (monitor: EventTarget) => void;
  }): Promise<{
    translate(text: string): Promise<string>;
    destroy?(): void;
  }>;
}

export interface LanguageDetectorGlobal {
  availability?(): Promise<string>;
  create(options?: { monitor?: (monitor: EventTarget) => void }): Promise<{
    detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]>;
    destroy?(): void;
  }>;
}

interface GlobalWithBuiltInAi {
  Translator?: TranslatorAvailabilityGlobal;
  LanguageDetector?: LanguageDetectorGlobal;
}

export interface AiProbeResult {
  context: string;
  hasTranslator: boolean;
  hasLanguageDetector: boolean;
  enToEsAvailability: string;
  enToZzAvailability: string;
  detectorAvailability: string;
  error?: string;
}

export interface DownloadProgressInfo {
  loaded: number;
  total: number;
  percent: number;
}

export interface FormattedError {
  name: string;
  message: string;
  formatted: string;
}

export const DEFAULT_TRANSLATE_TIMEOUT_MS = 60_000;

export const LANGUAGE_PACK_INSTALL_HELP =
  'Automatic download failed or timed out after 60s with no download progress. To install the language pack manually in Google Chrome, open chrome://on-device-translation-internals in a new tab, install the language pack for this pair, and then click Retry.';

export function formatErrorDetails(err: unknown): FormattedError {
  if (err instanceof Error) {
    const name = err.name || 'Error';
    const message = err.message || '(no message)';
    return { name, message, formatted: `${name}: ${message}` };
  }
  const message = String(err);
  return { name: 'UnknownError', message, formatted: `UnknownError: ${message}` };
}

export function computeDownloadPercent(loaded: number, total: number): number {
  if (Number.isFinite(total) && total > 0) {
    return Math.max(0, Math.min(100, Math.round((loaded / total) * 100)));
  }
  if (Number.isFinite(loaded) && loaded >= 0 && loaded <= 1) {
    return Math.round(loaded * 100);
  }
  return 0;
}

export async function probeBuiltInAi(context: string): Promise<AiProbeResult> {
  const g = globalThis as unknown as GlobalWithBuiltInAi;
  const hasTranslator = typeof g.Translator !== 'undefined';
  const hasLanguageDetector = typeof g.LanguageDetector !== 'undefined';

  let enToEsAvailability = 'api-missing';
  let enToZzAvailability = 'api-missing';
  let detectorAvailability = 'api-missing';
  let error: string | undefined;

  try {
    if (g.Translator) {
      enToEsAvailability = await g.Translator.availability({
        sourceLanguage: 'en',
        targetLanguage: 'es',
      });
      try {
        enToZzAvailability = await g.Translator.availability({
          sourceLanguage: 'en',
          targetLanguage: 'zz-invalid',
        });
      } catch (pairErr) {
        enToZzAvailability = `error:${formatErrorDetails(pairErr).formatted}`;
      }
    }
    if (g.LanguageDetector) {
      detectorAvailability = g.LanguageDetector.availability
        ? await g.LanguageDetector.availability()
        : 'present-no-availability-fn';
    }
  } catch (err) {
    error = formatErrorDetails(err).formatted;
  }

  return error === undefined
    ? {
        context,
        hasTranslator,
        hasLanguageDetector,
        enToEsAvailability,
        enToZzAvailability,
        detectorAvailability,
      }
    : {
        context,
        hasTranslator,
        hasLanguageDetector,
        enToEsAvailability,
        enToZzAvailability,
        detectorAvailability,
        error,
      };
}

/**
 * Runs LanguageDetector before the Translate click so the user's click handler
 * never awaits anything before Translator.create().
 */
export async function detectLanguageBeforeClick(text: string): Promise<string | null> {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  const g = globalThis as unknown as GlobalWithBuiltInAi;
  if (!g.LanguageDetector) {
    return null;
  }
  const detector = await g.LanguageDetector.create();
  const candidates = await detector.detect(trimmed);
  const top = candidates[0];
  if (!top || top.detectedLanguage === 'und') {
    return null;
  }
  return top.detectedLanguage;
}

/**
 * Calls Translator.create() synchronously inside the caller's click turn with zero
 * awaits beforehand so transient user activation is preserved for model downloads.
 * The inactivity timeout aborts only after timeoutMs (default 60s) with no downloadprogress.
 */
export function runDirectGestureTranslate(options: {
  sourceLanguage: string;
  targetLanguage: string;
  text: string;
  timeoutMs?: number;
  onProgress?: (info: DownloadProgressInfo) => void;
}): Promise<{ translated: string; sourceLanguage: string; targetLanguage: string }> {
  const g = globalThis as unknown as GlobalWithBuiltInAi;
  const translatorApi = g.Translator;
  if (!translatorApi) {
    const err = new Error(
      'Translator API is not present in this browser/context (requires Chrome 138+).',
    );
    err.name = 'UnsupportedBrowserError';
    return Promise.reject(err);
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TRANSLATE_TIMEOUT_MS;
  const abortController = new AbortController();

  return new Promise((resolve, reject) => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const resetInactivityTimer = (): void => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
      timerId = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        abortController.abort();
        const timeoutErr = new Error(
          `Timed out after ${String(Math.round(timeoutMs / 1000))}s with no download progress for ${options.sourceLanguage} -> ${options.targetLanguage}.`,
        );
        timeoutErr.name = 'TimeoutError';
        reject(timeoutErr);
      }, timeoutMs);
    };

    resetInactivityTimer();

    // Synchronously invoke Translator.create() before any await or async gap.
    const createPromise = translatorApi.create({
      sourceLanguage: options.sourceLanguage,
      targetLanguage: options.targetLanguage,
      signal: abortController.signal,
      monitor(monitor) {
        monitor.addEventListener('downloadprogress', (event) => {
          if (settled) {
            return;
          }
          resetInactivityTimer();
          const progressEvent = event as ProgressEvent;
          options.onProgress?.({
            loaded: progressEvent.loaded,
            total: progressEvent.total,
            percent: computeDownloadPercent(progressEvent.loaded, progressEvent.total),
          });
        });
      },
    });

    void createPromise
      .then((translator) => translator.translate(options.text))
      .then((translated) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimeout(timerId);
        }
        resolve({
          translated,
          sourceLanguage: options.sourceLanguage,
          targetLanguage: options.targetLanguage,
        });
      })
      .catch((err: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimeout(timerId);
        }
        reject(err instanceof Error ? err : new Error(String(err)));
      });
  });
}
