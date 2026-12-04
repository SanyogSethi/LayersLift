import { describe, expect, it } from 'vitest';
import {
  cssColorToHex,
  formatFontCssDeclaration,
  formatPageFontsCopyText,
  normalizeLineHeight,
  parseFontStack,
} from '../model';

describe('Font Identifier model', () => {
  it('parses quoted font stacks cleanly and normalizes CSS metrics', () => {
    expect(parseFontStack('"IBM Plex Mono", ui-monospace, monospace')).toEqual({
      stack: ['IBM Plex Mono', 'ui-monospace', 'monospace'],
      likelyPrimary: 'IBM Plex Mono',
    });

    expect(cssColorToHex('rgb(47, 42, 36)')).toBe('#2F2A24');
    expect(normalizeLineHeight('normal', '16px')).toBe('22px');
    expect(normalizeLineHeight('28px', '22px')).toBe('28px');

    const css = formatFontCssDeclaration({
      fontStack: 'Inter, sans-serif',
      likelyFamily: 'Inter',
      fontSize: '16px',
      fontWeight: '400',
      lineHeight: '24px',
      colourHex: '#2F2A24',
      tagName: 'p',
    });
    expect(css).toContain('font-family: Inter, sans-serif;');
    expect(css).toContain('color: #2F2A24;');

    const copyAll = formatPageFontsCopyText({
      headings: ['Inter'],
      body: ['Georgia'],
      code: ['IBM Plex Mono'],
    });
    expect(copyAll).toContain('Headings: Inter');
    expect(copyAll).toContain('likely rendered');
  });
});
