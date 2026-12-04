import { useEffect, useMemo, useState } from 'react';
import { copyText } from '../../../core/clipboard';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  addRecentColour,
  computeContrastRatio,
  DEFAULT_COLOUR_SETTINGS,
  describeContrastRating,
  formatColourLabelCompact,
  formatColourValue,
  normalizeHex,
  parseHexColor,
  type ColourCopyFormat,
  type ColourSettings,
} from '../model';

interface BrowserEyeDropper {
  open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }>;
}

const DEFAULT_SAMPLE_COLOUR = '#5D866C';

export default function ColourPickerPopupView({ ctx }: ModuleUiProps) {
  const [selectedHex, setSelectedHex] = useState<string>(DEFAULT_SAMPLE_COLOUR);
  const [history, setHistory] = useState<string[]>([]);
  const [settings, setSettings] = useState<ColourSettings>(DEFAULT_COLOUR_SETTINGS);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const eyeDropperSupported =
    typeof window !== 'undefined' &&
    typeof (window as Window & { EyeDropper?: new () => BrowserEyeDropper }).EyeDropper ===
      'function';

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      ctx.storage.get<string[]>('history', []),
      ctx.storage.get<ColourSettings>('settings', DEFAULT_COLOUR_SETTINGS),
      ctx.storage.get<string>('current', DEFAULT_SAMPLE_COLOUR),
    ]).then(([savedHistory, savedSettings, savedCurrent]) => {
      if (cancelled) return;
      setHistory(Array.isArray(savedHistory) ? savedHistory : []);
      setSettings(savedSettings);
      if (parseHexColor(savedCurrent)) {
        setSelectedHex(savedCurrent);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ctx]);

  const rgb = useMemo(() => parseHexColor(selectedHex) ?? { r: 93, g: 134, b: 108 }, [selectedHex]);
  const whiteRatio = useMemo(() => computeContrastRatio(rgb, { r: 255, g: 255, b: 255 }), [rgb]);
  const blackRatio = useMemo(() => computeContrastRatio(rgb, { r: 0, g: 0, b: 0 }), [rgb]);
  const displayHex = useMemo(
    () => normalizeHex(rgb, settings.uppercaseHex),
    [rgb, settings.uppercaseHex],
  );

  function saveSettings(next: ColourSettings): void {
    setSettings(next);
    void ctx.storage.set('settings', next);
  }

  async function copyFormatted(format: ColourCopyFormat, hexToCopy = displayHex): Promise<void> {
    const value = formatColourValue(hexToCopy, format, settings.uppercaseHex);
    const copied = await copyText(value);
    if (copied) {
      setStatusMessage(`Copied ${value}`);
      setTimeout(() => {
        setStatusMessage(null);
      }, 1800);
    }
  }

  function handlePickColour(): void {
    setErrorMessage(null);
    setStatusMessage(null);

    const EyeDropperCtor = (window as Window & { EyeDropper?: new () => BrowserEyeDropper })
      .EyeDropper;
    if (!EyeDropperCtor) {
      setErrorMessage('EyeDropper API is unsupported in this browser.');
      return;
    }

    // Call EyeDropper.open() synchronously from click with zero await before it
    const dropper = new EyeDropperCtor();
    void ctx.locks.acquire('pick-mode', () => {
      // Lock ceded to another pick-mode consumer cleanly
    });

    dropper
      .open()
      .then((res) => {
        const parsed = parseHexColor(res.sRGBHex);
        if (!parsed) return;
        const canonical = normalizeHex(parsed, true);
        const nextHistory = addRecentColour(history, canonical);
        setSelectedHex(canonical);
        setHistory(nextHistory);
        void ctx.storage.set('current', canonical);
        void ctx.storage.set('history', nextHistory);
        if (settings.autoCopy) {
          void copyFormatted(settings.copyFormat, canonical);
        }
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          // Esc cancelled: keep panel unchanged
          return;
        }
        setErrorMessage(err instanceof Error ? err.message : 'Colour pick failed.');
      })
      .finally(() => {
        ctx.locks.release('pick-mode');
      });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <Button variant="primary" disabled={!eyeDropperSupported} onClick={handlePickColour}>
        Pick a colour
      </Button>

      {!eyeDropperSupported ? (
        <Notice>EyeDropper API is unavailable in this browser environment.</Notice>
      ) : null}
      {errorMessage ? <Notice tone="danger">{errorMessage}</Notice> : null}
      {statusMessage ? <Notice>{statusMessage}</Notice> : null}

      <div
        aria-label={`Selected colour ${displayHex}`}
        style={{
          height: '52px',
          borderRadius: '8px',
          background: displayHex,
          border: '1px solid var(--control-border)',
        }}
      />

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {(['HEX', 'RGB', 'HSL'] as const).map((fmt) => (
            <div
              key={fmt}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                borderBottom: fmt === 'HSL' ? 'none' : '1px solid var(--beige)',
                paddingBottom: fmt === 'HSL' ? '0' : '6px',
              }}
            >
              <span style={{ fontSize: '13px', fontFamily: 'var(--font-mono)' }}>
                {fmt} {formatColourLabelCompact(displayHex, fmt, settings.uppercaseHex)}
              </span>
              <Button
                onClick={() => {
                  void copyFormatted(fmt);
                }}
              >
                Copy
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <div>
        <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
          Recent
        </div>
        {history.length === 0 ? (
          <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
            No recent colours yet.
          </span>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {history.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Select recent colour ${hex}`}
                title={hex}
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '8px',
                  background: hex,
                  border:
                    hex.toUpperCase() === displayHex.toUpperCase()
                      ? '2px solid var(--ink)'
                      : '1px solid var(--control-border)',
                  cursor: 'pointer',
                  padding: 0,
                }}
                onClick={() => {
                  setSelectedHex(hex);
                  void ctx.storage.set('current', hex);
                }}
              />
            ))}
          </div>
        )}
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
          <strong>Contrast check</strong>
          <div>
            Against white: {whiteRatio.toFixed(2)} : 1 — {describeContrastRating(whiteRatio)}
          </div>
          <div>
            Against black: {blackRatio.toFixed(2)} : 1 — {describeContrastRating(blackRatio)}
          </div>
        </div>
      </Card>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button
          onClick={() => {
            setShowSettings((v) => !v);
          }}
        >
          {showSettings ? 'Hide settings' : 'Settings'}
        </Button>
      </div>

      {showSettings ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
                Copy format
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                {(['HEX', 'RGB', 'HSL'] as const).map((fmt) => (
                  <Button
                    key={fmt}
                    variant={settings.copyFormat === fmt ? 'primary' : 'default'}
                    aria-pressed={settings.copyFormat === fmt}
                    style={{ flex: 1 }}
                    onClick={() => {
                      saveSettings({ ...settings, copyFormat: fmt });
                    }}
                  >
                    {fmt}
                  </Button>
                ))}
              </div>
            </div>

            <label
              htmlFor="colour-auto-copy"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="colour-auto-copy"
                type="checkbox"
                checked={settings.autoCopy}
                onChange={(e) => {
                  saveSettings({ ...settings, autoCopy: e.target.checked });
                }}
              />
              <span>Copy automatically after picking</span>
            </label>

            <label
              htmlFor="colour-uppercase-hex"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="colour-uppercase-hex"
                type="checkbox"
                checked={settings.uppercaseHex}
                onChange={(e) => {
                  saveSettings({ ...settings, uppercaseHex: e.target.checked });
                }}
              />
              <span>Uppercase HEX</span>
            </label>

            <Button
              disabled={history.length === 0}
              onClick={() => {
                setHistory([]);
                void ctx.storage.set('history', []);
              }}
            >
              Clear history
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
