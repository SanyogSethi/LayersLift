import type { RegisteredModule } from '../../core/types';
import { readAloudBackground } from './background';
import { readAloudModuleDef } from './manifest';

export const readAloudModule: RegisteredModule = {
  def: readAloudModuleDef,
  background: readAloudBackground,
  contentScriptPath: '/read-aloud-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
  loadSidePanelUi: () => import('./ui/PopupView'),
  loadOverlayUi: () => import('./ui/OverlayView'),
};
