import type { ModuleContext, ModuleDef } from '../../core/types';

export const templateModuleDef: ModuleDef = {
  id: 'template-example',
  name: 'Module Template',
  mark: 'MT',
  description: 'Starter template demonstrating the frozen ModuleDef contract.',
  category: 'Daily Use',
  level: 0,
  permissions: [],
  surfaces: ['popup'],
  privacy: {
    reads: 'Nothing',
    stores: 'Local settings under mod:template-example:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: false,
      contextMenu: false,
    },
  },
  async enable(ctx: ModuleContext): Promise<void> {
    await ctx.storage.set('enabledAt', Date.now());
  },
  async disable(ctx: ModuleContext): Promise<void> {
    await ctx.alarms.clearAll();
  },
  async remove(ctx: ModuleContext): Promise<void> {
    await ctx.storage.clearAll();
  },
};
