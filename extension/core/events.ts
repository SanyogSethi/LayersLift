type EventHandler<T = unknown> = (payload: T) => void | Promise<void>;

/**
 * Typed inter-module event bus (Section 8 "Links between modules").
 * Modules communicate through core events without importing each other.
 */
export class CoreEventBus {
  private readonly listeners = new Map<string, Set<EventHandler>>();

  on(eventName: string, handler: EventHandler): () => void {
    let set = this.listeners.get(eventName);
    if (!set) {
      set = new Set();
      this.listeners.set(eventName, set);
    }
    set.add(handler);
    return () => {
      set.delete(handler);
      if (set.size === 0) {
        this.listeners.delete(eventName);
      }
    };
  }

  async emit(eventName: string, payload: unknown): Promise<void> {
    const set = this.listeners.get(eventName);
    if (!set || set.size === 0) {
      return;
    }
    for (const handler of [...set]) {
      await Promise.resolve(handler(payload));
    }
  }
}

export const coreEvents = new CoreEventBus();
