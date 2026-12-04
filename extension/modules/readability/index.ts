import type { RegisteredModule } from '../../core/types';
import { readabilityModuleDef } from './manifest';

export const readabilityModule: RegisteredModule = {
  def: readabilityModuleDef,
  contentScriptPath: '/readability-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
};
