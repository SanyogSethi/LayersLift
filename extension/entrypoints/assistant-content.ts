import { extractDocumentPageText } from '../core/pageText';

export default defineUnlistedScript(() => {
  const flag = Symbol.for('layerslift.contentRegistered.assistant');
  const holder = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (holder[flag]) {
    return;
  }
  holder[flag] = true;

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || typeof raw !== 'object' || raw === null) {
      return false;
    }
    const msg = raw as { type?: unknown; moduleId?: unknown };

    if (msg.type === 'shell:cleanupModule' && msg.moduleId === 'assistant') {
      sendResponse({ ok: true, cleaned: true });
      return false;
    }

    if (msg.type === 'mod:assistant:extractPage') {
      const extracted = extractDocumentPageText(document);
      sendResponse({
        ok: true,
        title: extracted.title,
        url: extracted.url,
        text: extracted.text,
        wordCount: extracted.wordCount,
      });
      return false;
    }

    return false;
  });
});
