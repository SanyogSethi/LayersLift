import rulesBundle from './rules.json';
import type { RawTechProbeResult, TechProbeConfig } from './probe';

export type TechConfidence = 'High' | 'Medium' | 'Low';

export type TechEvidenceKind =
  'JavaScript global' | 'DOM node property' | 'Script address' | 'Meta tag' | 'Page element';

export interface TechEvidenceItem {
  kind: TechEvidenceKind;
  detail: string;
}

export interface TechDetection {
  id: string;
  name: string;
  category: string;
  confidence: TechConfidence;
  score: number;
  version?: string;
  evidence: TechEvidenceItem[];
}

export interface TechScanOutput {
  detections: TechDetection[];
  totalDetectedCount: number;
  hiddenLowConfidenceCount: number;
  headersChecked: false;
  rulesetLicense: string;
}

export interface TechStackSettings {
  showLowConfidence: boolean;
}

export const DEFAULT_TECH_STACK_SETTINGS: TechStackSettings = {
  showLowConfidence: false,
};

export interface TabTechScanRecord {
  tabId: number;
  url: string;
  scannedAt: number;
  probe: RawTechProbeResult;
}

export type TabTechScanMap = Record<string, TabTechScanRecord>;

interface RuleWeightedMatch {
  weight: number;
}

interface GlobalRule extends RuleWeightedMatch {
  key: string;
  versionPath?: string;
}

interface DomPropRule extends RuleWeightedMatch {
  prefix: string;
}

interface DomSelectorRule extends RuleWeightedMatch {
  selector: string;
}

interface ScriptRule extends RuleWeightedMatch {
  pattern: string;
}

interface MetaRule extends RuleWeightedMatch {
  name: string;
  pattern: string;
}

export interface TechRule {
  id: string;
  name: string;
  category: string;
  globals?: GlobalRule[];
  domProps?: DomPropRule[];
  domSelectors?: DomSelectorRule[];
  scripts?: ScriptRule[];
  meta?: MetaRule[];
}

export interface TechRulesBundle {
  license: string;
  rules: TechRule[];
}

const BUNDLED_RULES = rulesBundle as TechRulesBundle;
const MAX_STORED_TABS = 20;

const CONTROL_CHARS_RE = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  'g',
);

/**
 * Strips control characters, trims, and clamps untrusted strings read from web pages.
 */
export function sanitizeUntrustedText(raw: unknown, maxLength = 160): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

/**
 * Treats every field returned by a page probe as untrusted input.
 */
export function sanitizePageProbe(raw: unknown): RawTechProbeResult {
  const input = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;

  const globals = Array.isArray(input['globals'])
    ? input['globals']
        .slice(0, 80)
        .map((item) => {
          const obj = (typeof item === 'object' && item !== null ? item : {}) as Record<
            string,
            unknown
          >;
          const key = sanitizeUntrustedText(obj['key'], 64);
          const version = sanitizeUntrustedText(obj['version'], 40);
          if (!key) return null;
          return version ? { key, version } : { key };
        })
        .filter((x): x is { key: string; version?: string } => x !== null)
    : [];

  const domProps = Array.isArray(input['domProps'])
    ? input['domProps']
        .slice(0, 60)
        .map((item) => {
          const obj = (typeof item === 'object' && item !== null ? item : {}) as Record<
            string,
            unknown
          >;
          const prefix = sanitizeUntrustedText(obj['prefix'], 64);
          const nodeHint = sanitizeUntrustedText(obj['nodeHint'], 64) || 'element';
          if (!prefix) return null;
          return { prefix, nodeHint };
        })
        .filter((x): x is { prefix: string; nodeHint: string } => x !== null)
    : [];

  const domSelectors = Array.isArray(input['domSelectors'])
    ? input['domSelectors']
        .slice(0, 60)
        .map((s) => sanitizeUntrustedText(s, 100))
        .filter(Boolean)
    : [];

  const metaTags = Array.isArray(input['metaTags'])
    ? input['metaTags']
        .slice(0, 60)
        .map((item) => {
          const obj = (typeof item === 'object' && item !== null ? item : {}) as Record<
            string,
            unknown
          >;
          const name = sanitizeUntrustedText(obj['name'], 64).toLowerCase();
          const content = sanitizeUntrustedText(obj['content'], 160);
          if (!name) return null;
          return { name, content };
        })
        .filter((x): x is { name: string; content: string } => x !== null)
    : [];

  const scriptUrls = Array.isArray(input['scriptUrls'])
    ? input['scriptUrls']
        .slice(0, 120)
        .map((s) => sanitizeUntrustedText(s, 220))
        .filter(Boolean)
    : [];

  return {
    globals,
    domProps,
    domSelectors,
    metaTags,
    scriptUrls,
  };
}

export function sanitizeTechStackSettings(raw: unknown): TechStackSettings {
  const input = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    showLowConfidence: Boolean(input['showLowConfidence']),
  };
}

export function getBundledTechRules(): TechRulesBundle {
  return BUNDLED_RULES;
}

export function buildProbeConfig(
  rules: readonly TechRule[] = BUNDLED_RULES.rules,
): TechProbeConfig {
  const globalMap = new Map<string, string | undefined>();
  const domPrefixes = new Set<string>();
  const domSelectors = new Set<string>();

  for (const rule of rules) {
    for (const g of rule.globals ?? []) {
      if (!globalMap.has(g.key) || (!globalMap.get(g.key) && g.versionPath)) {
        globalMap.set(g.key, g.versionPath);
      }
    }
    for (const dp of rule.domProps ?? []) {
      domPrefixes.add(dp.prefix);
    }
    for (const ds of rule.domSelectors ?? []) {
      domSelectors.add(ds.selector);
    }
  }

  return {
    globals: [...globalMap.entries()].map(([key, versionPath]) =>
      versionPath ? { key, versionPath } : { key },
    ),
    domPropPrefixes: [...domPrefixes],
    domSelectors: [...domSelectors],
  };
}

function scoreToConfidence(score: number): TechConfidence {
  if (score >= 3) return 'High';
  if (score === 2) return 'Medium';
  return 'Low';
}

const CONFIDENCE_RANK: Record<TechConfidence, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
};

function shortenScriptEvidence(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, 'https://example.invalid');
    if (parsed.origin !== 'https://example.invalid') {
      return sanitizeUntrustedText(`${parsed.hostname}${parsed.pathname}`, 140);
    }
    return sanitizeUntrustedText(parsed.pathname, 140);
  } catch {
    return sanitizeUntrustedText(rawUrl, 140);
  }
}

export function detectTechStack(
  rawProbe: unknown,
  options: {
    settings?: TechStackSettings;
    bundle?: TechRulesBundle;
  } = {},
): TechScanOutput {
  const probe = sanitizePageProbe(rawProbe);
  const settings = sanitizeTechStackSettings(options.settings);
  const bundle = options.bundle ?? BUNDLED_RULES;

  const globalByKey = new Map(probe.globals.map((g) => [g.key, g]));
  const domPropByPrefix = new Map(probe.domProps.map((dp) => [dp.prefix, dp]));
  const matchedSelectorSet = new Set(probe.domSelectors);

  const allMatches: TechDetection[] = [];

  for (const rule of bundle.rules) {
    let score = 0;
    let detectedVersion: string | undefined;
    const evidence: TechEvidenceItem[] = [];

    for (const gRule of rule.globals ?? []) {
      const hit = globalByKey.get(gRule.key);
      if (hit) {
        score += gRule.weight;
        if (!detectedVersion && hit.version) {
          detectedVersion = hit.version;
        }
        evidence.push({
          kind: 'JavaScript global',
          detail: hit.version ? `window.${hit.key} (${hit.version})` : `window.${hit.key}`,
        });
      }
    }

    for (const dpRule of rule.domProps ?? []) {
      const hit = domPropByPrefix.get(dpRule.prefix);
      if (hit) {
        score += dpRule.weight;
        evidence.push({
          kind: 'DOM node property',
          detail: `${hit.prefix}* on <${hit.nodeHint}>`,
        });
      }
    }

    for (const dsRule of rule.domSelectors ?? []) {
      if (matchedSelectorSet.has(dsRule.selector)) {
        score += dsRule.weight;
        evidence.push({
          kind: 'Page element',
          detail: dsRule.selector,
        });
      }
    }

    const matchedScriptDetails = new Set<string>();
    for (const sRule of rule.scripts ?? []) {
      const needle = sRule.pattern.toLowerCase();
      const matchedUrl = probe.scriptUrls.find((url) => url.toLowerCase().includes(needle));
      if (matchedUrl) {
        score += sRule.weight;
        const short = shortenScriptEvidence(matchedUrl);
        if (!matchedScriptDetails.has(short)) {
          matchedScriptDetails.add(short);
          evidence.push({
            kind: 'Script address',
            detail: short,
          });
        }
      }
    }

    for (const mRule of rule.meta ?? []) {
      const targetName = mRule.name.toLowerCase();
      const pattern = mRule.pattern.toLowerCase();
      const hit = probe.metaTags.find(
        (m) => m.name === targetName && (!pattern || m.content.toLowerCase().includes(pattern)),
      );
      if (hit) {
        score += mRule.weight;
        evidence.push({
          kind: 'Meta tag',
          detail: hit.content ? `${hit.name}: ${hit.content}` : `meta[name="${hit.name}"]`,
        });
      }
    }

    if (score > 0 && evidence.length > 0) {
      allMatches.push({
        id: rule.id,
        name: rule.name,
        category: rule.category,
        confidence: scoreToConfidence(score),
        score,
        ...(detectedVersion ? { version: detectedVersion } : {}),
        evidence,
      });
    }
  }

  allMatches.sort((a, b) => {
    const confDiff = CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence];
    if (confDiff !== 0) return confDiff;
    const catDiff = a.category.localeCompare(b.category);
    if (catDiff !== 0) return catDiff;
    return a.name.localeCompare(b.name);
  });

  const visible = settings.showLowConfidence
    ? allMatches
    : allMatches.filter((item) => item.confidence !== 'Low');

  const hiddenLowConfidenceCount = settings.showLowConfidence
    ? 0
    : allMatches.filter((item) => item.confidence === 'Low').length;

  return {
    detections: visible,
    totalDetectedCount: allMatches.length,
    hiddenLowConfidenceCount,
    headersChecked: false,
    rulesetLicense: bundle.license,
  };
}

export function groupDetectionsByCategory(
  detections: readonly TechDetection[],
): { category: string; items: TechDetection[] }[] {
  const byCategory = new Map<string, TechDetection[]>();
  for (const item of detections) {
    const list = byCategory.get(item.category);
    if (list) {
      list.push(item);
    } else {
      byCategory.set(item.category, [item]);
    }
  }
  return [...byCategory.entries()].map(([category, items]) => ({ category, items }));
}

/**
 * Returns the saved scan ONLY when BOTH the active tab ID and exact URL match.
 * Never returns another tab's or another URL's scan result.
 */
export function pickScanForTab(
  rawMap: unknown,
  tabId: number | undefined,
  tabUrl: string | undefined,
): TabTechScanRecord | null {
  if (tabId === undefined || !tabUrl || typeof rawMap !== 'object' || rawMap === null) {
    return null;
  }
  const map = rawMap as Record<string, unknown>;
  const record = map[String(tabId)] as Record<string, unknown> | undefined;
  if (
    !record ||
    record['tabId'] !== tabId ||
    typeof record['url'] !== 'string' ||
    record['url'] !== tabUrl ||
    typeof record['probe'] !== 'object' ||
    record['probe'] === null
  ) {
    return null;
  }
  return {
    tabId,
    url: record['url'],
    scannedAt: typeof record['scannedAt'] === 'number' ? record['scannedAt'] : 0,
    probe: sanitizePageProbe(record['probe']),
  };
}

export function upsertTabScan(rawMap: unknown, nextRecord: TabTechScanRecord): TabTechScanMap {
  const next: TabTechScanMap = {};
  if (typeof rawMap === 'object' && rawMap !== null) {
    for (const [key, val] of Object.entries(rawMap as Record<string, unknown>)) {
      if (val && typeof val === 'object' && key !== String(nextRecord.tabId)) {
        next[key] = val as TabTechScanRecord;
      }
    }
  }
  next[String(nextRecord.tabId)] = nextRecord;

  const entries = Object.entries(next);
  if (entries.length <= MAX_STORED_TABS) {
    return next;
  }
  entries.sort((a, b) => (b[1].scannedAt || 0) - (a[1].scannedAt || 0));
  return Object.fromEntries(entries.slice(0, MAX_STORED_TABS));
}

export function formatTechStackCopy(output: TechScanOutput): string {
  const lines = output.detections.map((d) => {
    const versionPart = d.version ? ` (${d.version})` : '';
    return `${d.name}${versionPart} [${d.category}] — ${d.confidence}`;
  });
  lines.push('Note: Server response headers are not checked.');
  return lines.join('\n');
}

export function formatTechStackJson(output: TechScanOutput, pageUrl?: string): string {
  return JSON.stringify(
    {
      url: pageUrl ? sanitizeUntrustedText(pageUrl, 220) : undefined,
      headersChecked: output.headersChecked,
      rulesetLicense: output.rulesetLicense,
      detections: output.detections,
    },
    null,
    2,
  );
}
