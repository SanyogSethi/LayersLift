import { registerModuleOverlayContentScript } from '../core/overlay';

export default defineUnlistedScript(() => {
  registerModuleOverlayContentScript('typing-test', {
    frameTitle: 'LayersLift Typing Speed Test',
    width: 580,
    height: 430,
    trackTypingTestLock: true,
  });
});
