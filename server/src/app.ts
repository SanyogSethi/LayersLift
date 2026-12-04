import express, { type NextFunction, type Request, type Response } from 'express';
import type { ServerConfig } from './config.ts';
import type { AiProvider } from './providers/types.ts';
import { assistantRequestSchema, explainImageRequestSchema } from './validation.ts';

const EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})$/;

export function isAllowedOrigin(
  origin: string | undefined,
  allowedExtensionIds: readonly string[],
): boolean {
  if (!origin) {
    // Non-browser local tools (e.g. curl /health) send no Origin header.
    return true;
  }
  const match = EXTENSION_ORIGIN_RE.exec(origin);
  if (!match) {
    return false;
  }
  const extId = match[1];
  if (!extId) {
    return false;
  }
  if (allowedExtensionIds.length === 0) {
    return true;
  }
  return allowedExtensionIds.includes(extId);
}

export function createRateLimiter(options: {
  maxPerMinute: number;
  now?: () => number;
}): (req: Request, res: Response, next: NextFunction) => void {
  const nowFn = options.now ?? (() => Date.now());
  const windowMs = 60_000;
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req, res, next) => {
    const key = req.ip || 'local';
    const currentNow = nowFn();
    const bucket = buckets.get(key);
    if (!bucket || currentNow >= bucket.resetAt) {
      buckets.set(key, { count: 1, resetAt: currentNow + windowMs });
      next();
      return;
    }
    if (bucket.count >= options.maxPerMinute) {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests from this client. Wait a moment and try again.',
        },
      });
      return;
    }
    bucket.count += 1;
    next();
  };
}

export function createServerApp(options: {
  config: ServerConfig;
  provider: AiProvider;
  now?: () => number;
}) {
  const app = express();
  const { config, provider } = options;

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!isAllowedOrigin(origin, config.allowedExtensionIds)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_ORIGIN',
          message: 'Origin not permitted by LayersLift server CORS policy.',
        },
      });
      return;
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(config.geminiApiKey),
      provider: provider.name,
      model: config.geminiModel,
      thinkingLevel: config.thinkingLevel,
    });
  });

  const rateLimiter = createRateLimiter({
    maxPerMinute: config.rateLimitMaxPerMinute,
    ...(options.now ? { now: options.now } : {}),
  });

  app.post('/v1/assistant', rateLimiter, express.json({ limit: '100kb' }), async (req, res) => {
    const parsed = assistantRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: parsed.error.issues[0]?.message ?? 'Invalid assistant request payload.',
        },
      });
      return;
    }

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const result = await provider.runAssistant(parsed.data, abortController.signal);
    if (!result.ok) {
      res.status(result.status).json({
        error: {
          code: result.code,
          message: result.message,
        },
      });
      return;
    }

    res.json(result.data);
  });

  app.post('/v1/explain-image', rateLimiter, express.json({ limit: '5mb' }), async (req, res) => {
    const parsed = explainImageRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: parsed.error.issues[0]?.message ?? 'Invalid explain-image request payload.',
        },
      });
      return;
    }

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const result = await provider.runExplainImage(parsed.data, abortController.signal);
    if (!result.ok) {
      res.status(result.status).json({
        error: {
          code: result.code,
          message: result.message,
        },
      });
      return;
    }

    res.json(result.data);
  });

  // Handle oversized body and malformed JSON cleanly without leaking stack traces.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      typeof err === 'object' &&
      err !== null &&
      'type' in err &&
      (err as { type?: unknown }).type === 'entity.too.large'
    ) {
      res.status(413).json({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request payload exceeds the server size limit.',
        },
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: 'Malformed JSON body.',
        },
      });
      return;
    }
    next(err);
  });

  return app;
}
