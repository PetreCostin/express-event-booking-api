import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

/** An error that maps to an RFC 7807 problem response. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    detail?: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(detail ?? title);
  }

  static notFound(resource: string, id: string) {
    return new ApiError(404, 'Not Found', `${resource} ${id} does not exist`);
  }

  static conflict(detail: string) {
    return new ApiError(409, 'Conflict', detail);
  }
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new ApiError(404, 'Not Found', `No route for ${req.method} ${req.path}`));
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let problem: ApiError;

  if (err instanceof ApiError) {
    problem = err;
  } else if (err instanceof ZodError) {
    problem = new ApiError(400, 'Validation Failed', 'The request is invalid', {
      errors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  } else if (err?.type === 'entity.parse.failed') {
    problem = new ApiError(400, 'Malformed JSON', 'The request body is not valid JSON');
  } else {
    console.error(JSON.stringify({ level: 'error', requestId: req.id, error: String(err?.stack ?? err) }));
    problem = new ApiError(500, 'Internal Server Error', 'Something went wrong');
  }

  res
    .status(problem.status)
    .type('application/problem+json')
    .json({
      type: 'about:blank',
      title: problem.title,
      status: problem.status,
      detail: problem.message,
      instance: req.originalUrl,
      requestId: req.id,
      ...problem.extra,
    });
};
