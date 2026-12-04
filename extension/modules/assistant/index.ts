import type { RegisteredModule } from '../../core/types';
import { assistantBackground } from './background';
import { assistantModuleDef } from './manifest';

export const assistantModule: RegisteredModule = {
  def: assistantModuleDef,
  background: assistantBackground,
  contentScriptPath: '/assistant-content.js',
  loadSidePanelUi: () => import('./ui/SidePanelView'),
};
