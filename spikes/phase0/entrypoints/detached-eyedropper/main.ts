interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperConstructor {
  new (): { open(): Promise<EyeDropperResult> };
}

const swatch = document.getElementById('detached-swatch') as HTMLDivElement;
const output = document.getElementById('detached-output') as HTMLPreElement;

document.getElementById('detached-pick')?.addEventListener('click', () => {
  void (async () => {
    const EyeDropperApi = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropperApi) {
      output.textContent = 'EyeDropper API not supported.';
      return;
    }
    try {
      const result = await new EyeDropperApi().open();
      swatch.style.backgroundColor = result.sRGBHex;
      const log = { status: 'resolved', sRGBHex: result.sRGBHex, resolvedAt: Date.now() };
      await chrome.storage.local.set({ spike5DetachedLog: log });
      output.textContent = JSON.stringify(log, null, 2);
    } catch (err) {
      const log = {
        status: 'error',
        message: err instanceof Error ? err.message : String(err),
      };
      await chrome.storage.local.set({ spike5DetachedLog: log });
      output.textContent = JSON.stringify(log, null, 2);
    }
  })();
});
