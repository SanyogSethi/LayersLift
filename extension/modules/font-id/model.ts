export interface InspectedFontInfo {
  fontStack: string;
  likelyFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  colourHex: string;
  tagName: string;
}

export interface PageFontSummary {
  headings: string[];
  body: string[];
  code: string[];
}

export function parseFontStack(rawFontFamily: string): {
  stack: string[];
  likelyPrimary: string;
} {
  const stack = rawFontFamily
    .split(',')
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
  return {
    stack,
    likelyPrimary: stack[0] ?? 'system-ui',
  };
}

export function cssColorToHex(rawColor: string): string {
  const match = rawColor
    .trim()
    .match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*[,/]\s*[\d.]+)?\s*\)$/i);
  if (!match) {
    return rawColor.trim() || '#2F2A24';
  }
  const toHex = (s: string | undefined): string =>
    Math.max(0, Math.min(255, Number.parseInt(s ?? '0', 10)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`;
}

export function normalizeLineHeight(rawLineHeight: string, rawFontSize: string): string {
  if (rawLineHeight && rawLineHeight !== 'normal') {
    return rawLineHeight;
  }
  const sizePx = Number.parseFloat(rawFontSize);
  if (Number.isFinite(sizePx) && sizePx > 0) {
    return `${String(Math.round(sizePx * 1.4))}px`;
  }
  return 'normal';
}

export function formatFontCssDeclaration(info: InspectedFontInfo): string {
  return [
    `font-family: ${info.fontStack};`,
    `font-size: ${info.fontSize};`,
    `font-weight: ${info.fontWeight};`,
    `line-height: ${info.lineHeight};`,
    `color: ${info.colourHex};`,
  ].join('\n');
}

export function formatPageFontsCopyText(summary: PageFontSummary): string {
  const lines = [
    `Headings: ${summary.headings.join(', ') || 'None detected'}`,
    `Body: ${summary.body.join(', ') || 'None detected'}`,
    `Code: ${summary.code.join(', ') || 'None detected'}`,
    'Note: Listed families come from computed styles and indicate likely rendered fonts.',
  ];
  return lines.join('\n');
}
