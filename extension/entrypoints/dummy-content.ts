import { registerOverlayTestContentScript } from '../core/overlay';

export default defineUnlistedScript(() => {
  registerOverlayTestContentScript('dummy', 'LayersLift Dummy Isolated Overlay');
});
