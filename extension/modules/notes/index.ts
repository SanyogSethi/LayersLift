import type { RegisteredModule } from '../../core/types';
import { notesModuleDef } from './manifest';

export const notesModule: RegisteredModule = {
  def: notesModuleDef,
  loadPopupUi: () => import('./ui/PopupView'),
  loadSidePanelUi: () => import('./ui/PopupView'),
};
