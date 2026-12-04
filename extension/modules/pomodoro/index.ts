import type { RegisteredModule } from '../../core/types';
import { pomodoroBackground } from './background';
import { pomodoroModuleDef } from './manifest';

export const pomodoroModule: RegisteredModule = {
  def: pomodoroModuleDef,
  background: pomodoroBackground,
  loadPopupUi: () => import('./ui/PopupView'),
};
