import { createVerificationLifecycleHandlers } from '../../core/testModuleSupport';
import type { ModuleDef } from '../../core/types';

export const dummyModuleDef: ModuleDef = {
  id: 'dummy',
  name: 'Dummy Verification Module',
  mark: 'DM',
  description:
    'Phase 1 reference module used to verify lifecycle, overlay, storage, and isolation.',
  category: 'Developer',
  level: 1,
  permissions: [],
  surfaces: ['popup', 'sidepanel', 'overlay'],
  contextMenus: [
    {
      id: 'open-overlay',
      title: 'Dummy: Open isolated overlay',
      contexts: ['selection', 'page'],
    },
  ],
  privacy: {
    reads: 'Selected text only when you click',
    stores: 'Counter and notes under mod:dummy:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: true,
      contextMenu: true,
    },
  },
  ...createVerificationLifecycleHandlers('dummy module'),
};
