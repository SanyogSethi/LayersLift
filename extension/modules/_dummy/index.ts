import type { RegisteredModule } from '../../core/types';
import { dummyBackground } from './background';
import { dummyModuleDef } from './manifest';

export const dummyModule: RegisteredModule = {
  def: dummyModuleDef,
  background: dummyBackground,
  contentScriptPath: '/dummy-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
  loadSidePanelUi: () => import('./ui/SidePanelView'),
};
