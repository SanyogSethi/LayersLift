import { registerOverlayTestContentScript } from '../core/overlay';

export default defineUnlistedScript(() => {
  registerOverlayTestContentScript('dummy-two', 'LayersLift Dummy Two Isolated Overlay');
});
