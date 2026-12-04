import type { ModuleContext, ModuleDef } from '../../core/types';

export const typingTestModuleDef: ModuleDef = {
  id: 'typing-test',
  name: 'Typing Speed Test',
  mark: 'TT',
  description:
    'Turn any right-clicked text selection on a page into an isolated live typing speed test.',
  category: 'Productivity',
  level: 1,
  permissions: [],
  surfaces: ['overlay', 'popup'],
  contextMenus: [
    {
      id: 'start-typing-test',
      title: 'Typing test',
      contexts: ['selection'],
    },
  ],
  profiles: ['all'],
  privacy: {
    reads: 'Selected text only when you right-click and choose Typing test',
    stores: 'Recent test summary under mod:typing-test:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: false,
      contextMenu: true,
    },
  },
  enable(): Promise<void> {
    return Promise.resolve();
  },
  disable(ctx: ModuleContext): Promise<void> {
    ctx.locks.release('keyboard-focus');
    return Promise.resolve();
  },
  async remove(ctx: ModuleContext): Promise<void> {
    ctx.locks.release('keyboard-focus');
    await ctx.storage.clearAll();
  },
};
