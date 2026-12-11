import { ApiError } from './errors.js';

export interface Cursor {
  startsAt: string;
  id: string;
}

/**
 * Opaque cursors for keyset pagination. Unlike OFFSET, keyset pagination stays
 * fast on large tables and does not skip or repeat rows when data changes
 * between pages.
 */
export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

export function decodeCursor(raw: string): Cursor {
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof value?.startsAt === 'string' && typeof value?.id === 'string') {
      return value;
    }
  } catch {
    // fall through
  }
  throw new ApiError(400, 'Bad Request', 'The cursor is invalid');
}
