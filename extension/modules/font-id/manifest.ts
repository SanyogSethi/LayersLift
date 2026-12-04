import type { ModuleContext, ModuleDef } from '../../core/types';

export const fontIdModuleDef: ModuleDef = {
  id: 'font-id',
  name: 'Font Identifier',
  mark: 'FI',
  description:
    'Inspect rendered typography on the active tab by hovering or scanning page headings, body text, and code blocks.',
  category: 'Developer',
  level: 1,
  permissions: [],
  surfaces: ['popup'],
  profiles: ['all', 'developer'],
  privacy: {
    reads: 'Computed font styles of visible elements on the active tab when activated',
    stores: 'Last inspected font snippet under mod:font-id:*',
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
