import { createVerificationLifecycleHandlers } from '../../core/testModuleSupport';
import type { ModuleDef } from '../../core/types';

export const dummyTwoModuleDef: ModuleDef = {
  id: 'dummy-two',
  name: 'Dummy Two Verification Module',
  mark: 'D2',
  description:
    'Second Phase 1 verification module used to prove multi-module isolation, locks, and cleanup.',
  category: 'Productivity',
  level: 1,
  permissions: [],
  surfaces: ['popup', 'page', 'overlay'],
  contextMenus: [
    {
      id: 'open-overlay',
      title: 'Dummy Two: Open isolated overlay',
      contexts: ['selection', 'page'],
    },
  ],
  privacy: {
    reads: 'Selected text only when you click',
    stores: 'Counter, alarm ticks, and notes under mod:dummy-two:*',
    sends: 'Nothing leaves your device',
    addsToChrome: {
      sidePanel: false,
      contextMenu: true,
    },
  },
  ...createVerificationLifecycleHandlers('dummy-two module'),
};
