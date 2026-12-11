import { isUuid } from './client';

/**
 * Keyset cursor for lists ordered by (starts_at, id). `startsAt` is kept as the exact string
 * Postgres returned (microsecond precision); converting through Date would drop precision and
 * skip or repeat rows.
 */
export interface PlanCursor {
  startsAt: string;
  id: string;
}

// ISO-8601 timestamp as emitted by PostgREST/Postgres, e.g. 2027-01-15T10:00:00.123456+00:00 or ...Z
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

export function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && TIMESTAMP_RE.test(value) && !Number.isNaN(Date.parse(value));
}

function toBase64Url(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
}

/** Opaque, URL-safe cursor string. */
export function encodeCursor(cursor: PlanCursor): string {
  if (!isTimestamp(cursor.startsAt) || !isUuid(cursor.id)) {
    throw new TypeError('encodeCursor: invalid cursor');
  }
  return toBase64Url(JSON.stringify([cursor.startsAt, cursor.id]));
}

/**
 * Decode a cursor from untrusted input (e.g. a URL). Returns null for anything malformed, so a
 * tampered cursor can never inject PostgREST filter syntax.
 */
export function decodeCursor(value: string | null | undefined): PlanCursor | null {
  if (!value || value.length > 200 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(value));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [startsAt, id] = parsed as unknown[];
    if (!isTimestamp(startsAt) || !isUuid(id)) return null;
    return { startsAt, id };
  } catch {
    return null;
  }
}

/** PostgREST `or` filter selecting rows strictly after the cursor in (starts_at, id) order. */
export function afterCursorFilter(cursor: PlanCursor): string {
  // Values are validated above; quoting protects the ':' '.' '+' characters in timestamps.
  return `starts_at.gt."${cursor.startsAt}",and(starts_at.eq."${cursor.startsAt}",id.gt.${cursor.id})`;
}
