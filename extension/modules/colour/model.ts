export type ColourCopyFormat = 'HEX' | 'RGB' | 'HSL';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

export interface ColourSettings {
  copyFormat: ColourCopyFormat;
  autoCopy: boolean;
  uppercaseHex: boolean;
}

export const DEFAULT_COLOUR_SETTINGS: ColourSettings = {
  copyFormat: 'HEX',
  autoCopy: true,
  uppercaseHex: true,
};

export const MAX_RECENT_COLOURS = 8;

export function parseHexColor(raw: string): RgbColor | null {
  const trimmed = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const rChar = trimmed.charAt(0);
    const gChar = trimmed.charAt(1);
    const bChar = trimmed.charAt(2);
    return {
      r: Number.parseInt(rChar + rChar, 16),
      g: Number.parseInt(gChar + gChar, 16),
      b: Number.parseInt(bChar + bChar, 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return {
      r: Number.parseInt(trimmed.slice(0, 2), 16),
      g: Number.parseInt(trimmed.slice(2, 4), 16),
      b: Number.parseInt(trimmed.slice(4, 6), 16),
    };
  }
  return null;
}

export function normalizeHex(rgb: RgbColor, uppercase: boolean): string {
  const hex =
    '#' +
    [rgb.r, rgb.g, rgb.b]
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  return uppercase ? hex.toUpperCase() : hex.toLowerCase();
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;

  if (d === 0) {
    return { h: 0, s: 0, l: Math.round(l * 100) };
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h /= 6;

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function formatColourValue(
  hex: string,
  format: ColourCopyFormat,
  uppercaseHex: boolean,
): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return hex;
  if (format === 'HEX') {
    return normalizeHex(rgb, uppercaseHex);
  }
  if (format === 'RGB') {
    return `rgb(${String(rgb.r)}, ${String(rgb.g)}, ${String(rgb.b)})`;
  }
  const hsl = rgbToHsl(rgb);
  return `hsl(${String(hsl.h)}, ${String(hsl.s)}%, ${String(hsl.l)}%)`;
}

export function formatColourLabelCompact(
  hex: string,
  format: ColourCopyFormat,
  uppercaseHex: boolean,
): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return hex;
  if (format === 'HEX') {
    return normalizeHex(rgb, uppercaseHex);
  }
  if (format === 'RGB') {
    return `${String(rgb.r)}, ${String(rgb.g)}, ${String(rgb.b)}`;
  }
  const hsl = rgbToHsl(rgb);
  return `${String(hsl.h)}, ${String(hsl.s)}%, ${String(hsl.l)}%`;
}

function relativeLuminance({ r, g, b }: RgbColor): number {
  const linearize = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function computeContrastRatio(a: RgbColor, b: RgbColor): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

export function describeContrastRating(ratio: number): string {
  if (ratio >= 7) {
    return 'Passes AAA for normal and large text';
  }
  if (ratio >= 4.5) {
    return 'Passes AA for normal text';
  }
  if (ratio >= 3) {
    return 'Fails AA for small text (passes large text)';
  }
  return 'Fails AA for small text';
}

export function addRecentColour(history: readonly string[], newHex: string): string[] {
  const parsed = parseHexColor(newHex);
  if (!parsed) return [...history];
  const canonical = normalizeHex(parsed, true);
  return [canonical, ...history.filter((c) => c.toUpperCase() !== canonical)].slice(
    0,
    MAX_RECENT_COLOURS,
  );
}
