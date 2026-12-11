import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { RequestHandler } from 'express';
import { ApiError } from './errors.js';

/** Reuses an incoming X-Request-Id (for tracing across services) or creates one. */
export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.get('x-request-id');
  req.id = incoming && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
};

/** One JSON log line per request. */
export const requestLogger: RequestHandler = (req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    console.log(
      JSON.stringify({
        level: 'info',
        requestId: req.id,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Math.round(ms * 10) / 10,
      }),
    );
  });
  next();
};

/** Protects admin routes with a shared API key, compared in constant time. */
export function requireApiKey(expected: string): RequestHandler {
  const expectedBuf = Buffer.from(expected);
  return (req, _res, next) => {
    const given = Buffer.from(req.get('x-api-key') ?? '');
    const ok = given.length === expectedBuf.length && timingSafeEqual(given, expectedBuf);
    next(ok ? undefined : new ApiError(401, 'Unauthorized', 'A valid X-API-Key header is required'));
  };
}

interface StoredResponse {
  request_hash: string;
  status_code: number;
  response_body: string;
}

/**
 * Makes POST requests safe to retry. The first response for an Idempotency-Key
 * is stored, and a retry with the same key and body gets the same response
 * without running the handler again (for example, no double booking).
 */
export function idempotency(db: DatabaseSync): RequestHandler {
  const find = db.prepare(
    'SELECT request_hash, status_code, response_body FROM idempotency_keys WHERE key = ? AND scope = ?',
  );
  const save = db.prepare(
    `INSERT OR IGNORE INTO idempotency_keys (key, scope, request_hash, status_code, response_body, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );

  return (req, res, next) => {
    const key = req.get('idempotency-key');
    if (!key) return next();
    if (key.length > 255) {
      return next(new ApiError(400, 'Bad Request', 'Idempotency-Key must be at most 255 characters'));
    }

    const scope = `${req.method} ${req.baseUrl}${req.path}`;
    const hash = createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const stored = find.get(key, scope) as StoredResponse | undefined;

    if (stored) {
      if (stored.request_hash !== hash) {
        return next(
          new ApiError(422, 'Idempotency Key Reused', 'This Idempotency-Key was used with a different request body'),
        );
      }
      res.set('Idempotent-Replayed', 'true');
      return res.status(stored.status_code).json(JSON.parse(stored.response_body));
    }

    // Capture the response so it can be replayed later. Server errors are not
    // stored, so the client can retry them.
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode < 500) {
        save.run(key, scope, hash, res.statusCode, JSON.stringify(body), new Date().toISOString());
      }
      return originalJson(body);
    };
    next();
  };
}
