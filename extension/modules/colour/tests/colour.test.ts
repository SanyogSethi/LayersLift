import { describe, expect, it } from 'vitest';
import {
  addRecentColour,
  computeContrastRatio,
  describeContrastRating,
  formatColourLabelCompact,
  formatColourValue,
  parseHexColor,
  rgbToHsl,
} from '../model';

describe('Colour Picker model', () => {
  it('converts HEX to RGB, HSL, and formatted copy values accurately', () => {
    const rgb = parseHexColor('#5D866C');
    expect(rgb).toEqual({ r: 93, g: 134, b: 108 });
    if (!rgb) return;
    expect(rgbToHsl(rgb)).toEqual({ h: 142, s: 18, l: 45 });

    expect(formatColourValue('#5d866c', 'HEX', true)).toBe('#5D866C');
    expect(formatColourValue('#5d866c', 'HEX', false)).toBe('#5d866c');
    expect(formatColourValue('#5d866c', 'RGB', true)).toBe('rgb(93, 134, 108)');
    expect(formatColourValue('#5d866c', 'HSL', true)).toBe('hsl(142, 18%, 45%)');
    expect(formatColourLabelCompact('#5d866c', 'RGB', true)).toBe('93, 134, 108');
  });

  it('computes WCAG contrast ratios and manages deduplicated recent swatch history', () => {
    const sage = parseHexColor('#5D866C');
    expect(sage).not.toBeNull();
    if (!sage) return;
    const whiteRatio = computeContrastRatio(sage, { r: 255, g: 255, b: 255 });
    const blackRatio = computeContrastRatio(sage, { r: 0, g: 0, b: 0 });
    expect(whiteRatio).toBeCloseTo(4.12, 1);
    expect(describeContrastRating(whiteRatio)).toContain('Fails AA for small text');
    expect(blackRatio).toBeGreaterThan(4.5);
    expect(describeContrastRating(blackRatio)).toContain('Passes AA');

    let hist: string[] = [];
    for (let i = 0; i < 10; i++) {
      hist = addRecentColour(hist, `#${String(i).padStart(2, '0')}0000`);
    }
    expect(hist).toHaveLength(8);
    expect(hist[0]).toBe('#090000');
  });
});
