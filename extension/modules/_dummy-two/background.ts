import { createVerificationBackgroundHandlers } from '../../core/testModuleSupport';
import type { ModuleBackgroundHandlers } from '../../core/types';

export const dummyTwoBackground: ModuleBackgroundHandlers =
  createVerificationBackgroundHandlers('dummy-two');
