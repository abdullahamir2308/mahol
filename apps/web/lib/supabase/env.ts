/**
 * Public Supabase settings. Both values are safe to ship to the browser.
 * The service-role / secret key must never be read here or anywhere in apps/web client code.
 * Access is by literal property so Next.js inlines NEXT_PUBLIC_* at build time.
 */
export function supabasePublicEnv(): { url: string; key: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing Supabase env: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY).",
    );
  }
  return { url, key };
}

/**
 * Cookie options for the Supabase auth cookies: `Secure` in production builds (HTTPS only).
 * Browsers treat http://localhost as secure, so local `next start` and e2e still work.
 */
export function supabaseCookieOptions(): { secure: boolean } {
  return {
    secure:
      process.env.NODE_ENV === "production" ||
      process.env.NEXT_PUBLIC_APP_ENV === "production" ||
      process.env.APP_ENV === "production",
  };
}
