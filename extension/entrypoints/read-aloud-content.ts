import { HOST_ATTR, registerModuleOverlayContentScript } from '../core/overlay';
import { cleanPageText, extractDocumentPageText } from '../core/pageText';

const MARK_ATTR = 'data-layerslift-read-aloud';

function clearSentenceHighlight(): void {
  const marks = document.querySelectorAll(`mark[${MARK_ATTR}]`);
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    parent.normalize();
  }
}

function highlightActiveSentence(sentence: string, scrollIntoView: boolean): void {
  clearSentenceHighlight();
  const needle = sentence.replace(/\s+/g, ' ').trim();
  if (needle.length < 2) return;

  const snippet = needle.slice(0, 64).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(snippet);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text) {
      const parentEl = node.parentElement;
      const val = node.nodeValue ?? '';
      if (parentEl && !parentEl.closest(`script, style, noscript, [${HOST_ATTR}]`)) {
        const match = val.match(regex);
        if (match?.index !== undefined) {
          const idx = match.index;
          const end = Math.min(val.length, idx + needle.length);
          const before = document.createTextNode(val.slice(0, idx));
          const mark = document.createElement('mark');
          mark.setAttribute(MARK_ATTR, '1');
          Object.assign(mark.style, {
            backgroundColor: '#E6D8C3',
            color: '#2F2A24',
            borderRadius: '3px',
            padding: '0 2px',
          });
          mark.textContent = val.slice(idx, end);
          const after = document.createTextNode(val.slice(end));
          const parent = node.parentNode;
          if (parent) {
            parent.replaceChild(after, node);
            parent.insertBefore(mark, after);
            parent.insertBefore(before, mark);
            if (scrollIntoView) {
              mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }
          }
          return;
        }
      }
    }
    node = walker.nextNode();
  }
}

export default defineUnlistedScript(() => {
  registerModuleOverlayContentScript('read-aloud', {
    frameTitle: 'LayersLift Read Aloud',
    width: 390,
    height: 225,
    onCleanup: () => {
      clearSentenceHighlight();
    },
  });

  const globalKey = Symbol.for('layerslift.contentRegistered.read-aloud');
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[globalKey]) {
    return;
  }
  g[globalKey] = true;

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || typeof raw !== 'object' || raw === null) {
      return false;
    }
    const msg = raw as { type?: unknown; moduleId?: unknown; payload?: unknown };

    if (msg.type === 'mod:read-aloud:extractText') {
      const p = msg.payload as { scope?: string; readImageAlts?: boolean } | undefined;
      if (p?.scope === 'selection') {
        const selText = cleanPageText(window.getSelection()?.toString() ?? '');
        sendResponse({ ok: true, text: selText });
        return false;
      }
      const extracted = extractDocumentPageText(document);
      let fullText = extracted.text;
      if (p?.readImageAlts) {
        const alts = [...document.querySelectorAll('img[alt]')]
          .map((img) => img.getAttribute('alt')?.trim() ?? '')
          .filter(Boolean);
        if (alts.length > 0) {
          fullText = `${fullText}\n${alts.join('. ')}`;
        }
      }
      sendResponse({ ok: true, text: fullText });
      return false;
    }

    if (msg.type === 'mod:read-aloud:syncFollowAlong') {
      const p = msg.payload as {
        status?: string;
        sentence?: string;
        highlight?: boolean;
        scroll?: boolean;
      };
      if (p.status === 'playing' && p.highlight && p.sentence) {
        highlightActiveSentence(p.sentence, Boolean(p.scroll));
      } else {
        clearSentenceHighlight();
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'mod:read-aloud:clearFollowAlong') {
      clearSentenceHighlight();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
});
