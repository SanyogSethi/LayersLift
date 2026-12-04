import type { ModuleContext, ModuleDef } from '../../core/types';

export const qrModuleDef: ModuleDef = {
  id: 'qr',
  name: 'QR Code Generator',
  mark: 'QR',
  description:
    'Generate local QR codes from the active tab URL, custom text, or right-clicked links and selections.',
  category: 'Daily Use',
  level: 1,
  permissions: [],
  surfaces: ['popup', 'overlay'],
  profiles: ['all'],
  contextMenus: [
    {
      id: 'qr-link',
      title: 'QR code for this link',
      contexts: ['link'],
    },
    {
      id: 'qr-selection',
      title: 'QR code for selection',
      contexts: ['selection'],
    },
    {
      id: 'qr-page',
      title: 'QR code for this page',
      contexts: ['page'],
    },
  ],
  privacy: {
    reads: 'The current tab URL or right-clicked link/selection when triggered',
    stores: 'Size, error correction, and quiet-zone preferences under mod:qr:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: false,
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
