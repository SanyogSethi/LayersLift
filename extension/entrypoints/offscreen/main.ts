import { isRuntimeMessage } from '../../core/messaging';

async function playShortOffscreenChime(): Promise<void> {
  const win = globalThis as unknown as { AudioContext?: typeof AudioContext };
  if (!win.AudioContext) {
    return;
  }
  const ctx = new win.AudioContext();
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.52);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.54);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 600);
    });
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !isRuntimeMessage(raw)) {
    return false;
  }
  if (raw.type === 'shell:offscreenPlayChime') {
    void playShortOffscreenChime()
      .then(() => {
        sendResponse({ ok: true });
      })
      .catch(() => {
        sendResponse({ ok: false });
      });
    return true;
  }
  return false;
});
