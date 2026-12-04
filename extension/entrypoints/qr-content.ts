import { registerModuleOverlayContentScript } from '../core/overlay';

export default defineUnlistedScript(() => {
  registerModuleOverlayContentScript('qr', {
    frameTitle: 'LayersLift QR Code',
    width: 380,
    height: 196,
  });
});
