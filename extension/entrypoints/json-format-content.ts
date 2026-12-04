export default defineUnlistedScript(() => {
  const globalKey = Symbol.for('layerslift.contentRegistered.json-format');
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[globalKey]) {
    return;
  }
  g[globalKey] = true;

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || typeof raw !== 'object' || raw === null) {
      return false;
    }
    const msg = raw as { type?: unknown; moduleId?: unknown };

    if (msg.type === 'shell:cleanupModule' && msg.moduleId === 'json-format') {
      sendResponse({ ok: true, cleaned: true });
      return false;
    }

    if (msg.type === 'mod:json-format:extractTabJson') {
      const pre = document.querySelector('body > pre');
      const rawText = pre ? pre.textContent : document.body.innerText || document.body.textContent;
      sendResponse({ ok: true, text: rawText.trim() });
      return false;
    }

    return false;
  });
});
