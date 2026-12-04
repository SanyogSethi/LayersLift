import { HOST_ATTR, registerModuleOverlayContentScript } from '../core/overlay';
import { cleanPageText, countWords } from '../core/pageText';
import {
  DEFAULT_READER_SETTINGS,
  estimateReadingMinutes,
  extractSanitizedReaderBlocks,
  MIN_ARTICLE_WORDS,
  sanitizeReaderSettings,
  type ReaderArticlePayload,
  type ReaderSettings,
} from '../modules/reader/model';

function findPrimaryArticleElement(): Element | null {
  const candidates = [
    ...document.querySelectorAll('article, main, [role="main"], .post-content, .article-content'),
  ].filter((el) => !el.closest(`[${HOST_ATTR}]`));

  let best: Element | null = null;
  let bestScore = 0;

  for (const el of candidates) {
    const words = countWords(cleanPageText((el as HTMLElement).innerText || el.textContent || ''));
    if (words > bestScore) {
      bestScore = words;
      best = el;
    }
  }

  if (best && bestScore >= MIN_ARTICLE_WORDS) {
    return best;
  }

  const bodyWords = countWords(
    cleanPageText(document.body.innerText || document.body.textContent || ''),
  );
  return bodyWords >= MIN_ARTICLE_WORDS ? document.body : null;
}

export default defineUnlistedScript(() => {
  registerModuleOverlayContentScript('reader', {
    frameTitle: 'LayersLift Distraction-Free Reader',
    width: 820,
    height: 620,
  });

  const extractFlag = Symbol.for('layerslift.readerExtractListener');
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[extractFlag]) {
    return;
  }
  g[extractFlag] = true;

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || typeof raw !== 'object' || raw === null) {
      return false;
    }
    const msg = raw as { type?: unknown; payload?: unknown };

    if (msg.type === 'mod:reader:extractArticle') {
      const p = msg.payload as
        { useSelection?: boolean; settings?: Partial<ReaderSettings> } | undefined;
      const settings = sanitizeReaderSettings(p?.settings ?? DEFAULT_READER_SETTINGS);
      const selectedText = cleanPageText(window.getSelection()?.toString() ?? '');

      if (p?.useSelection) {
        if (!selectedText) {
          sendResponse({
            ok: false,
            empty: false,
            message: 'Select text on the page first, then click Use selected text.',
          });
          return false;
        }
        const payload: ReaderArticlePayload = {
          title: document.title || 'Reader view',
          readingMinutes: estimateReadingMinutes(countWords(selectedText)),
          blocks: selectedText.split('\n\n').map((txt) => ({
            type: 'paragraph',
            runs: [{ type: 'text', text: txt }],
          })),
        };
        sendResponse({ ok: true, empty: false, payload });
        return false;
      }

      const articleEl = findPrimaryArticleElement();
      if (!articleEl) {
        sendResponse({ ok: true, empty: true });
        return false;
      }

      const totalWords = countWords(
        cleanPageText((articleEl as HTMLElement).innerText || articleEl.textContent || ''),
      );
      const payload: ReaderArticlePayload = {
        title: document.title || 'Reader view',
        readingMinutes: estimateReadingMinutes(totalWords),
        blocks: extractSanitizedReaderBlocks(articleEl, {
          keepImages: settings.keepImages,
          keepLinks: settings.keepLinks,
        }),
      };
      sendResponse({ ok: true, empty: false, payload });
      return false;
    }

    return false;
  });
});
