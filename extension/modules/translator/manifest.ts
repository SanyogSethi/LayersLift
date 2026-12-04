import type { ModuleContext, ModuleDef } from '../../core/types';

export const translatorModuleDef: ModuleDef = {
  id: 'translator',
  name: 'Universal Translator',
  mark: 'UT',
  description:
    'Translate selected text or typed snippets on your device using desktop Chrome built-in AI translation.',
  category: 'Daily Use',
  level: 1,
  permissions: ['tts'],
  surfaces: ['popup', 'overlay', 'sidepanel'],
  profiles: ['all', 'reading'],
  contextMenus: [
    {
      id: 'translate-selection',
      title: 'Translate selection',
      contexts: ['selection'],
    },
  ],
  privacy: {
    reads: 'Only text you type or right-click and choose to translate',
    stores: 'Default target language and overlay display setting under mod:translator:*',
    sends: 'Nothing leaves your device (uses Chrome built-in on-device language packs)',
    addsToChrome: {
      sidePanel: true,
      contextMenu: true,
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
