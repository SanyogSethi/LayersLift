import type { RegisteredModule } from '../../core/types';
import { techStackDef } from './manifest';

export const techStackModule: RegisteredModule = {
  def: techStackDef,
  loadPopupUi: () => import('./ui/PopupView'),
};
