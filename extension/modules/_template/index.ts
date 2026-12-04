import type { RegisteredModule } from '../../core/types';
import { templateBackground } from './background';
import { templateModuleDef } from './manifest';

export const templateModule: RegisteredModule = {
  def: templateModuleDef,
  background: templateBackground,
  loadPopupUi: () => import('./ui/PopupView'),
};
