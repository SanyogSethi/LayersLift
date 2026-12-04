export interface AiServerError {
  code:
    | 'TIMEOUT'
    | 'ABORTED'
    | 'NETWORK'
    | 'BAD_REQUEST'
    | 'RATE_LIMITED'
    | 'MISSING_KEY'
    | 'EMPTY_RESPONSE'
    | 'TRUNCATED_EMPTY'
    | 'BLOCKED_RESPONSE'
    | 'FORBIDDEN_ORIGIN'
    | 'PAYLOAD_TOO_LARGE'
    | 'SERVER_ERROR';
  message: string;
}

export interface AiPreviewPayload {
  endpoint: '/v1/assistant' | '/v1/explain-image';
  summary: string;
  byteLength: number;
}

export const DEFAULT_AI_SERVER_URL = 'http://localhost:8787';
export const DEFAULT_AI_TIMEOUT_MS = 28_000;

export function buildAiPreview(
  endpoint: '/v1/assistant' | '/v1/explain-image',
  payload: unknown,
): AiPreviewPayload {
  const serialized = JSON.stringify(payload);
  return {
    endpoint,
    summary: serialized.slice(0, 400),
    byteLength: new TextEncoder().encode(serialized).byteLength,
  };
}

function mapServerErrorCode(rawCode: unknown, status: number): AiServerError['code'] {
  switch (rawCode) {
    case 'MISSING_KEY':
    case 'RATE_LIMITED':
    case 'TIMEOUT':
    case 'EMPTY_RESPONSE':
    case 'TRUNCATED_EMPTY':
    case 'BLOCKED_RESPONSE':
    case 'FORBIDDEN_ORIGIN':
    case 'PAYLOAD_TOO_LARGE':
    case 'BAD_REQUEST':
    case 'SERVER_ERROR':
      return rawCode;
    default:
      if (status === 429) return 'RATE_LIMITED';
      if (status === 413) return 'PAYLOAD_TOO_LARGE';
      if (status === 403) return 'FORBIDDEN_ORIGIN';
      if (status === 504) return 'TIMEOUT';
      if (status < 500) return 'BAD_REQUEST';
      return 'SERVER_ERROR';
  }
}

export async function postAiJson(options: {
  baseUrl: string;
  path: '/v1/assistant' | '/v1/explain-image' | '/health';
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; data: unknown } | { ok: false; error: AiServerError }> {
  const fetchFn = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const timeoutState = { fired: false };

  const onExternalAbort = (): void => {
    controller.abort();
  };
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    timeoutState.fired = true;
    controller.abort();
  }, timeoutMs);

  try {
    const url = new URL(options.path, options.baseUrl).toString();
    const init: RequestInit =
      options.path === '/health'
        ? { method: 'GET', signal: controller.signal }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(options.body ?? {}),
            signal: controller.signal,
          };
    const res = await fetchFn(url, init);

    if (!res.ok) {
      let parsedErr: { error?: { code?: unknown; message?: unknown } } | null = null;
      try {
        parsedErr = (await res.json()) as { error?: { code?: unknown; message?: unknown } };
      } catch {
        parsedErr = null;
      }

      const code = mapServerErrorCode(parsedErr?.error?.code, res.status);
      const serverMsg =
        typeof parsedErr?.error?.message === 'string' && parsedErr.error.message.trim().length > 0
          ? parsedErr.error.message.trim()
          : null;

      if (code === 'RATE_LIMITED') {
        return {
          ok: false,
          error: {
            code,
            message: serverMsg ?? 'Rate limit reached. Wait a moment and try again.',
          },
        };
      }
      if (code === 'MISSING_KEY') {
        return {
          ok: false,
          error: {
            code,
            message: serverMsg ?? 'The server is missing GEMINI_API_KEY in server/.env.',
          },
        };
      }
      return {
        ok: false,
        error: {
          code,
          message:
            serverMsg ??
            (res.status < 500
              ? 'The AI server could not process this request.'
              : 'The AI server had an internal error. Wait a moment and try again.'),
        },
      };
    }

    const data: unknown = await res.json();
    return { ok: true, data };
  } catch (err) {
    if (timeoutState.fired) {
      return {
        ok: false,
        error: { code: 'TIMEOUT', message: 'AI server timed out. Your input was kept.' },
      };
    }
    if (controller.signal.aborted) {
      return { ok: false, error: { code: 'ABORTED', message: 'Request cancelled.' } };
    }
    return {
      ok: false,
      error: {
        code: 'NETWORK',
        message: err instanceof Error ? err.message : 'Could not reach the AI server.',
      },
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}
