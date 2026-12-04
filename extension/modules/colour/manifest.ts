import type { ModuleContext, ModuleDef } from '../../core/types';

export const colourModuleDef: ModuleDef = {
  id: 'colour',
  name: 'Colour Picker',
  mark: 'CP',
  description:
    'Pick any pixel colour with Chrome EyeDropper, inspect HEX/RGB/HSL values, check contrast, and keep recent swatches.',
  category: 'Developer',
  level: 1,
  permissions: [],
  surfaces: ['popup'],
  profiles: ['all', 'developer'],
  privacy: {
    reads: 'A single screen pixel only when you click Pick a colour and choose one',
    stores: 'Recent colour swatches and format preferences under mod:colour:*',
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
