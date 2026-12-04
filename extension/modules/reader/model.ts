export type ReaderLineWidth = 'narrow' | 'medium' | 'wide';

export interface ReaderSettings {
  fontSizePx: number;
  lineWidth: ReaderLineWidth;
  keepImages: boolean;
  keepLinks: boolean;
  rememberStyle: boolean;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  fontSizePx: 18,
  lineWidth: 'narrow',
  keepImages: true,
  keepLinks: true,
  rememberStyle: true,
};

export const MIN_ARTICLE_WORDS = 40;

const ALLOWED_TAGS = new Set([
  'article',
  'section',
  'div',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'br',
  'hr',
  'figure',
  'figcaption',
  'a',
  'img',
]);

const DROP_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'svg',
  'canvas',
  'template',
  'nav',
  'aside',
  'header',
  'footer',
]);

export function sanitizeReaderSettings(raw?: Partial<ReaderSettings>): ReaderSettings {
  const fontSizePx =
    typeof raw?.fontSizePx === 'number' && Number.isFinite(raw.fontSizePx)
      ? Math.max(14, Math.min(28, Math.round(raw.fontSizePx)))
      : DEFAULT_READER_SETTINGS.fontSizePx;
  const lineWidth: ReaderLineWidth =
    raw?.lineWidth === 'narrow' || raw?.lineWidth === 'medium' || raw?.lineWidth === 'wide'
      ? raw.lineWidth
      : DEFAULT_READER_SETTINGS.lineWidth;
  return {
    fontSizePx,
    lineWidth,
    keepImages:
      typeof raw?.keepImages === 'boolean' ? raw.keepImages : DEFAULT_READER_SETTINGS.keepImages,
    keepLinks:
      typeof raw?.keepLinks === 'boolean' ? raw.keepLinks : DEFAULT_READER_SETTINGS.keepLinks,
    rememberStyle:
      typeof raw?.rememberStyle === 'boolean'
        ? raw.rememberStyle
        : DEFAULT_READER_SETTINGS.rememberStyle,
  };
}

export function lineWidthToCss(width: ReaderLineWidth): string {
  switch (width) {
    case 'narrow':
      return '54ch';
    case 'medium':
      return '68ch';
    case 'wide':
      return '82ch';
  }
}

export function sanitizeHttpUrl(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'https://example.com';
    const parsed = new URL(trimmed, base);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Recursively clones safe semantic elements into a new clean DocumentFragment using explicit
 * `createElement` + `createTextNode` calls only. Drops scripts, styles, iframes, SVGs, event
 * handlers, inline styles, and unsafe (`javascript:`, `data:`) URLs cleanly.
 */
export function buildSanitizedReaderFragment(
  sourceNode: Element,
  targetDoc: Document,
  options: { keepImages: boolean; keepLinks: boolean },
): DocumentFragment {
  const fragment = targetDoc.createDocumentFragment();

  const walk = (node: Node, destParent: Node): void => {
    if (node.nodeType === 3) {
      destParent.appendChild(targetDoc.createTextNode(node.nodeValue ?? ''));
      return;
    }
    if (node.nodeType !== 1) {
      return;
    }
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (
      DROP_SUBTREE_TAGS.has(tag) ||
      el.hasAttribute('data-layerslift-host') ||
      el.getAttribute('aria-hidden') === 'true'
    ) {
      return;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      for (const child of el.childNodes) {
        walk(child, destParent);
      }
      return;
    }

    if (tag === 'img') {
      if (!options.keepImages) return;
      const safeSrc = sanitizeHttpUrl(el.getAttribute('src'));
      if (!safeSrc) return;
      const img = targetDoc.createElement('img');
      img.setAttribute('src', safeSrc);
      const alt = el.getAttribute('alt');
      if (alt) {
        img.setAttribute('alt', alt.slice(0, 300));
      }
      destParent.appendChild(img);
      return;
    }

    if (tag === 'a') {
      if (!options.keepLinks) {
        for (const child of el.childNodes) {
          walk(child, destParent);
        }
        return;
      }
      const safeHref = sanitizeHttpUrl(el.getAttribute('href'));
      if (!safeHref) {
        for (const child of el.childNodes) {
          walk(child, destParent);
        }
        return;
      }
      const anchor = targetDoc.createElement('a');
      anchor.setAttribute('href', safeHref);
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
      for (const child of el.childNodes) {
        walk(child, anchor);
      }
      destParent.appendChild(anchor);
      return;
    }

    const cleanEl = targetDoc.createElement(tag);
    for (const child of el.childNodes) {
      walk(child, cleanEl);
    }
    destParent.appendChild(cleanEl);
  };

  for (const child of sourceNode.childNodes) {
    walk(child, fragment);
  }

  return fragment;
}

export function estimateReadingMinutes(wordCount: number): number {
  return Math.max(1, Math.ceil(wordCount / 220));
}

export type ReaderInlineNode =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: ReaderInlineNode[] }
  | { type: 'em'; children: ReaderInlineNode[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: ReaderInlineNode[] };

export type ReaderBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; runs: ReaderInlineNode[] }
  | { type: 'paragraph'; runs: ReaderInlineNode[] }
  | { type: 'blockquote'; runs: ReaderInlineNode[] }
  | { type: 'pre'; text: string }
  | { type: 'list'; ordered: boolean; items: ReaderInlineNode[][] }
  | { type: 'image'; src: string; alt: string }
  | { type: 'hr' };

export interface ReaderArticlePayload {
  title: string;
  readingMinutes: number;
  blocks: ReaderBlock[];
}

function collectSafeInlineRuns(node: Node, keepLinks: boolean): ReaderInlineNode[] {
  const runs: ReaderInlineNode[] = [];

  const pushText = (text: string) => {
    if (text) runs.push({ type: 'text', text });
  };

  const walkInline = (n: Node, target: ReaderInlineNode[]): void => {
    if (n.nodeType === 3) {
      const txt = n.nodeValue ?? '';
      if (txt) target.push({ type: 'text', text: txt });
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    const tag = el.tagName.toLowerCase();
    if (
      DROP_SUBTREE_TAGS.has(tag) ||
      el.hasAttribute('data-layerslift-host') ||
      el.getAttribute('aria-hidden') === 'true'
    ) {
      return;
    }
    if (tag === 'br') {
      target.push({ type: 'text', text: '\n' });
      return;
    }
    if (tag === 'code') {
      target.push({ type: 'code', text: el.textContent || '' });
      return;
    }
    if (tag === 'strong' || tag === 'b') {
      const children: ReaderInlineNode[] = [];
      for (const c of el.childNodes) walkInline(c, children);
      if (children.length > 0) target.push({ type: 'strong', children });
      return;
    }
    if (tag === 'em' || tag === 'i') {
      const children: ReaderInlineNode[] = [];
      for (const c of el.childNodes) walkInline(c, children);
      if (children.length > 0) target.push({ type: 'em', children });
      return;
    }
    if (tag === 'a') {
      const safeHref = keepLinks ? sanitizeHttpUrl(el.getAttribute('href')) : null;
      const children: ReaderInlineNode[] = [];
      for (const c of el.childNodes) walkInline(c, children);
      if (safeHref && children.length > 0) {
        target.push({ type: 'link', href: safeHref, children });
      } else {
        target.push(...children);
      }
      return;
    }
    for (const c of el.childNodes) walkInline(c, target);
  };

  for (const child of node.childNodes) {
    walkInline(child, runs);
  }
  if (runs.length === 0 && node.nodeType === 3) {
    pushText(node.nodeValue ?? '');
  }
  return runs;
}

/**
 * Extracts sanitized structural blocks from an article DOM node for React rendering inside the
 * extension-origin overlay iframe (zero `innerHTML`, zero scripts/iframes/handlers).
 */
export function extractSanitizedReaderBlocks(
  sourceRoot: Element,
  options: { keepImages: boolean; keepLinks: boolean },
): ReaderBlock[] {
  const blocks: ReaderBlock[] = [];

  const visitBlock = (node: Node): void => {
    if (node.nodeType === 3) {
      const txt = (node.nodeValue ?? '').trim();
      if (txt) {
        blocks.push({ type: 'paragraph', runs: [{ type: 'text', text: txt }] });
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (
      DROP_SUBTREE_TAGS.has(tag) ||
      el.hasAttribute('data-layerslift-host') ||
      el.getAttribute('aria-hidden') === 'true'
    ) {
      return;
    }
    if (tag === 'hr') {
      blocks.push({ type: 'hr' });
      return;
    }
    if (tag === 'pre') {
      blocks.push({ type: 'pre', text: el.textContent || '' });
      return;
    }
    if (tag === 'img') {
      if (!options.keepImages) return;
      const safeSrc = sanitizeHttpUrl(el.getAttribute('src'));
      if (safeSrc) {
        blocks.push({
          type: 'image',
          src: safeSrc,
          alt: (el.getAttribute('alt') ?? '').slice(0, 300),
        });
      }
      return;
    }
    if (/^h[1-6]$/.test(tag)) {
      const lvl = Number.parseInt(tag.slice(1), 10) as 1 | 2 | 3 | 4 | 5 | 6;
      const runs = collectSafeInlineRuns(el, options.keepLinks);
      if (runs.length > 0) blocks.push({ type: 'heading', level: lvl, runs });
      return;
    }
    if (tag === 'blockquote') {
      const runs = collectSafeInlineRuns(el, options.keepLinks);
      if (runs.length > 0) blocks.push({ type: 'blockquote', runs });
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items: ReaderInlineNode[][] = [];
      for (const child of el.children) {
        if (child.tagName.toLowerCase() === 'li') {
          const runs = collectSafeInlineRuns(child, options.keepLinks);
          if (runs.length > 0) items.push(runs);
        }
      }
      if (items.length > 0) blocks.push({ type: 'list', ordered: tag === 'ol', items });
      return;
    }
    if (tag === 'p') {
      for (const imgEl of el.querySelectorAll('img')) {
        visitBlock(imgEl);
      }
      const runs = collectSafeInlineRuns(el, options.keepLinks);
      if (runs.length > 0) blocks.push({ type: 'paragraph', runs });
      return;
    }

    for (const child of el.childNodes) {
      visitBlock(child);
    }
  };

  for (const child of sourceRoot.childNodes) {
    visitBlock(child);
  }
  return blocks;
}
