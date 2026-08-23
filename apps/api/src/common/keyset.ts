export interface Cursor {
  /** Postgres' own text, never a JS Date — see encode. */
  createdAt: string;
  id: string;
}

/**
 * `createdAt` must be what Postgres printed. timestamptz holds microseconds and
 * Date.toISOString truncates to milliseconds, which silently drops every row inside the
 * truncated microsecond at each page boundary.
 */
export const encodeCursor = (createdAt: string, id: string): string =>
  Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');

export function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  const decoded = Buffer.from(value, 'base64url').toString('utf8');
  const at = decoded.lastIndexOf('|');
  if (at <= 0) return null;
  const createdAt = decoded.slice(0, at);
  const id = decoded.slice(at + 1);
  return createdAt && id ? { createdAt, id } : null;
}
