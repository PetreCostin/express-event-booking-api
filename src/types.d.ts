declare global {
  namespace Express {
    interface Request {
      /** Correlation id, taken from X-Request-Id or generated. */
      id: string;
    }
  }
}

export {};
