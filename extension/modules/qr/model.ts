import { encode, renderSVG } from 'uqr';

export type QrEcc = 'L' | 'M' | 'Q' | 'H';

export interface QrSettings {
  sizePx: number;
  ecc: QrEcc;
  quietZone: boolean;
}

export const DEFAULT_QR_SETTINGS: QrSettings = {
  sizePx: 512,
  ecc: 'M',
  quietZone: true,
};

export interface EncodedQrMatrix {
  size: number;
  data: boolean[][];
  svgMarkup: string;
  svgPathData: string;
}

export const QR_MAX_BYTES = 2900;

export function sanitizeQrSettings(raw?: Partial<QrSettings>): QrSettings {
  const size =
    typeof raw?.sizePx === 'number' && Number.isFinite(raw.sizePx)
      ? Math.max(128, Math.min(2048, Math.round(raw.sizePx)))
      : DEFAULT_QR_SETTINGS.sizePx;
  const ecc: QrEcc =
    raw?.ecc === 'L' || raw?.ecc === 'M' || raw?.ecc === 'Q' || raw?.ecc === 'H'
      ? raw.ecc
      : DEFAULT_QR_SETTINGS.ecc;
  const quietZone =
    typeof raw?.quietZone === 'boolean' ? raw.quietZone : DEFAULT_QR_SETTINGS.quietZone;
  return { sizePx: size, ecc, quietZone };
}

export type QrEncodeOutcome =
  { ok: true; qr: EncodedQrMatrix } | { ok: false; reason: 'empty' | 'too_long'; message: string };

/**
 * Generates an SVG path string of dark modules so React can render a single crisp `<path>`
 * without using `innerHTML` or inserting untrusted markup.
 */
function matrixToSvgPath(data: boolean[][]): string {
  const parts: string[] = [];
  for (let y = 0; y < data.length; y++) {
    const row = data[y];
    if (!row) continue;
    for (let x = 0; x < row.length; x++) {
      if (row[x]) {
        parts.push(`M${String(x)},${String(y)}h1v1h-1z`);
      }
    }
  }
  return parts.join('');
}

export function generateQrCode(text: string, settings: QrSettings): QrEncodeOutcome {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty', message: 'Enter text or a URL to make a code.' };
  }
  const byteLength = new TextEncoder().encode(trimmed).byteLength;
  if (byteLength > QR_MAX_BYTES) {
    return {
      ok: false,
      reason: 'too_long',
      message: 'Text is too long for one QR code. Shorten it.',
    };
  }

  try {
    const border = settings.quietZone ? 4 : 0;
    const encoded = encode(trimmed, {
      ecc: settings.ecc,
      border,
    });
    const svgMarkup = renderSVG(trimmed, {
      ecc: settings.ecc,
      border,
      pixelSize: Math.max(2, Math.floor(settings.sizePx / encoded.size)),
      whiteColor: '#FFFFFF',
      blackColor: '#111111',
    });
    return {
      ok: true,
      qr: {
        size: encoded.size,
        data: encoded.data,
        svgMarkup,
        svgPathData: matrixToSvgPath(encoded.data),
      },
    };
  } catch {
    return {
      ok: false,
      reason: 'too_long',
      message: 'Text is too long for one QR code. Shorten it.',
    };
  }
}

export async function renderQrToPngBlob(qr: EncodedQrMatrix, sizePx: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = sizePx;
  canvas.height = sizePx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas for PNG export.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sizePx, sizePx);

  const cell = sizePx / qr.size;
  ctx.fillStyle = '#111111';
  for (let y = 0; y < qr.size; y++) {
    const row = qr.data[y];
    if (!row) continue;
    for (let x = 0; x < qr.size; x++) {
      if (row[x]) {
        const x0 = Math.floor(x * cell);
        const y0 = Math.floor(y * cell);
        const x1 = Math.ceil((x + 1) * cell);
        const y1 = Math.ceil((y + 1) * cell);
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('PNG export failed.'));
      }
    }, 'image/png');
  });
}

export function formatQrOverlayLabel(rawText: string): string {
  const cleaned = rawText.replace(/^https?:\/\//i, '').trim();
  return cleaned.length > 48 ? `${cleaned.slice(0, 45)}...` : cleaned || 'Current page';
}
