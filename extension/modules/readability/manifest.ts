import type { ModuleContext, ModuleDef } from '../../core/types';

export const readabilityModuleDef: ModuleDef = {
  id: 'readability',
  name: 'Readability Analyzer',
  mark: 'RS',
  description:
    'Calculate English Flesch Reading Ease, grade level, reading time, and highlight likely key details or long sentences on the main article.',
  category: 'Reading',
  level: 1,
  permissions: [],
  surfaces: ['popup'],
  profiles: ['all', 'reading'],
  privacy: {
    reads: 'Visible text or current selection on the active tab when opened',
    stores: 'Long-sentence threshold and reading speed under mod:readability:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: false,
      contextMenu: false,
    },
  },
  enable(): Promise<void> {
    return Promise.resolve();
  },
  disable(): Promise<void> {
    return Promise.resolve();
  },
  async remove(ctx: ModuleContext): Promise<void> {
    await ctx.storage.clearAll();
  },
};
