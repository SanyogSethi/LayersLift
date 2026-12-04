import type { RegisteredModule } from '../../core/types';
import { jsonFormatModuleDef } from './manifest';

export const jsonFormatModule: RegisteredModule = {
  def: jsonFormatModuleDef,
  contentScriptPath: '/json-format-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
};
