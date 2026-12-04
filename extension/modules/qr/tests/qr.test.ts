import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QR_SETTINGS,
  formatQrOverlayLabel,
  generateQrCode,
  sanitizeQrSettings,
} from '../model';

describe('QR Code Generator model', () => {
  it('encodes URLs locally into SVG + matrix with quiet zone and ECC options', () => {
    const empty = generateQrCode('   ', DEFAULT_QR_SETTINGS);
    expect(empty).toEqual({
      ok: false,
      reason: 'empty',
      message: 'Enter text or a URL to make a code.',
    });

    const withQuiet = generateQrCode('https://example.com/page', {
      sizePx: 512,
      ecc: 'M',
      quietZone: true,
    });
    const withoutQuiet = generateQrCode('https://example.com/page', {
      sizePx: 512,
      ecc: 'M',
      quietZone: false,
    });

    expect(withQuiet.ok).toBe(true);
    expect(withoutQuiet.ok).toBe(true);
    if (withQuiet.ok && withoutQuiet.ok) {
      expect(withQuiet.qr.size).toBe(withoutQuiet.qr.size + 8);
      expect(withQuiet.qr.svgMarkup).toContain('<svg');
      expect(withQuiet.qr.svgPathData).toMatch(/^M\d+,\d+h1v1h-1z/);
    }
  });

  it('rejects oversized input with a friendly error and sanitizes size settings', () => {
    const tooLong = generateQrCode('A'.repeat(3000), DEFAULT_QR_SETTINGS);
    expect(tooLong).toEqual({
      ok: false,
      reason: 'too_long',
      message: 'Text is too long for one QR code. Shorten it.',
    });

    expect(sanitizeQrSettings({ sizePx: 50, ecc: 'H', quietZone: false })).toEqual({
      sizePx: 128,
      ecc: 'H',
      quietZone: false,
    });
    expect(formatQrOverlayLabel('https://example.com/page')).toBe('example.com/page');
  });
});
