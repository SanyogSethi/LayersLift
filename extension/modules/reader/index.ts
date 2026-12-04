import type { RegisteredModule } from '../../core/types';
import { readerModuleDef } from './manifest';

export const readerModule: RegisteredModule = {
  def: readerModuleDef,
  contentScriptPath: '/reader-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
  loadOverlayUi: () => import('./ui/OverlayView'),
};
