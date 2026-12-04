import type { ModuleContext, ModuleDef } from '../../core/types';
import {
  attachReadAloudTabLifecycle,
  clearReadAloudSession,
  detachReadAloudLifecycle,
  ensureReadAloudSessionInitialized,
} from './background';

export const readAloudModuleDef: ModuleDef = {
  id: 'read-aloud',
  name: 'Read Aloud',
  mark: 'RA',
  description:
    'Listen to the current page or selected text sentence by sentence using Chrome text-to-speech.',
  category: 'Daily Use',
  level: 1,
  permissions: ['tts'],
  surfaces: ['popup', 'sidepanel', 'overlay'],
  profiles: ['all', 'reading'],
  contextMenus: [
    {
      id: 'read-selection',
      title: 'Read selection aloud',
      contexts: ['selection'],
    },
  ],
  privacy: {
    reads: 'Visible page text or selection on the active tab when Play or right-click is used',
    stores: 'Voice, playback speed, and highlight settings under mod:read-aloud:*',
    sends: 'Nothing outside your browser voice engine',
    addsToChrome: {
      sidePanel: true,
      contextMenu: true,
    },
  },
  async enable(ctx: ModuleContext): Promise<void> {
    attachReadAloudTabLifecycle(ctx);
    await ensureReadAloudSessionInitialized();
  },
  async disable(ctx: ModuleContext): Promise<void> {
    detachReadAloudLifecycle(ctx);
    await clearReadAloudSession();
  },
  async remove(ctx: ModuleContext): Promise<void> {
    detachReadAloudLifecycle(ctx);
    await clearReadAloudSession();
    await ctx.storage.clearAll();
  },
};
