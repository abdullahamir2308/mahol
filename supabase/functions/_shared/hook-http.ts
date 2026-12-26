/** What the two Auth hooks (send-sms, send-email) share: deadlines, answers, and knowing the local stack. */

export function json(
  status: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class DeadlineError extends Error {}

/** Runs `work` with a deadline, even if it ignores the signal. */
export async function withTimeout<T>(
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Reject first: an adapter that stops on the signal must not hide that this was a timeout.
      reject(new DeadlineError("timed out"));
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

const LOCAL_HOSTS = new Set(["kong", "localhost", "127.0.0.1", "host.docker.internal"]);

/**
 * True only for the local stack. Decided from SUPABASE_URL, which the platform injects and nobody can
 * set by hand (the SUPABASE_ prefix is reserved): plain http to a local host. Anything else, a missing
 * value included, counts as deployed.
 */
export function isLocalStack(supabaseUrl: string | undefined): boolean {
  try {
    const url = new URL(supabaseUrl ?? "");
    return url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}
