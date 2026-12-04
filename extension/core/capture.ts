import { MISSING_ACTIVE_TAB_MESSAGE, isMissingAccessError } from './restricted';

export const CAPTURE_MIN_INTERVAL_MS = 550;

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function scaleCropRect(rect: PixelRect, devicePixelRatio: number): PixelRect {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return {
    x: Math.max(0, Math.round(rect.x * dpr)),
    y: Math.max(0, Math.round(rect.y * dpr)),
    width: Math.max(1, Math.round(rect.width * dpr)),
    height: Math.max(1, Math.round(rect.height * dpr)),
  };
}

export class CaptureQueue {
  private lastRunAt = 0;
  private tail: Promise<void> = Promise.resolve();
  private readonly minIntervalMs: number;
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(options?: {
    minIntervalMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  }) {
    this.minIntervalMs = options?.minIntervalMs ?? CAPTURE_MIN_INTERVAL_MS;
    this.nowFn = options?.now ?? (() => Date.now());
    this.sleepFn = options?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      const elapsed = this.nowFn() - this.lastRunAt;
      if (this.lastRunAt > 0 && elapsed < this.minIntervalMs) {
        await this.sleepFn(this.minIntervalMs - elapsed);
      }
      this.lastRunAt = this.nowFn();
      return task();
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export const sharedCaptureQueue = new CaptureQueue();

export async function captureVisibleTabSafely(
  windowId: number,
  queue: CaptureQueue = sharedCaptureQueue,
): Promise<{ ok: true; dataUrl: string } | { ok: false; missingAccess: boolean; error: string }> {
  try {
    const dataUrl = await queue.enqueue(() =>
      chrome.tabs.captureVisibleTab(windowId, { format: 'png' }),
    );
    return { ok: true, dataUrl };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const missingAccess = isMissingAccessError(message);
    return {
      ok: false,
      missingAccess,
      error: missingAccess ? MISSING_ACTIVE_TAB_MESSAGE : message,
    };
  }
}
