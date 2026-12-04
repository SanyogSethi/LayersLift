import type { ModuleContext, ModuleDef } from '../../core/types';

export const readerModuleDef: ModuleDef = {
  id: 'reader',
  name: 'Distraction-Free Reader',
  mark: 'DR',
  description:
    'Display the main article or selected text inside a clean Shadow DOM overlay without altering the underlying page.',
  category: 'Reading',
  level: 1,
  permissions: [],
  surfaces: ['popup', 'overlay'],
  profiles: ['all', 'reading'],
  privacy: {
    reads: 'The main article content or current selection on the active tab when opened',
    stores: 'Font size, line width, image/link toggles under mod:reader:*',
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
