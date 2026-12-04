import type { RegisteredModule } from '../../core/types';
import { fontIdModuleDef } from './manifest';

export const fontIdModule: RegisteredModule = {
  def: fontIdModuleDef,
  contentScriptPath: '/font-id-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
};
