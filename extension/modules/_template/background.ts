import type { ModuleBackgroundHandlers } from '../../core/types';

export const templateBackground: ModuleBackgroundHandlers = {
  async onMessage(ctx, type) {
    if (type === 'ping') {
      const enabledAt = await ctx.storage.get<number | null>('enabledAt', null);
      return { ok: true, enabledAt };
    }
    return { ok: false };
  },
};
