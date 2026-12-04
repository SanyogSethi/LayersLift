import { registerModuleOverlayContentScript } from '../core/overlay';

export default defineUnlistedScript(() => {
  registerModuleOverlayContentScript('translator', {
    frameTitle: 'LayersLift Translator',
    width: 400,
    height: 330,
  });
});
