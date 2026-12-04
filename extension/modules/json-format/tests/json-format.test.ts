import { describe, expect, it } from 'vitest';
import {
  buildJsonPathSegment,
  collectAllContainerPaths,
  DEFAULT_JSON_SETTINGS,
  detectUnsafeIntegers,
  processJsonText,
} from '../model';

describe('JSON Formatter model', () => {
  it('formats, sorts keys, minifies, and detects unsafe integers', () => {
    const raw = '{"b":1,"a":9007199254740993}';
    expect(detectUnsafeIntegers(raw)).toBe(true);
    expect(detectUnsafeIntegers('{"a":"9007199254740993","safe":42}')).toBe(false);

    const formatted = processJsonText(raw, 'format', {
      indent: 2,
      sortKeys: true,
      wrapLines: true,
    });
    expect(formatted.ok).toBe(true);
    if (formatted.ok) {
      expect(formatted.hasUnsafeIntegers).toBe(true);
      expect(formatted.outputText.indexOf('"a"')).toBeLessThan(formatted.outputText.indexOf('"b"'));
    }

    const minified = processJsonText('{"x": [1, 2]}', 'minify', DEFAULT_JSON_SETTINGS);
    expect(minified.ok).toBe(true);
    if (minified.ok) {
      expect(minified.outputText).toBe('{"x":[1,2]}');
    }
  });

  it('reports line and column on invalid JSON and builds tree paths', () => {
    const invalid = processJsonText(
      '{\n  "name": "ok",\n  bad\n}',
      'validate',
      DEFAULT_JSON_SETTINGS,
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.line).toBeGreaterThanOrEqual(1);
      expect(invalid.error.column).toBeGreaterThanOrEqual(1);
    }

    expect(buildJsonPathSegment('', 'items')).toBe('items');
    expect(buildJsonPathSegment('items', 0)).toBe('items[0]');
    expect(buildJsonPathSegment('items[0]', 'full name')).toBe('items[0]["full name"]');
    expect(collectAllContainerPaths({ items: [{ a: 1 }] })).toEqual(['$', 'items', 'items[0]']);
  });
});
