import { describe, expect, it } from 'vitest';
import {
  buildSanitizedReaderFragment,
  DEFAULT_READER_SETTINGS,
  estimateReadingMinutes,
  lineWidthToCss,
  sanitizeHttpUrl,
  sanitizeReaderSettings,
} from '../model';

interface MiniNode {
  nodeType: number;
  tagName?: string;
  nodeValue?: string | null;
  attrs?: Record<string, string>;
  childNodes: MiniNode[];
  appendChild(child: MiniNode): MiniNode;
  getAttribute(name: string): string | null;
  setAttribute(name: string, val: string): void;
  hasAttribute(name: string): boolean;
}

function makeFakeElement(
  tagName: string,
  attrs: Record<string, string> = {},
  children: MiniNode[] = [],
): MiniNode {
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    attrs: { ...attrs },
    childNodes: children,
    appendChild(child) {
      this.childNodes.push(child);
      return child;
    },
    getAttribute(name) {
      return this.attrs?.[name] ?? null;
    },
    setAttribute(name, val) {
      this.attrs ??= {};
      this.attrs[name] = val;
    },
    hasAttribute(name) {
      return Boolean(this.attrs && name in this.attrs);
    },
  };
}

function makeFakeText(text: string): MiniNode {
  return {
    nodeType: 3,
    nodeValue: text,
    childNodes: [],
    appendChild(child) {
      return child;
    },
    getAttribute: () => null,
    setAttribute: () => undefined,
    hasAttribute: () => false,
  };
}

function makeFakeDoc(): Document {
  return {
    createDocumentFragment: () => makeFakeElement('#fragment'),
    createElement: (tag: string) => makeFakeElement(tag),
    createTextNode: (text: string) => makeFakeText(text),
  } as unknown as Document;
}

function collectNodes(root: MiniNode): MiniNode[] {
  const out: MiniNode[] = [root];
  for (const child of root.childNodes) {
    out.push(...collectNodes(child));
  }
  return out;
}

describe('Distraction-Free Reader sanitization and settings', () => {
  it('blocks dangerous URLs and sanitizes extracted DOM without innerHTML', () => {
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeHttpUrl('https://example.com/article')).toBe('https://example.com/article');

    const article = makeFakeElement('article', { onclick: 'alert(1)', style: 'color:red' }, [
      makeFakeElement('h1', {}, [makeFakeText('Clean Title')]),
      makeFakeElement('script', {}, [makeFakeText('window.__xss = 1;')]),
      makeFakeElement('iframe', { src: 'https://evil.example' }),
      makeFakeElement('p', { onload: 'steal()' }, [
        makeFakeText('Body '),
        makeFakeElement('a', { href: 'javascript:alert(2)' }, [makeFakeText('Bad Link')]),
        makeFakeElement('a', { href: 'https://good.example/post' }, [makeFakeText('Good Link')]),
      ]),
      makeFakeElement('img', {
        src: 'https://good.example/pic.png',
        onerror: 'xss()',
        alt: 'Picture',
      }),
    ]);

    const fakeDoc = makeFakeDoc();
    const cleaned = buildSanitizedReaderFragment(article as unknown as Element, fakeDoc, {
      keepImages: true,
      keepLinks: true,
    }) as unknown as MiniNode;

    const nodes = collectNodes(cleaned);
    const tags = nodes.map((n) => n.tagName?.toLowerCase()).filter(Boolean);
    expect(tags).not.toContain('script');
    expect(tags).not.toContain('iframe');
    expect(tags).toContain('h1');
    expect(tags).toContain('img');

    const anchors = nodes.filter((n) => n.tagName === 'A');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.attrs?.['href']).toBe('https://good.example/post');
    expect(anchors[0]?.attrs?.['rel']).toBe('noopener noreferrer');

    const img = nodes.find((n) => n.tagName === 'IMG');
    expect(img?.attrs?.['onerror']).toBeUndefined();
    expect(img?.attrs?.['alt']).toBe('Picture');

    const noMedia = buildSanitizedReaderFragment(article as unknown as Element, fakeDoc, {
      keepImages: false,
      keepLinks: false,
    }) as unknown as MiniNode;
    const noMediaTags = collectNodes(noMedia).map((n) => n.tagName?.toLowerCase());
    expect(noMediaTags).not.toContain('a');
    expect(noMediaTags).not.toContain('img');

    expect(lineWidthToCss(DEFAULT_READER_SETTINGS.lineWidth)).toBe('54ch');
    expect(estimateReadingMinutes(450)).toBe(3);
    expect(sanitizeReaderSettings({ fontSizePx: 100 }).fontSizePx).toBe(28);
  });
});
