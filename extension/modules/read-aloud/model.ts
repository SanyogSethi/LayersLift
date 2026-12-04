export type ReadAloudStatus = 'idle' | 'playing' | 'paused' | 'stopped';

export interface ReadAloudSettings {
  voiceName: string;
  rate: number;
  highlightSentence: boolean;
  scrollWithVoice: boolean;
  readImageAlts: boolean;
}

export const DEFAULT_READ_ALOUD_SETTINGS: ReadAloudSettings = {
  voiceName: '',
  rate: 1.0,
  highlightSentence: true,
  scrollWithVoice: true,
  readImageAlts: false,
};

export interface ReadAloudSessionState {
  status: ReadAloudStatus;
  tabId: number | null;
  scope: 'page' | 'selection';
  sentences: string[];
  currentIndex: number;
  statusMessage: string | null;
  errorMessage: string | null;
  settings: ReadAloudSettings;
}

export function createInitialReadAloudState(): ReadAloudSessionState {
  return {
    status: 'idle',
    tabId: null,
    scope: 'page',
    sentences: [],
    currentIndex: 0,
    statusMessage: null,
    errorMessage: null,
    settings: { ...DEFAULT_READ_ALOUD_SETTINGS },
  };
}

export function sanitizeReadAloudSettings(raw?: Partial<ReadAloudSettings>): ReadAloudSettings {
  const rate =
    typeof raw?.rate === 'number' && Number.isFinite(raw.rate)
      ? Math.max(0.5, Math.min(2.5, Math.round(raw.rate * 100) / 100))
      : DEFAULT_READ_ALOUD_SETTINGS.rate;
  return {
    voiceName: typeof raw?.voiceName === 'string' ? raw.voiceName : '',
    rate,
    highlightSentence:
      typeof raw?.highlightSentence === 'boolean'
        ? raw.highlightSentence
        : DEFAULT_READ_ALOUD_SETTINGS.highlightSentence,
    scrollWithVoice:
      typeof raw?.scrollWithVoice === 'boolean'
        ? raw.scrollWithVoice
        : DEFAULT_READ_ALOUD_SETTINGS.scrollWithVoice,
    readImageAlts:
      typeof raw?.readImageAlts === 'boolean'
        ? raw.readImageAlts
        : DEFAULT_READ_ALOUD_SETTINGS.readImageAlts,
  };
}

export function splitReadableSentences(rawText: string): string[] {
  const clean = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!clean) return [];

  const blocks = clean.split('\n');
  const sentences: string[] = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/(?<=[.!?])\s+/);
    for (const p of parts) {
      const s = p.trim();
      if (s.length > 0 && /[a-zA-Z0-9\p{L}\p{N}]/u.test(s)) {
        sentences.push(s);
      }
    }
  }
  return sentences;
}

export function computeReadAloudProgressPercent(currentIndex: number, total: number): number {
  if (total <= 0) return 0;
  const clamped = Math.max(0, Math.min(total - 1, currentIndex));
  return Math.round(((clamped + 1) / total) * 100);
}
