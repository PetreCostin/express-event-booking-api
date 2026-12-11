import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';
import { ApiError, errorHandler, notFoundHandler } from './errors.js';
import { requestId, requestLogger } from './middleware.js';
import { bookingRoutes, eventRoutes } from './routes.js';

export interface AppOptions {
  db: DatabaseSync;
  adminApiKey: string;
  /** Requests per minute per IP. 0 disables rate limiting. */
  rateLimitPerMinute?: number;
  logRequests?: boolean;
}

const openApiSpec = parse(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));

export function createApp(options: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use(requestId);
  if (options.logRequests) app.use(requestLogger);
  if (options.rateLimitPerMinute) {
    app.use(
      rateLimit({
        windowMs: 60_000,
        limit: options.rateLimitPerMinute,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (_req, _res, next) => next(new ApiError(429, 'Too Many Requests', 'Slow down and retry later')),
      }),
    );
  }
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    options.db.prepare('SELECT 1').get();
    res.json({ status: 'ok' });
  });
  app.get('/openapi.json', (_req, res) => res.json(openApiSpec));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use('/events', eventRoutes(options.db, options.adminApiKey));
  app.use('/bookings', bookingRoutes(options.db));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
