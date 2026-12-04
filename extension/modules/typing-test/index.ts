import type { RegisteredModule } from '../../core/types';
import { typingTestModuleDef } from './manifest';

export const typingTestModule: RegisteredModule = {
  def: typingTestModuleDef,
  contentScriptPath: '/typing-test-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
  loadOverlayUi: () => import('./ui/OverlayView'),
};
