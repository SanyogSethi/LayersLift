import type { RegisteredModule } from '../../core/types';
import { dummyTwoBackground } from './background';
import { dummyTwoModuleDef } from './manifest';

export const dummyTwoModule: RegisteredModule = {
  def: dummyTwoModuleDef,
  background: dummyTwoBackground,
  contentScriptPath: '/dummy-two-content.js',
  loadPopupUi: () => import('./ui/PopupView'),
};
