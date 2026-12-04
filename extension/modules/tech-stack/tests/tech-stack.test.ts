import { describe, expect, it } from 'vitest';
import {
  buildProbeConfig,
  detectTechStack,
  formatTechStackCopy,
  getBundledTechRules,
  pickScanForTab,
  sanitizePageProbe,
  upsertTabScan,
} from '../model';

describe('Website Tech Stack Detector model', () => {
  it('uses an original non-GPL MIT ruleset and builds a valid main-world probe config', () => {
    const bundle = getBundledTechRules();
    expect(bundle.license).toContain('MIT');
    expect(bundle.license.toLowerCase()).not.toContain('gpl');
    expect(bundle.rules.length).toBeGreaterThanOrEqual(15);

    const config = buildProbeConfig(bundle.rules);
    expect(config.domPropPrefixes).toContain('__reactFiber$');
    expect(config.globals.some((g) => g.key === 'React')).toBe(true);
  });

  it('detects React from DOM node fiber properties even with no window.React global', () => {
    const output = detectTechStack({
      globals: [],
      domProps: [{ prefix: '__reactFiber$', nodeHint: 'div#root' }],
      domSelectors: [],
      metaTags: [],
      scriptUrls: [],
    });

    const react = output.detections.find((d) => d.id === 'react');
    expect(react).toBeDefined();
    expect(react?.confidence).toBe('High');
    expect(react?.evidence).toEqual([
      { kind: 'DOM node property', detail: '__reactFiber$* on <div#root>' },
    ]);
    expect(output.headersChecked).toBe(false);
    expect(formatTechStackCopy(output)).toContain('Server response headers are not checked');
  });

  it('evaluates globals, meta tags, script URLs, confidence filtering, and untrusted sanitization', () => {
    const rawUntrusted = sanitizePageProbe({
      globals: [{ key: 'jQuery', version: '3.7.1\u0000\u0007' }],
      domProps: [],
      domSelectors: ['[class*="svelte-"]'], // single weight 1 -> Low confidence Svelte
      metaTags: [{ name: 'Generator', content: 'Astro v4.2 <script>alert(1)</script>\n\t' }],
      scriptUrls: ['https://cdn.example.com/_next/static/chunks/main.js'],
    });

    expect(rawUntrusted.globals[0]?.version).toBe('3.7.1');
    expect(rawUntrusted.metaTags[0]?.name).toBe('generator');
    expect(rawUntrusted.metaTags[0]?.content).not.toContain('\n');

    const defaultOut = detectTechStack(rawUntrusted, { settings: { showLowConfidence: false } });
    expect(defaultOut.detections.some((d) => d.id === 'jquery' && d.version === '3.7.1')).toBe(
      true,
    );
    expect(defaultOut.detections.some((d) => d.id === 'astro' && d.confidence === 'High')).toBe(
      true,
    );
    expect(defaultOut.detections.some((d) => d.id === 'nextjs' && d.confidence === 'High')).toBe(
      true,
    );
    expect(defaultOut.detections.some((d) => d.id === 'svelte')).toBe(false);
    expect(defaultOut.hiddenLowConfidenceCount).toBe(1);

    const withLow = detectTechStack(rawUntrusted, { settings: { showLowConfidence: true } });
    expect(withLow.detections.some((d) => d.id === 'svelte' && d.confidence === 'Low')).toBe(true);
  });

  it('matches saved scans strictly by both tabId and exact URL and never leaks across pages', () => {
    const emptyProbe = sanitizePageProbe({ globals: [{ key: '__NEXT_DATA__' }] });
    const map = upsertTabScan(
      {},
      { tabId: 10, url: 'https://a.test/home', scannedAt: 100, probe: emptyProbe },
    );

    expect(pickScanForTab(map, 10, 'https://a.test/home')).not.toBeNull();
    expect(pickScanForTab(map, 10, 'https://a.test/other')).toBeNull();
    expect(pickScanForTab(map, 11, 'https://a.test/home')).toBeNull();
    expect(pickScanForTab(map, undefined, 'https://a.test/home')).toBeNull();
  });
});
