import { createVerificationBackgroundHandlers } from '../../core/testModuleSupport';
import type { ModuleBackgroundHandlers } from '../../core/types';

export const dummyBackground: ModuleBackgroundHandlers =
  createVerificationBackgroundHandlers('dummy');
