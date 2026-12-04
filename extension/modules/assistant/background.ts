import type { ModuleBackgroundHandlers } from '../../core/types';

export const assistantBackground: ModuleBackgroundHandlers = {
  async onMessage(ctx, type, payload) {
    if (type === 'saveToNotes') {
      const p = payload as { title?: unknown; body?: unknown } | undefined;
      const title =
        typeof p?.title === 'string' && p.title.trim() ? p.title.trim() : 'AI Assistant';
      const body = typeof p?.body === 'string' ? p.body.trim() : '';
      if (!body) {
        return { ok: false, error: 'Nothing to save.' };
      }
      await ctx.events.emit('notes:save', { title, body });
      return { ok: true };
    }
    return { ok: false, error: `Unknown assistant action: ${type}` };
  },
};
