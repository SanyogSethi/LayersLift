export interface TtsVoiceInfo {
  voiceName: string;
  lang?: string;
  remote?: boolean;
}

export interface SpeakOptions {
  rate?: number;
  voiceName?: string;
  lang?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onInterrupted?: () => void;
  onError?: (message: string) => void;
}

function getChromeTts(): typeof chrome.tts | undefined {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  return chromeGlobal?.tts;
}

export function isTtsSupported(): boolean {
  return typeof getChromeTts()?.speak === 'function';
}

export async function getAvailableTtsVoices(): Promise<TtsVoiceInfo[]> {
  const tts = getChromeTts();
  if (!tts) {
    return [];
  }
  const voices = await tts.getVoices();
  return voices
    .filter(
      (v): v is chrome.tts.TtsVoice & { voiceName: string } => typeof v.voiceName === 'string',
    )
    .map((v) => ({
      voiceName: v.voiceName,
      ...(v.lang !== undefined ? { lang: v.lang } : {}),
      ...(v.remote !== undefined ? { remote: v.remote } : {}),
    }));
}

export async function speakTtsUtterance(text: string, options: SpeakOptions = {}): Promise<void> {
  const tts = getChromeTts();
  if (!tts) {
    options.onError?.('Chrome text-to-speech is unavailable in this environment.');
    return;
  }

  await tts.speak(text, {
    ...(options.rate !== undefined ? { rate: options.rate } : {}),
    ...(options.voiceName ? { voiceName: options.voiceName } : {}),
    ...(options.lang ? { lang: options.lang } : {}),
    onEvent(event) {
      switch (event.type) {
        case 'start':
          options.onStart?.();
          break;
        case 'end':
          options.onEnd?.();
          break;
        case 'interrupted':
        case 'cancelled':
          options.onInterrupted?.();
          break;
        case 'error':
          options.onError?.(event.errorMessage ?? 'Speech playback failed.');
          break;
        default:
          break;
      }
    },
  });
}

export function stopTtsSpeech(): void {
  try {
    getChromeTts()?.stop();
  } catch {
    // Ignore stop errors if no active utterance
  }
}

export function pauseTtsSpeech(): void {
  try {
    getChromeTts()?.pause();
  } catch {
    // Ignore pause errors
  }
}

export function resumeTtsSpeech(): void {
  try {
    getChromeTts()?.resume();
  } catch {
    // Ignore resume errors
  }
}
