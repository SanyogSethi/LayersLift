export const CAPTURE_MIN_INTERVAL_MS = 550;

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Scales CSS-pixel coordinates by devicePixelRatio for cropping captured tab bitmaps.
 */
export function scaleCropRect(rect: PixelRect, devicePixelRatio: number): PixelRect {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return {
    x: Math.max(0, Math.round(rect.x * dpr)),
    y: Math.max(0, Math.round(rect.y * dpr)),
    width: Math.max(1, Math.round(rect.width * dpr)),
    height: Math.max(1, Math.round(rect.height * dpr)),
  };
}

/**
 * Serializes captureVisibleTab calls with a minimum spacing so Chrome's
 * MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND (2/sec) quota is not exceeded.
 */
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
