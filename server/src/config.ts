export type ThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';
export const DEFAULT_PORT = 8787;
export const DEFAULT_MAX_OUTPUT_TOKENS = 2048;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 25_000;
export const DEFAULT_RATE_LIMIT_PER_MIN = 30;

export interface ServerConfig {
  port: number;
  geminiApiKey: string;
  geminiModel: string;
  thinkingLevel: ThinkingLevel;
  allowedExtensionIds: readonly string[];
  rateLimitMaxPerMinute: number;
  upstreamTimeoutMs: number;
  maxOutputTokens: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseThinkingLevel(raw: string | undefined): ThinkingLevel {
  const upper = raw?.trim().toUpperCase();
  if (upper === 'MINIMAL' || upper === 'LOW' || upper === 'MEDIUM' || upper === 'HIGH') {
    return upper;
  }
  return 'LOW';
}

export function loadServerConfig(
  env: Record<string, string | undefined> = process.env,
): ServerConfig {
  const rawModel = env['GEMINI_MODEL']?.trim();
  const rawIds = env['ALLOWED_EXTENSION_IDS']?.trim() ?? '';
  const allowedExtensionIds = rawIds
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

  return {
    port: parsePositiveInt(env['PORT'], DEFAULT_PORT),
    geminiApiKey: env['GEMINI_API_KEY']?.trim() ?? '',
    geminiModel: rawModel && rawModel.length > 0 ? rawModel : DEFAULT_GEMINI_MODEL,
    thinkingLevel: parseThinkingLevel(env['GEMINI_THINKING_LEVEL']),
    allowedExtensionIds,
    rateLimitMaxPerMinute: parsePositiveInt(
      env['RATE_LIMIT_MAX_PER_MINUTE'],
      DEFAULT_RATE_LIMIT_PER_MIN,
    ),
    upstreamTimeoutMs: parsePositiveInt(env['UPSTREAM_TIMEOUT_MS'], DEFAULT_UPSTREAM_TIMEOUT_MS),
    maxOutputTokens: parsePositiveInt(env['MAX_OUTPUT_TOKENS'], DEFAULT_MAX_OUTPUT_TOKENS),
  };
}
