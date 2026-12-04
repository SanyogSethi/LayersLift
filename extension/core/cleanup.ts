/**
 * Tracks disposable side effects (DOM nodes, AbortController listeners,
 * observers, and timers) so module disable/cleanup leaves zero active work.
 */
export class CleanupScope {
  private readonly controller = new AbortController();
  private readonly nodes = new Set<Element>();
  private readonly observers = new Set<{ disconnect(): void }>();
  private readonly callbacks = new Set<() => void>();
  private disposed = false;

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  trackNode<T extends Element>(node: T): T {
    this.nodes.add(node);
    return node;
  }

  trackObserver<T extends { disconnect(): void }>(observer: T): T {
    this.observers.add(observer);
    return observer;
  }

  trackInterval(handler: () => void, ms: number): void {
    const id = setInterval(handler, ms);
    this.callbacks.add(() => {
      clearInterval(id);
    });
  }

  trackTimeout(handler: () => void, ms: number): void {
    const id = setTimeout(handler, ms);
    this.callbacks.add(() => {
      clearTimeout(id);
    });
  }

  onCleanup(fn: () => void): void {
    this.callbacks.add(fn);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.controller.abort();
    for (const observer of this.observers) {
      observer.disconnect();
    }
    this.observers.clear();
    for (const node of this.nodes) {
      node.remove();
    }
    this.nodes.clear();
    for (const fn of this.callbacks) {
      fn();
    }
    this.callbacks.clear();
  }
}
