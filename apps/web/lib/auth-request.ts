/** What the two routes that ask Supabase Auth for a code share (/auth/otp and /auth/email-code). Server only. */
import type { Database } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";
import { supabasePublicEnv } from "./supabase/env";

/** No session needed to ask for a code: a bare publishable-key client, nothing persisted. */
export function codeRequestClient() {
  const { url, key } = supabasePublicEnv();
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Hostnames a Turnstile token may come from: the request's own and the public site's. */
export function allowedHostnames(request: Request): string[] {
  const hosts = new Set([new URL(request.url).hostname]);
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site) {
    try {
      hosts.add(new URL(site).hostname);
    } catch {
      // Not a URL: ignore.
    }
  }
  return [...hosts];
}

/**
 * The site's address as Supabase Auth accepts it in a redirect: hosted, NEXT_PUBLIC_SITE_URL is also Auth's
 * site_url. Without one (local), a loopback address, which Auth always accepts.
 */
export function authSiteUrl(configured = process.env.NEXT_PUBLIC_SITE_URL): string {
  try {
    const { origin, hostname } = new URL(configured ?? "");
    if (hostname !== "localhost") return origin;
  } catch {
    // Not set, or not a URL.
  }
  return "http://127.0.0.1:3000";
}
