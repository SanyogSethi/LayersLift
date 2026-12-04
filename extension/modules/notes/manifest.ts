import type { ModuleContext, ModuleDef } from '../../core/types';
import { createNoteItem, type NoteItem } from './model';

let unsubscribeSaveEvent: (() => void) | null = null;

export const notesModuleDef: ModuleDef = {
  id: 'notes',
  name: 'Quick Notes',
  mark: 'QN',
  description: 'Capture, search, pin, and export quick notes stored locally on your device.',
  category: 'Daily Use',
  level: 0,
  permissions: [],
  surfaces: ['popup', 'sidepanel'],
  profiles: ['all', 'reading'],
  privacy: {
    reads: 'Nothing on webpages unless another module explicitly sends a snippet to Notes',
    stores: 'Notes and sort order under mod:notes:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: true,
      contextMenu: false,
    },
  },
  enable(ctx: ModuleContext): Promise<void> {
    unsubscribeSaveEvent?.();
    unsubscribeSaveEvent = ctx.events.on('notes:save', async (payload) => {
      if (typeof payload !== 'object' || payload === null) {
        return;
      }
      const p = payload as { title?: unknown; body?: unknown };
      const title = typeof p.title === 'string' ? p.title : 'Saved clip';
      const body = typeof p.body === 'string' ? p.body : '';
      if (!body.trim() && !title.trim()) {
        return;
      }
      const existing = await ctx.storage.get<NoteItem[]>('items', []);
      const created = createNoteItem({ title, body });
      await ctx.storage.set('items', [created, ...existing]);
    });
    return Promise.resolve();
  },
  disable(): Promise<void> {
    unsubscribeSaveEvent?.();
    unsubscribeSaveEvent = null;
    return Promise.resolve();
  },
  async remove(ctx: ModuleContext): Promise<void> {
    unsubscribeSaveEvent?.();
    unsubscribeSaveEvent = null;
    await ctx.storage.clearAll();
  },
};
