import type { RegisteredModule } from '../../core/types';
import { qrModuleDef } from './manifest';

export const qrModule: RegisteredModule = {
  def: qrModuleDef,
  contentScriptPath: '/qr-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
  loadOverlayUi: () => import('./ui/OverlayView'),
};
