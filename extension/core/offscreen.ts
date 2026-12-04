export const OFFSCREEN_DOCUMENT_PATH = '/offscreen.html';

export interface OffscreenAdapter {
  hasDocument(url: string): Promise<boolean>;
  createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
  closeDocument(): Promise<void>;
  sendChime(): Promise<boolean>;
}

function createChromeOffscreenAdapter(): OffscreenAdapter {
  return {
    async hasDocument(documentUrl: string): Promise<boolean> {
      const runtime = (
        globalThis as {
          chrome?: {
            runtime?: {
              getContexts?: (filter: {
                contextTypes?: string[];
                documentUrls?: string[];
              }) => Promise<unknown[]>;
            };
          };
        }
      ).chrome?.runtime;
      if (runtime?.getContexts) {
        const contexts = await runtime.getContexts({
          contextTypes: ['OFFSCREEN_DOCUMENT'],
          documentUrls: [documentUrl],
        });
        return contexts.length > 0;
      }
      return false;
    },
    async createDocument(options): Promise<void> {
      const offscreenApi = (
        globalThis as {
          chrome?: {
            offscreen?: {
              createDocument?: (opts: {
                url: string;
                reasons: string[];
                justification: string;
              }) => Promise<void>;
            };
          };
        }
      ).chrome?.offscreen;
      if (!offscreenApi?.createDocument) {
        throw new Error('Offscreen API unavailable.');
      }
      await offscreenApi.createDocument(options);
    },
    async closeDocument(): Promise<void> {
      const offscreenApi = (
        globalThis as { chrome?: { offscreen?: { closeDocument?: () => Promise<void> } } }
      ).chrome?.offscreen;
      if (offscreenApi?.closeDocument) {
        await offscreenApi.closeDocument();
      }
    },
    async sendChime(): Promise<boolean> {
      const res = await chrome.runtime.sendMessage<
        { type: 'shell:offscreenPlayChime' },
        { ok?: boolean } | undefined
      >({
        type: 'shell:offscreenPlayChime',
      });
      return Boolean(res?.ok);
    },
  };
}

/**
 * Shared MV3 offscreen document coordinator (Chrome allows one offscreen document
 * per extension). Serializes creation and tears down idle audio documents cleanly.
 */
export class OffscreenAudioService {
  private readonly adapter: OffscreenAdapter;
  private creatingPromise: Promise<void> | null = null;
  private idleCloseTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(adapter?: OffscreenAdapter) {
    this.adapter = adapter ?? createChromeOffscreenAdapter();
  }

  private getOffscreenUrl(): string {
    const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
    return chromeGlobal?.runtime.getURL(OFFSCREEN_DOCUMENT_PATH) ?? OFFSCREEN_DOCUMENT_PATH;
  }

  private scheduleIdleClose(delayMs: number = 3_000): void {
    if (this.idleCloseTimer !== null) {
      clearTimeout(this.idleCloseTimer);
    }
    this.idleCloseTimer = setTimeout(() => {
      this.idleCloseTimer = null;
      void this.adapter.closeDocument().catch(() => undefined);
    }, delayMs);
  }

  async ensureAudioDocument(
    justification: string = 'Play short timer completion chimes cleanly in the background.',
  ): Promise<void> {
    if (this.idleCloseTimer !== null) {
      clearTimeout(this.idleCloseTimer);
      this.idleCloseTimer = null;
    }
    const url = this.getOffscreenUrl();
    if (await this.adapter.hasDocument(url)) {
      return;
    }
    if (!this.creatingPromise) {
      this.creatingPromise = this.adapter
        .createDocument({
          url: OFFSCREEN_DOCUMENT_PATH,
          reasons: ['AUDIO_PLAYBACK'],
          justification,
        })
        .catch(async (err: unknown) => {
          // Ignore duplicate creation race if document now exists.
          if (await this.adapter.hasDocument(url)) {
            return;
          }
          throw err;
        })
        .finally(() => {
          this.creatingPromise = null;
        });
    }
    await this.creatingPromise;
  }

  async playChime(idleCloseMs: number = 3_000): Promise<boolean> {
    try {
      await this.ensureAudioDocument();
      const ok = await this.adapter.sendChime();
      if (idleCloseMs > 0) {
        this.scheduleIdleClose(idleCloseMs);
      }
      return ok;
    } catch {
      return false;
    }
  }
}

export const offscreenAudio = new OffscreenAudioService();
