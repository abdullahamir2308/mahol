import type { Database } from "@mahol/db";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { supabaseCookieOptions, supabasePublicEnv } from "./env";

interface PendingCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

/**
 * Session refresh for the proxy (Next 16's renamed middleware). Reads the auth cookies from the
 * request, lets Supabase refresh an expired access token, and records the new cookies so they can
 * be written to whatever response the proxy returns (next or redirect).
 *
 * Refreshed cookies are also written back onto the request, so Server Components rendered for this
 * request see the fresh session.
 */
export async function updateSession(request: NextRequest) {
  const { url, key } = supabasePublicEnv();
  const pending: PendingCookie[] = [];
  let cacheHeaders: Record<string, string> = {};

  const supabase = createServerClient<Database>(url, key, {
    cookieOptions: supabaseCookieOptions(),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const cookie of cookiesToSet) {
          request.cookies.set(cookie.name, cookie.value);
          pending.push(cookie);
        }
        cacheHeaders = { ...cacheHeaders, ...headers };
      },
    },
  });

  // getClaims() verifies the JWT (refreshing it first when expired). Don't run code between
  // creating the client and this call: a stale session could sign the user out at random.
  const { data } = await supabase.auth.getClaims();
  const userId = typeof data?.claims?.sub === "string" ? data.claims.sub : null;

  /** Copies refreshed auth cookies (and no-cache headers) onto the outgoing response. */
  function applyTo<T extends NextResponse>(response: T): T {
    for (const { name, value, options } of pending) response.cookies.set(name, value, options);
    for (const [header, value] of Object.entries(cacheHeaders)) response.headers.set(header, value);
    return response;
  }

  return { supabase, userId, applyTo };
}
