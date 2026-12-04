export interface ReadabilitySettings {
  longSentenceWords: number;
  readingSpeedWpm: number;
}

export const DEFAULT_READABILITY_SETTINGS: ReadabilitySettings = {
  longSentenceWords: 25,
  readingSpeedWpm: 220,
};

export const MIN_READABILITY_WORDS = 100;
export const KEY_DETAILS_MIN_RATIO = 0.1;
export const KEY_DETAILS_TARGET_RATIO = 0.125;
export const KEY_DETAILS_MAX_RATIO = 0.15;
export const MAX_KEY_DETAILS_COUNT = 12;

export interface ArticleBlockInput {
  text: string;
  blockIndex: number;
  isHeading?: boolean;
}

export interface KeyDetailsInput {
  pageTitle?: string;
  headings?: readonly string[];
  blocks?: readonly ArticleBlockInput[];
}

export interface ScoredSentenceCandidate {
  sentence: string;
  index: number;
  blockIndex: number;
  sentenceInBlock: number;
  score: number;
}

export interface ReadabilityMetrics {
  fleschEase: number;
  easeBarPercent: number;
  gradeLevel: number;
  readingTimeMin: number;
  wordCount: number;
  sentenceCount: number;
  syllableCount: number;
  wordsPerSentence: number;
  longSentenceCount: number;
  longSentences: string[];
  keyDetailsCount: number;
  keyDetails: string[];
}

export type ReadabilityResult =
  { ok: true; metrics: ReadabilityMetrics } | { ok: false; wordCount: number; message: string };

const ENGLISH_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'are',
  'but',
  'not',
  'you',
  'all',
  'any',
  'can',
  'had',
  'her',
  'was',
  'one',
  'our',
  'out',
  'has',
  'have',
  'been',
  'were',
  'they',
  'their',
  'there',
  'then',
  'than',
  'that',
  'this',
  'these',
  'those',
  'with',
  'from',
  'what',
  'when',
  'where',
  'which',
  'while',
  'who',
  'whom',
  'whose',
  'will',
  'would',
  'could',
  'should',
  'into',
  'over',
  'such',
  'only',
  'other',
  'about',
  'after',
  'before',
  'below',
  'between',
  'each',
  'every',
  'more',
  'most',
  'much',
  'many',
  'some',
  'very',
  'just',
  'also',
  'make',
  'made',
  'like',
  'time',
  'well',
  'because',
  'even',
  'both',
  'through',
  'under',
  'being',
  'same',
  'does',
  'doing',
  'done',
  'its',
  'how',
  'why',
  'she',
  'him',
  'his',
]);

const MONTH_OR_DATE_RE =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{2,4})?|\b(?:19|20)\d{2}\b|\b\d{4}-\d{2}-\d{2}\b/i;

const NUMBER_OR_AMOUNT_RE =
  /(?:[$€£¥₹]\s*\d+(?:[.,]\d+)?|\b\d+(?:[.,]\d+)?\s*(?:%|percent|million|billion|trillion|thousand|usd|eur|gbp|km|kg|gw|mw|kw|kwh|mb|gb|tb|ms|hours?|days?|weeks?|months?|years?)\b|\b\d+(?:[.,]\d+)?\b)/gi;

const DEFINITION_PHRASE_RE =
  /\b(?:is defined as|defined as|refers to|means that|stands for|known as|called the|termed|represents|consists of|is a type of|main reason|key takeaway|in summary|crucially|specifically)\b/i;

const COPULA_DEFINITION_RE = /\b[A-Z][a-zA-Z0-9-]{2,}\s+(?:is|are)\s+(?:a|an|the)\s+[a-z]{3,}/;

export function sanitizeReadabilitySettings(
  raw?: Partial<ReadabilitySettings>,
): ReadabilitySettings {
  const longWords =
    typeof raw?.longSentenceWords === 'number' && Number.isFinite(raw.longSentenceWords)
      ? Math.max(8, Math.min(80, Math.round(raw.longSentenceWords)))
      : DEFAULT_READABILITY_SETTINGS.longSentenceWords;
  const wpm =
    typeof raw?.readingSpeedWpm === 'number' && Number.isFinite(raw.readingSpeedWpm)
      ? Math.max(80, Math.min(600, Math.round(raw.readingSpeedWpm)))
      : DEFAULT_READABILITY_SETTINGS.readingSpeedWpm;
  return { longSentenceWords: longWords, readingSpeedWpm: wpm };
}

export function countSyllablesEnglish(rawWord: string): number {
  const clean = rawWord.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;

  let trimmed = clean.replace(/(?:[^laeiouy]es|ed)$/, '');
  if (trimmed.endsWith('e') && !trimmed.endsWith('le')) {
    trimmed = trimmed.slice(0, -1);
  } else if (
    trimmed.endsWith('le') &&
    trimmed.length >= 3 &&
    /[aeiouy]/.test(trimmed.slice(-3, -2))
  ) {
    trimmed = trimmed.slice(0, -1);
  }
  const normalized = trimmed.replace(/^y/, '');
  const groups = normalized.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function splitSentences(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  // Preserve existing terminal punctuation at paragraph breaks so block boundaries never get doubled
  const parts = normalized
    .replace(/([.!?])\s*\n+/g, '$1 ')
    .replace(/\n+/g, '. ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => /[a-zA-Z0-9]/.test(s));

  return parts.length > 0 ? parts : [normalized];
}

export function extractWords(text: string): string[] {
  return text.match(/[a-zA-Z0-9']+/g)?.filter((w) => /[a-zA-Z0-9]/.test(w)) ?? [];
}

function extractContentTerms(text: string): string[] {
  const raw = text.toLowerCase().match(/[a-z]{3,}/g) ?? [];
  return raw.filter((w) => !ENGLISH_STOPWORDS.has(w));
}

function splitBlockSentences(blockText: string): string[] {
  const cleaned = blockText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => /[a-zA-Z0-9]/.test(s));
  return parts.length > 0 ? parts : [cleaned];
}

/**
 * Pure heuristic scorer picking ~10-15% of main-article sentences as "Likely key details"
 * using frequent topic terms, title/heading overlap, numbers/dates/amounts, definitions,
 * and paragraph/article position. Works completely offline on device.
 */
export function selectKeyDetailSentences(
  text: string,
  options?: KeyDetailsInput,
): { selected: string[]; scored: ScoredSentenceCandidate[] } {
  const rawBlocks: ArticleBlockInput[] =
    options?.blocks && options.blocks.length > 0
      ? options.blocks.filter((b) => !b.isHeading && b.text.trim().length > 0)
      : text
          .replace(/\r\n?/g, '\n')
          .split(/\n+/)
          .map((line, idx) => ({ text: line.trim(), blockIndex: idx }))
          .filter((b) => b.text.length > 0);

  if (rawBlocks.length === 0) {
    return { selected: [], scored: [] };
  }

  const candidates: Array<{
    sentence: string;
    index: number;
    blockIndex: number;
    sentenceInBlock: number;
    words: string[];
    terms: string[];
  }> = [];

  let globalIndex = 0;
  for (let bIdx = 0; bIdx < rawBlocks.length; bIdx += 1) {
    const block = rawBlocks[bIdx];
    if (!block) continue;
    const blockSentences = splitBlockSentences(block.text);
    for (let sIdx = 0; sIdx < blockSentences.length; sIdx += 1) {
      const sentence = blockSentences[sIdx];
      if (!sentence) continue;
      const words = extractWords(sentence);
      candidates.push({
        sentence,
        index: globalIndex,
        blockIndex: bIdx,
        sentenceInBlock: sIdx,
        words,
        terms: extractContentTerms(sentence),
      });
      globalIndex += 1;
    }
  }

  if (candidates.length === 0) {
    return { selected: [], scored: [] };
  }

  const termCounts = new Map<string, number>();
  for (const cand of candidates) {
    for (const term of cand.terms) {
      termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
    }
  }

  const titleAndHeadingTerms = new Set<string>();
  if (options?.pageTitle) {
    for (const term of extractContentTerms(options.pageTitle)) {
      titleAndHeadingTerms.add(term);
    }
  }
  for (const heading of options?.headings ?? []) {
    for (const term of extractContentTerms(heading)) {
      titleAndHeadingTerms.add(term);
    }
  }

  const totalBlocks = rawBlocks.length;
  const scored: ScoredSentenceCandidate[] = candidates.map((cand) => {
    // Skip very short fragments or bare headings when choosing key details
    if (cand.words.length < 5) {
      return {
        sentence: cand.sentence,
        index: cand.index,
        blockIndex: cand.blockIndex,
        sentenceInBlock: cand.sentenceInBlock,
        score: 0,
      };
    }

    const uniqueTerms = new Set(cand.terms);
    let topicScore = 0;
    let headingOverlapScore = 0;

    for (const term of uniqueTerms) {
      const freq = termCounts.get(term) ?? 0;
      if (freq >= 2) {
        topicScore += Math.min(3, freq - 1) * 0.6;
      }
      if (titleAndHeadingTerms.has(term)) {
        headingOverlapScore += 1.8;
      }
    }

    // Cap raw boilerplate repetition while preserving dense topic and heading relevance
    const lengthNorm = Math.max(1, Math.sqrt(cand.words.length / 14));
    const normalizedTopic =
      (Math.min(3.5, topicScore) + Math.min(5.0, headingOverlapScore)) / lengthNorm;

    const numberMatches = cand.sentence.match(NUMBER_OR_AMOUNT_RE) ?? [];
    const dateBoost = MONTH_OR_DATE_RE.test(cand.sentence) ? 1.8 : 0;
    const numericScore = Math.min(3.6, numberMatches.length * 1.1) + dateBoost;

    let definitionScore = 0;
    if (DEFINITION_PHRASE_RE.test(cand.sentence)) {
      definitionScore += 2.2;
    }
    if (COPULA_DEFINITION_RE.test(cand.sentence)) {
      definitionScore += 1.6;
    }

    let positionScore = 0;
    if (cand.sentenceInBlock === 0) {
      positionScore += 1.1;
    }
    if (cand.blockIndex <= 1) {
      positionScore += 1.2;
    } else if (totalBlocks >= 4 && cand.blockIndex === totalBlocks - 1) {
      positionScore += 0.7;
    }

    const totalScore =
      Math.round((normalizedTopic + numericScore + definitionScore + positionScore) * 100) / 100;

    return {
      sentence: cand.sentence,
      index: cand.index,
      blockIndex: cand.blockIndex,
      sentenceInBlock: cand.sentenceInBlock,
      score: totalScore,
    };
  });

  const minCount = Math.max(1, Math.ceil(candidates.length * KEY_DETAILS_MIN_RATIO));
  const targetIdeal = Math.round(candidates.length * KEY_DETAILS_TARGET_RATIO);
  const maxByRatio = Math.max(1, Math.floor(candidates.length * KEY_DETAILS_MAX_RATIO));
  const clampedCount = Math.min(
    MAX_KEY_DETAILS_COUNT,
    Math.max(minCount, Math.min(maxByRatio, targetIdeal)),
  );

  const positiveRanked = [...scored]
    .filter((s) => s.score > 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));

  const pickedInOrder = positiveRanked
    .slice(0, clampedCount)
    .sort((a, b) => a.index - b.index)
    .map((s) => s.sentence);

  return { selected: pickedInOrder, scored };
}

export function formatKeyDetailsCopy(keyDetails: readonly string[]): string {
  if (keyDetails.length === 0) {
    return 'Likely key details (0): none found.';
  }
  return [
    `Likely key details (${String(keyDetails.length)}):`,
    ...keyDetails.map((s) => `- ${s}`),
  ].join('\n');
}

export function analyzeReadability(
  text: string,
  settings: ReadabilitySettings = DEFAULT_READABILITY_SETTINGS,
  keyDetailsInput?: KeyDetailsInput,
): ReadabilityResult {
  const words = extractWords(text);
  const wordCount = words.length;

  if (wordCount < MIN_READABILITY_WORDS) {
    return {
      ok: false,
      wordCount,
      message: 'Select at least 100 words for a useful score.',
    };
  }

  const sentences = splitSentences(text);
  const sentenceCount = Math.max(1, sentences.length);

  let syllableCount = 0;
  for (const w of words) {
    syllablesLoop: {
      const s = countSyllablesEnglish(w);
      if (s === 0) break syllablesLoop;
      syllableCount += s;
    }
  }
  syllableCount = Math.max(wordCount, syllableCount);

  const wordsPerSentence = wordCount / sentenceCount;
  const syllablesPerWord = syllableCount / wordCount;

  const rawEase = 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const fleschEase = Math.round(rawEase * 10) / 10;
  const easeBarPercent = Math.max(0, Math.min(100, Math.round(rawEase)));

  const rawGrade = 0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59;
  const gradeLevel = Math.max(0, Math.round(rawGrade * 10) / 10);

  const readingTimeMin = Math.max(1, Math.ceil(wordCount / settings.readingSpeedWpm));

  const longSentences = sentences.filter(
    (s) => extractWords(s).length > settings.longSentenceWords,
  );
  const { selected: keyDetails } = selectKeyDetailSentences(text, keyDetailsInput);

  return {
    ok: true,
    metrics: {
      fleschEase,
      easeBarPercent,
      gradeLevel,
      readingTimeMin,
      wordCount,
      sentenceCount,
      syllableCount,
      wordsPerSentence: Math.round(wordsPerSentence * 10) / 10,
      longSentenceCount: longSentences.length,
      longSentences,
      keyDetailsCount: keyDetails.length,
      keyDetails,
    },
  };
}

export function formatReadabilityReport(metrics: ReadabilityMetrics): string {
  return [
    'Readability Report (English text)',
    `Flesch Reading Ease: ${String(metrics.fleschEase)}`,
    `Grade level: ${String(metrics.gradeLevel)}`,
    `Reading time: ${String(metrics.readingTimeMin)} min`,
    `Words: ${String(metrics.wordCount)}`,
    `Sentences: ${String(metrics.sentenceCount)}`,
    `Words per sentence: ${String(metrics.wordsPerSentence)}`,
    `Long sentences: ${String(metrics.longSentenceCount)}`,
    `Likely key details: ${String(metrics.keyDetailsCount)}`,
  ].join('\n');
}
