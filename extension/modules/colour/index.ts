import type { RegisteredModule } from '../../core/types';
import { colourModuleDef } from './manifest';

export const colourModule: RegisteredModule = {
  def: colourModuleDef,
  loadPopupUi: () => import('./ui/PopupView'),
};
