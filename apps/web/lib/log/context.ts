// Request context for logs: a request id (and route, hashed user id) that every log line written
// while handling the request carries automatically. There is no middleware here on purpose: the
// auth workstream owns middleware.ts (see docs/runbooks/oncall.md, "Request ids"). Route handlers
// and server actions open a context with `withRequestContext` / `withActionContext` (./request.ts).
import { AsyncLocalStorage } from "node:async_hooks";

export const REQUEST_ID_HEADER = "x-request-id";

export type RequestContext = {
  requestId: string;
  route?: string;
  userIdHash?: string;
};

const storage = new AsyncLocalStorage<RequestContext>();

// Accept ids produced by us, Vercel or a proxy, but never text that could forge log lines.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Uses the incoming id when it is well formed, otherwise makes a new one. */
export function resolveRequestId(incoming: string | null | undefined): string {
  const candidate = incoming?.trim();
  return candidate !== undefined && SAFE_REQUEST_ID.test(candidate)
    ? candidate
    : globalThis.crypto.randomUUID();
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/** Runs `fn` with a request context. Nested calls get a fresh context. */
export function runWithRequestContext<T>(
  context: { requestId?: string | null; route?: string },
  fn: () => T,
): T {
  const next: RequestContext = {
    requestId: resolveRequestId(context.requestId),
    ...(context.route === undefined ? {} : { route: context.route }),
  };
  return storage.run(next, fn);
}

/**
 * Hash of a user id for logs (`user_id_hash`): first 16 hex characters of SHA-256, salted with
 * `LOG_HASH_SALT` when set. Lets support follow one user across lines without writing the id.
 */
export async function hashUserId(userId: string): Promise<string> {
  const salt = process.env.LOG_HASH_SALT ?? "";
  const data = new TextEncoder().encode(`${salt}${userId}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Adds the hashed user id to the current request context. No-op outside a context. */
export async function bindUser(userId: string): Promise<void> {
  const context = storage.getStore();
  if (context) context.userIdHash = await hashUserId(userId);
}
