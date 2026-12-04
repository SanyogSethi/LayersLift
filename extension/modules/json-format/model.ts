export interface JsonFormatSettings {
  indent: 2 | 4;
  sortKeys: boolean;
  wrapLines: boolean;
}

export const DEFAULT_JSON_SETTINGS: JsonFormatSettings = {
  indent: 2,
  sortKeys: false,
  wrapLines: true,
};

export const LARGE_JSON_THRESHOLD_BYTES = 48 * 1024;

export interface JsonErrorLocation {
  line: number;
  column: number;
  message: string;
}

export type JsonProcessResult =
  | {
      ok: true;
      mode: 'format' | 'minify' | 'validate';
      outputText: string;
      parsed: unknown;
      hasUnsafeIntegers: boolean;
    }
  | {
      ok: false;
      error: JsonErrorLocation;
    };

/**
 * Scans raw JSON outside string literals for integer literals exceeding JS safe range
 * (`Number.MAX_SAFE_INTEGER` / `Number.MIN_SAFE_INTEGER`), since `JSON.parse` coerces
 * them to IEEE-754 floats. Never uses `eval` or mutates `JSON.parse`.
 */
export function detectUnsafeIntegers(rawJson: string): boolean {
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < rawJson.length) {
    const ch = rawJson.charAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      i += 1;
      continue;
    }

    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      let end = i + 1;
      while (end < rawJson.length && /[0-9eE.+-]/.test(rawJson.charAt(end))) {
        end += 1;
      }
      const token = rawJson.slice(i, end);
      if (/^-?\d+$/.test(token)) {
        try {
          const val = BigInt(token);
          if (val > BigInt(Number.MAX_SAFE_INTEGER) || val < BigInt(Number.MIN_SAFE_INTEGER)) {
            return true;
          }
        } catch {
          // Ignore malformed numeric token; JSON.parse will report exact error
        }
      }
      i = end;
      continue;
    }

    i += 1;
  }

  return false;
}

function positionToLineColumn(raw: string, pos: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(raw.length, pos));
  const prefix = raw.slice(0, clamped);
  const lines = prefix.split('\n');
  const line = lines.length;
  const lastLine = lines[lines.length - 1] ?? '';
  return { line, column: lastLine.length + 1 };
}

export function extractJsonErrorLocation(rawJson: string, err: unknown): JsonErrorLocation {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lineColMatch = rawMessage.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColMatch?.[1] && lineColMatch[2]) {
    return {
      line: Number.parseInt(lineColMatch[1], 10),
      column: Number.parseInt(lineColMatch[2], 10),
      message: rawMessage,
    };
  }
  const posMatch = rawMessage.match(/at position\s+(\d+)/i);
  if (posMatch?.[1]) {
    const pos = Number.parseInt(posMatch[1], 10);
    const { line, column } = positionToLineColumn(rawJson, pos);
    return { line, column, message: rawMessage };
  }
  return { line: 1, column: 1, message: rawMessage };
}

export function sortJsonKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJsonKeysDeep(item));
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
      sorted[key] = sortJsonKeysDeep(record[key]);
    }
    return sorted;
  }
  return value;
}

export function processJsonText(
  rawJson: string,
  mode: 'format' | 'minify' | 'validate',
  settings: JsonFormatSettings,
): JsonProcessResult {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: { line: 1, column: 1, message: 'Paste JSON or read the current tab first.' },
    };
  }

  try {
    const parsedRaw: unknown = JSON.parse(trimmed);
    const parsed = settings.sortKeys ? sortJsonKeysDeep(parsedRaw) : parsedRaw;
    const hasUnsafeIntegers = detectUnsafeIntegers(trimmed);
    const outputText =
      mode === 'minify' ? JSON.stringify(parsed) : JSON.stringify(parsed, null, settings.indent);

    return {
      ok: true,
      mode,
      outputText,
      parsed,
      hasUnsafeIntegers,
    };
  } catch (err) {
    return {
      ok: false,
      error: extractJsonErrorLocation(trimmed, err),
    };
  }
}

export interface JsonTreeNode {
  path: string;
  keyLabel: string | null;
  value: unknown;
  isContainer: boolean;
  summary: string;
  childEntries: Array<{ keyLabel: string; childPath: string; value: unknown }>;
}

export function buildJsonPathSegment(parentPath: string, keyOrIndex: string | number): string {
  if (typeof keyOrIndex === 'number') {
    return parentPath ? `${parentPath}[${String(keyOrIndex)}]` : `[${String(keyOrIndex)}]`;
  }
  if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(keyOrIndex)) {
    return parentPath ? `${parentPath}.${keyOrIndex}` : keyOrIndex;
  }
  const quoted = JSON.stringify(keyOrIndex);
  return parentPath ? `${parentPath}[${quoted}]` : `[${quoted}]`;
}

export function inspectJsonNode(
  path: string,
  keyLabel: string | null,
  value: unknown,
): JsonTreeNode {
  if (Array.isArray(value)) {
    const items = value as unknown[];
    return {
      path,
      keyLabel,
      value,
      isContainer: true,
      summary: `[ ${String(items.length)} items ]`,
      childEntries: items.map((item, index) => ({
        keyLabel: String(index),
        childPath: buildJsonPathSegment(path, index),
        value: item,
      })),
    };
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>);
    return {
      path,
      keyLabel,
      value,
      isContainer: true,
      summary: `{ ${String(entries.length)} keys }`,
      childEntries: entries.map(([k, v]) => ({
        keyLabel: k,
        childPath: buildJsonPathSegment(path, k),
        value: v,
      })),
    };
  }
  return {
    path,
    keyLabel,
    value,
    isContainer: false,
    summary: value === undefined ? 'undefined' : JSON.stringify(value),
    childEntries: [],
  };
}

export function collectAllContainerPaths(value: unknown, basePath = ''): string[] {
  const out: string[] = [];
  if (Array.isArray(value)) {
    out.push(basePath || '$');
    (value as unknown[]).forEach((child, idx) => {
      out.push(...collectAllContainerPaths(child, buildJsonPathSegment(basePath, idx)));
    });
  } else if (typeof value === 'object' && value !== null) {
    out.push(basePath || '$');
    for (const [k, child] of Object.entries(value as Record<string, unknown>)) {
      out.push(...collectAllContainerPaths(child, buildJsonPathSegment(basePath, k)));
    }
  }
  return out;
}

export function matchesJsonSearch(keyLabel: string | null, value: unknown, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (keyLabel?.toLowerCase().includes(q)) return true;
  if (value === null) return 'null'.includes(q);
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).toLowerCase().includes(q);
  }
  if (typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return (value as unknown[]).some((v, idx) => matchesJsonSearch(String(idx), v, q));
  }
  return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
    matchesJsonSearch(k, v, q),
  );
}
