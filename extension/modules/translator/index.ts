import type { RegisteredModule } from '../../core/types';
import { translatorModuleDef } from './manifest';

export const translatorModule: RegisteredModule = {
  def: translatorModuleDef,
  contentScriptPath: '/translator-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
  loadSidePanelUi: () => import('./ui/PopupView'),
  loadOverlayUi: () => import('./ui/OverlayView'),
};
