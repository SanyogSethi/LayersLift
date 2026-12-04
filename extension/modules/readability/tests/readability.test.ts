import { describe, expect, it } from 'vitest';
import {
  analyzeReadability,
  countSyllablesEnglish,
  DEFAULT_READABILITY_SETTINGS,
  formatKeyDetailsCopy,
  formatReadabilityReport,
  MAX_KEY_DETAILS_COUNT,
  selectKeyDetailSentences,
} from '../model';

describe('Readability Analyzer model and Likely key details scorer', () => {
  it('enforces the 100-word minimum and counts English syllables consistently', () => {
    expect(countSyllablesEnglish('cat')).toBe(1);
    expect(countSyllablesEnglish('simple')).toBe(2);
    expect(countSyllablesEnglish('reading')).toBe(2);
    expect(countSyllablesEnglish('accessibility')).toBe(6);

    const tooShort = analyzeReadability('Short sample sentence under one hundred words.');
    expect(tooShort).toEqual({
      ok: false,
      wordCount: 7,
      message: 'Select at least 100 words for a useful score.',
    });
  });

  it('computes Flesch Reading Ease, grade level, reading time, and long sentences', () => {
    const shortSentence = 'Simple clear words make reading fast and easy for everyone today.';
    const longSentence =
      'This intentionally long sentence continues for quite a while with many extra clauses so that it exceeds twenty-five words in total and gets flagged clearly for rewriting.';
    const text = Array.from({ length: 10 }, () => shortSentence).join(' ') + ' ' + longSentence;

    const res = analyzeReadability(text, DEFAULT_READABILITY_SETTINGS);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.metrics.wordCount).toBeGreaterThanOrEqual(100);
      expect(res.metrics.longSentenceCount).toBe(1);
      expect(res.metrics.fleschEase).toBeGreaterThan(20);
      expect(res.metrics.gradeLevel).toBeGreaterThan(0);
      expect(res.metrics.readingTimeMin).toBe(1);
      expect(res.metrics.keyDetailsCount).toBeGreaterThanOrEqual(1);

      const report = formatReadabilityReport(res.metrics);
      expect(report).toContain('Readability Report (English text)');
      expect(report).toContain('Flesch Reading Ease:');
      expect(report).toContain('Likely key details:');
    }
  });

  it('scores likely key details using topic terms, title/headings, numbers/dates/amounts, definitions, and position', () => {
    const filler =
      'Ordinary background context fills out the surrounding discussion without introducing specific metrics or definitions.';
    const strongKey =
      'Solar thermal storage is defined as trapping daytime heat in molten salt, achieving 94% efficiency at $42 million per plant in 2026.';

    const blocks = [
      {
        blockIndex: 0,
        text: `${strongKey} ${filler} ${filler}`,
      },
      ...Array.from({ length: 8 }, (_, idx) => ({
        blockIndex: idx + 1,
        text: `${filler} ${filler}`,
      })),
    ];
    const fullText = blocks.map((b) => b.text).join('\n');

    const res = analyzeReadability(fullText, DEFAULT_READABILITY_SETTINGS, {
      pageTitle: 'Solar Thermal Storage Economics',
      headings: ['Molten Salt Efficiency and Cost'],
      blocks,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.metrics.keyDetailsCount).toBeGreaterThanOrEqual(2);
      expect(res.metrics.keyDetailsCount).toBeLessThanOrEqual(4);
      expect(res.metrics.keyDetails).toContain(strongKey);

      const copied = formatKeyDetailsCopy(res.metrics.keyDetails);
      expect(copied).toContain(`Likely key details (${String(res.metrics.keyDetailsCount)}):`);
      expect(copied).toContain(strongKey);
    }
  });

  it('selects 10-15% of sentences with an upper cap and skips headings', () => {
    const blocks20 = Array.from({ length: 10 }, (_, idx) => ({
      blockIndex: idx,
      text: `Storage milestone ${String(idx + 1)} delivered 25% more grid capacity in 2026. Secondary filler words describe routine daily operations around the plant.`,
    }));
    const { selected: sel20 } = selectKeyDetailSentences('', {
      pageTitle: 'Storage Capacity',
      blocks: [
        { blockIndex: 0, text: 'Ignored heading 2026 with 99%', isHeading: true },
        ...blocks20,
      ],
    });
    expect(sel20.length).toBeGreaterThanOrEqual(2);
    expect(sel20.length).toBeLessThanOrEqual(3);
    expect(sel20).not.toContain('Ignored heading 2026 with 99%');

    // Large article (120 sentences) is capped cleanly at MAX_KEY_DETAILS_COUNT
    const blocks120 = Array.from({ length: 60 }, (_, idx) => ({
      blockIndex: idx,
      text: `Metric ${String(idx + 1)} hit 80% output in 2026. Another routine line gives general context here.`,
    }));
    const { selected: sel120 } = selectKeyDetailSentences('', {
      pageTitle: 'Grid Output Report',
      blocks: blocks120,
    });
    expect(sel120.length).toBe(MAX_KEY_DETAILS_COUNT);
  });
});
