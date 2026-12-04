import type { ModuleContext, ModuleDef } from '../../core/types';

export const jsonFormatModuleDef: ModuleDef = {
  id: 'json-format',
  name: 'JSON Formatter',
  mark: 'JF',
  description:
    'Validate, format, minify, search, and inspect JSON locally — including large files in a Web Worker.',
  category: 'Developer',
  level: 1,
  permissions: [],
  surfaces: ['popup'],
  profiles: ['all', 'developer'],
  privacy: {
    reads: 'The active tab text only when you click Format JSON on this tab',
    stores: 'Indent, sort-keys, and line-wrap preferences under mod:json-format:*',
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
