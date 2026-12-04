import type { ModuleDef } from '../../core/types';

export const techStackDef: ModuleDef = {
  id: 'tech-stack',
  name: 'Website Tech Stack Detector',
  description:
    'Scan the current page on click to detect frameworks, CMSs, libraries, and analytics with evidence.',
  mark: 'TS',
  category: 'Developer',
  level: 1,
  permissions: [],
  requiresSiteAccess: false,
  surfaces: ['popup'],
  privacy: {
    reads:
      'Page globals, DOM markers, meta tags, and script URLs on the active tab only when you click Scan this page. Response headers are not checked.',
    stores: 'Saved scan per open tab URL and display settings under mod:tech-stack:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: false,
      contextMenu: false,
    },
  },
  async enable() {
    // L1: scans only on explicit user click inside popup.
  },
  async disable() {
    // No background listeners or page injections to remove.
  },
  async remove(ctx) {
    await ctx.storage.clearAll();
  },
};
