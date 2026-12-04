import { HOST_ATTR } from '../core/overlay';
import { cleanPageText, countWords } from '../core/pageText';
import type { ArticleBlockInput } from '../modules/readability/model';

const LEGACY_MARK_ATTR = 'data-layerslift-readability';
const LONG_MARK_ATTR = 'data-layerslift-readability-long';
const KEY_MARK_ATTR = 'data-layerslift-readability-key';

const EXCLUDED_ANCESTOR_SELECTOR = [
  'nav',
  '[role="navigation"]',
  'aside',
  '[role="complementary"]',
  'figcaption',
  'caption',
  'table',
  'footer',
  'header',
  '[role="contentinfo"]',
  '[role="banner"]',
  '[role="doc-endnotes"]',
  'ol.references',
  'ul.references',
  '.references',
  '.reflist',
  '.navbox',
  '.infobox',
  '.sidebar',
  '.toc',
  '#toc',
  'script',
  'style',
  'noscript',
  'template',
  'textarea',
  'input',
  'select',
  'svg',
  '[aria-hidden="true"]',
  '[hidden]',
  `[${HOST_ATTR}]`,
].join(', ');

const ARTICLE_CANDIDATE_SELECTOR = [
  'article',
  'main',
  '[role="main"]',
  '.mw-parser-output',
  '#mw-content-text',
  '.post-content',
  '.article-content',
  '#content',
].join(', ');

function isInsideExcludedRegion(el: Element, stopAt?: Element): boolean {
  let cur: Element | null = el;
  while (cur && cur !== stopAt) {
    if (cur.matches(EXCLUDED_ANCESTOR_SELECTOR)) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function getMainProseBlocks(root: Element): Element[] {
  const candidates = [...root.querySelectorAll('p, li, blockquote, dd, dt')];
  return candidates.filter((el) => {
    if (isInsideExcludedRegion(el, root.parentElement ?? undefined)) {
      return false;
    }
    // Skip outer container list items that directly wrap paragraph blocks to avoid duplicate spans
    if (el.matches('li, blockquote') && el.querySelector('p')) {
      return false;
    }
    return cleanPageText(el.textContent || '').length > 0;
  });
}

function findMainArticleRoot(doc: Document): Element {
  const candidates = [...doc.querySelectorAll(ARTICLE_CANDIDATE_SELECTOR)].filter(
    (el) => !el.closest(EXCLUDED_ANCESTOR_SELECTOR),
  );

  let best: Element | null = null;
  let bestWords = 0;

  for (const el of candidates) {
    const proseText = getMainProseBlocks(el)
      .map((b) => cleanPageText(b.textContent || ''))
      .join(' ');
    const words = countWords(proseText);
    if (words > bestWords) {
      bestWords = words;
      best = el;
    }
  }

  if (best && bestWords >= 40) {
    return best;
  }
  return doc.body;
}

function extractMainArticleData(doc: Document): {
  text: string;
  title: string;
  headings: string[];
  blocks: ArticleBlockInput[];
} {
  const root = findMainArticleRoot(doc);
  const headings = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .filter((h) => !isInsideExcludedRegion(h, root.parentElement ?? undefined))
    .map((h) => cleanPageText(h.textContent || ''))
    .filter(Boolean);

  const proseEls = getMainProseBlocks(root);
  const blocks: ArticleBlockInput[] = proseEls
    .map((el, idx) => ({
      text: cleanPageText((el as HTMLElement).innerText || el.textContent || ''),
      blockIndex: idx,
    }))
    .filter((b) => b.text.length > 0);

  const text =
    blocks.length > 0
      ? cleanPageText(blocks.map((b) => b.text).join('\n'))
      : cleanPageText(doc.body.innerText || doc.body.textContent || '');

  return {
    text,
    title: doc.title || '',
    headings,
    blocks,
  };
}

function unwrapMarksByAttr(attr: string): void {
  const marks = [...document.querySelectorAll(`mark[${attr}]`)];
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  }
}

function clearAllReadabilityMarks(): void {
  unwrapMarksByAttr(LONG_MARK_ATTR);
  unwrapMarksByAttr(KEY_MARK_ATTR);
  unwrapMarksByAttr(LEGACY_MARK_ATTR);
}

interface CharPos {
  node: Text;
  offset: number;
}

function buildCollapsedTextMap(
  block: Element,
  stopAt?: Element,
): {
  collapsed: string;
  map: CharPos[];
} {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const map: CharPos[] = [];
  let collapsed = '';
  let pendingSpace: CharPos | null = null;

  let cur = walker.nextNode();
  while (cur) {
    if (
      cur instanceof Text &&
      cur.parentElement &&
      !isInsideExcludedRegion(cur.parentElement, stopAt)
    ) {
      const raw = cur.nodeValue ?? '';
      for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i];
        if (ch === undefined) continue;
        if (/\s/.test(ch)) {
          if (collapsed.length > 0 && pendingSpace === null) {
            pendingSpace = { node: cur, offset: i };
          }
        } else {
          if (pendingSpace !== null) {
            collapsed += ' ';
            map.push(pendingSpace);
            pendingSpace = null;
          }
          collapsed += ch;
          map.push({ node: cur, offset: i });
        }
      }
    }
    cur = walker.nextNode();
  }

  return { collapsed, map };
}

function createStyledMark(kind: 'long' | 'key'): HTMLElement {
  const mark = document.createElement('mark');
  if (kind === 'key') {
    mark.setAttribute(KEY_MARK_ATTR, '1');
    Object.assign(mark.style, {
      backgroundColor: 'rgba(93, 134, 108, 0.22)',
      color: 'inherit',
      borderRadius: '3px',
      padding: '1px 0',
    });
  } else {
    mark.setAttribute(LONG_MARK_ATTR, '1');
    Object.assign(mark.style, {
      backgroundColor: 'transparent',
      color: 'inherit',
      textDecorationLine: 'underline',
      textDecorationStyle: 'solid',
      textDecorationColor: '#8F3A2E',
      textDecorationThickness: '2px',
      textUnderlineOffset: '3px',
    });
  }
  return mark;
}

function wrapTextSlice(
  node: Text,
  startOffset: number,
  endOffset: number,
  kind: 'long' | 'key',
): boolean {
  const ownAttr = kind === 'key' ? KEY_MARK_ATTR : LONG_MARK_ATTR;
  if (node.parentElement?.closest(`mark[${ownAttr}]`)) {
    return false;
  }
  const value = node.nodeValue ?? '';
  const clampedStart = Math.max(0, Math.min(value.length, startOffset));
  const clampedEnd = Math.max(clampedStart, Math.min(value.length, endOffset));
  if (clampedEnd <= clampedStart) {
    return false;
  }
  const parent = node.parentNode;
  if (!parent) return false;

  const beforeText = value.slice(0, clampedStart);
  const midText = value.slice(clampedStart, clampedEnd);
  const afterText = value.slice(clampedEnd);

  const mark = createStyledMark(kind);
  mark.textContent = midText;

  const afterNode = afterText ? document.createTextNode(afterText) : null;
  if (afterNode) {
    parent.replaceChild(afterNode, node);
    parent.insertBefore(mark, afterNode);
  } else {
    parent.replaceChild(mark, node);
  }
  if (beforeText) {
    parent.insertBefore(document.createTextNode(beforeText), mark);
  }
  return true;
}

function getActiveHighlightState(): { longActive: boolean; keyActive: boolean } {
  return {
    longActive: document.querySelector(`mark[${LONG_MARK_ATTR}]`) !== null,
    keyActive: document.querySelector(`mark[${KEY_MARK_ATTR}]`) !== null,
  };
}

function applyHighlightsForKind(sentences: readonly string[], kind: 'long' | 'key'): number {
  const attr = kind === 'key' ? KEY_MARK_ATTR : LONG_MARK_ATTR;
  unwrapMarksByAttr(attr);

  const needles = sentences.map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length >= 12);
  if (needles.length === 0) return 0;

  const articleRoot = findMainArticleRoot(document);
  const proseBlocks = getMainProseBlocks(articleRoot);
  const stopAt = articleRoot.parentElement ?? undefined;

  let highlightedCount = 0;

  for (const needle of needles) {
    for (const block of proseBlocks) {
      const { collapsed, map } = buildCollapsedTextMap(block, stopAt);
      const matchIdx = collapsed.indexOf(needle);
      if (matchIdx === -1) {
        continue;
      }

      const endIdx = matchIdx + needle.length;
      const nodeSlices = new Map<Text, { start: number; end: number }>();
      for (let i = matchIdx; i < endIdx; i += 1) {
        const pos = map[i];
        if (!pos) continue;
        const prev = nodeSlices.get(pos.node);
        if (!prev) {
          nodeSlices.set(pos.node, { start: pos.offset, end: pos.offset + 1 });
        } else {
          prev.start = Math.min(prev.start, pos.offset);
          prev.end = Math.max(prev.end, pos.offset + 1);
        }
      }

      if (nodeSlices.size === 0) {
        continue;
      }

      let wrappedAny = false;
      for (const [textNode, range] of nodeSlices) {
        if (wrapTextSlice(textNode, range.start, range.end, kind)) {
          wrappedAny = true;
        }
      }
      if (wrappedAny) {
        highlightedCount += 1;
        break;
      }
    }
  }

  return highlightedCount;
}

export default defineUnlistedScript(() => {
  const globalKey = Symbol.for('layerslift.contentRegistered.readability');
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

    if (msg.type === 'shell:cleanupModule' && msg.moduleId === 'readability') {
      clearAllReadabilityMarks();
      sendResponse({ ok: true, cleaned: true });
      return false;
    }

    if (msg.type === 'mod:readability:extract') {
      const payload = msg.payload as { scope?: string } | undefined;
      const highlightState = getActiveHighlightState();
      if (payload?.scope === 'selection') {
        const selected = cleanPageText(window.getSelection()?.toString() ?? '');
        sendResponse({ ok: true, text: selected, ...highlightState });
      } else {
        const articleData = extractMainArticleData(document);
        sendResponse({
          ok: true,
          text: articleData.text,
          title: articleData.title,
          headings: articleData.headings,
          blocks: articleData.blocks,
          ...highlightState,
        });
      }
      return false;
    }

    if (msg.type === 'mod:readability:getHighlightState') {
      sendResponse({ ok: true, ...getActiveHighlightState() });
      return false;
    }

    if (msg.type === 'mod:readability:highlightLong') {
      const payload = msg.payload as { sentences?: unknown } | undefined;
      const sentences = Array.isArray(payload?.sentences)
        ? payload.sentences.filter((s): s is string => typeof s === 'string')
        : [];
      const highlighted = applyHighlightsForKind(sentences, 'long');
      sendResponse({ ok: true, highlighted });
      return false;
    }

    if (msg.type === 'mod:readability:highlightKey') {
      const payload = msg.payload as { sentences?: unknown } | undefined;
      const sentences = Array.isArray(payload?.sentences)
        ? payload.sentences.filter((s): s is string => typeof s === 'string')
        : [];
      const highlighted = applyHighlightsForKind(sentences, 'key');
      sendResponse({ ok: true, highlighted });
      return false;
    }

    if (msg.type === 'mod:readability:setHighlights') {
      const payload = msg.payload as
        | {
            longEnabled?: unknown;
            longSentences?: unknown;
            keyEnabled?: unknown;
            keySentences?: unknown;
          }
        | undefined;
      const longEnabled = payload?.longEnabled === true;
      const keyEnabled = payload?.keyEnabled === true;
      const longSentences = Array.isArray(payload?.longSentences)
        ? payload.longSentences.filter((s): s is string => typeof s === 'string')
        : [];
      const keySentences = Array.isArray(payload?.keySentences)
        ? payload.keySentences.filter((s): s is string => typeof s === 'string')
        : [];

      const longHighlighted = longEnabled ? applyHighlightsForKind(longSentences, 'long') : 0;
      if (!longEnabled) {
        unwrapMarksByAttr(LONG_MARK_ATTR);
      }
      const keyHighlighted = keyEnabled ? applyHighlightsForKind(keySentences, 'key') : 0;
      if (!keyEnabled) {
        unwrapMarksByAttr(KEY_MARK_ATTR);
      }

      sendResponse({ ok: true, longHighlighted, keyHighlighted });
      return false;
    }

    if (msg.type === 'mod:readability:clearHighlight') {
      clearAllReadabilityMarks();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
});
