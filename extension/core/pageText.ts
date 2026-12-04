export interface ExtractedPageText {
  title: string;
  url: string;
  text: string;
  wordCount: number;
}

const MAX_EXTRACTED_CHARS = 80_000;

export function cleanPageText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_EXTRACTED_CHARS);
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

/**
 * Extracts visible article/body text from a Document while ignoring LayersLift hosts
 * and non-content elements. Returned text must always be treated as untrusted data.
 */
export function extractDocumentPageText(doc: Document): ExtractedPageText {
  const clone = doc.body.cloneNode(true) as HTMLElement;
  const unwanted = clone.querySelectorAll(
    'script, style, noscript, template, svg, [data-layerslift-host], [aria-hidden="true"]',
  );
  for (const el of unwanted) {
    el.remove();
  }
  const text = cleanPageText(clone.innerText || clone.textContent || '');
  return {
    title: doc.title || '',
    url: doc.location.href || '',
    text,
    wordCount: countWords(text),
  };
}
