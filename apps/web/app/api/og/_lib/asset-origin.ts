/**
 * The origin the OG route fetches its own static assets from (brand lockup, library covers).
 * Never the request's Host header in a deployment: a spoofed Host would make the route fetch,
 * and the per-instance logo cache keep, an attacker's image. Order: NEXT_PUBLIC_SITE_URL, then
 * Vercel's own deployment host (VERCEL_URL), then the request origin only when it's local
 * (`next dev` / `next start`). Null means "no trusted origin": the card renders without them.
 */
export function ogAssetOrigin(env: {
  siteUrl?: string | null;
  vercelUrl?: string | null;
  requestOrigin: string;
}): string | null {
  for (const candidate of [env.siteUrl, env.vercelUrl ? `https://${env.vercelUrl}` : null]) {
    const value = candidate?.trim();
    if (!value) continue;
    try {
      return new URL(value).origin;
    } catch {
      // try the next one
    }
  }
  try {
    const url = new URL(env.requestOrigin);
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}
