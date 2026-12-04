export interface LanguageOption {
  code: string;
  label: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'zh', label: 'Chinese' },
];

export interface TranslatorSettings {
  defaultTargetLang: string;
  showOriginalInOverlay: boolean;
}

export const DEFAULT_TRANSLATOR_SETTINGS: TranslatorSettings = {
  defaultTargetLang: 'hi',
  showOriginalInOverlay: true,
};

export const DOWNLOAD_STALL_TIMEOUT_MS = 60_000;

export type BuiltInAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface TranslatorDownloadEvent {
  loaded: number;
  total?: number;
}

export interface BrowserTranslatorInstance {
  translate(input: string): Promise<string>;
  destroy?: () => void;
}

export interface BrowserTranslatorGlobal {
  availability(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<BuiltInAvailability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    signal?: AbortSignal;
    monitor?: (monitor: {
      addEventListener(
        type: 'downloadprogress',
        listener: (e: TranslatorDownloadEvent) => void,
      ): void;
    }) => void;
  }): Promise<BrowserTranslatorInstance>;
}

export interface BrowserLanguageDetectorGlobal {
  availability(): Promise<BuiltInAvailability>;
  create(): Promise<{
    detect(input: string): Promise<Array<{ detectedLanguage: string; confidence: number }>>;
    destroy?: () => void;
  }>;
}

export function getBrowserTranslatorApi(): BrowserTranslatorGlobal | null {
  const g = globalThis as { Translator?: BrowserTranslatorGlobal };
  return g.Translator && typeof g.Translator.create === 'function' ? g.Translator : null;
}

export function getBrowserLanguageDetectorApi(): BrowserLanguageDetectorGlobal | null {
  const g = globalThis as { LanguageDetector?: BrowserLanguageDetectorGlobal };
  return g.LanguageDetector && typeof g.LanguageDetector.create === 'function'
    ? g.LanguageDetector
    : null;
}

export function getLanguageLabel(code: string): string {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code)?.label ?? code.toUpperCase();
}

export function formatTranslatorError(err: unknown): {
  name: string;
  message: string;
  display: string;
} {
  if (err instanceof Error) {
    return {
      name: err.name || 'Error',
      message: err.message || 'Translation failed.',
      display: err.message ? `${err.name}: ${err.message}` : err.name,
    };
  }
  return {
    name: 'Error',
    message: String(err),
    display: String(err),
  };
}

/**
 * Normalizes `downloadprogress` (`0..1` fraction per W3C/Chrome API or byte ratio) to `0..100`.
 */
export function computeDownloadProgressPercent(evt: TranslatorDownloadEvent): number {
  if (typeof evt.total === 'number' && evt.total > 0) {
    return Math.max(0, Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
  }
  if (evt.loaded <= 1) {
    return Math.max(0, Math.min(100, Math.round(evt.loaded * 100)));
  }
  return Math.max(0, Math.min(100, Math.round(evt.loaded)));
}

export interface StallWatchdog {
  reset(): void;
  dispose(): void;
}

/**
 * Aborts `controller` only after `timeoutMs` (default 60s) with zero progress events.
 */
export function createStallWatchdog(
  controller: AbortController,
  timeoutMs: number = DOWNLOAD_STALL_TIMEOUT_MS,
): StallWatchdog {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort(
        new DOMException(
          'Language pack download stalled for 60 seconds with no progress.',
          'TimeoutError',
        ),
      );
    }, timeoutMs);
  };
  arm();
  return {
    reset: arm,
    dispose() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
