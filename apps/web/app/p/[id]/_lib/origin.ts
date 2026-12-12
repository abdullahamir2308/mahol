import { headers } from "next/headers";

const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i;

/**
 * The public origin ("https://mahol.app") used in share links and Open Graph URLs.
 * `NEXT_PUBLIC_SITE_URL` (set per environment by the infra) wins; otherwise the request's own host,
 * which is what a local `next start` and preview deployments need.
 */
export function resolveOrigin(input: {
  configured?: string | null;
  host?: string | null;
  proto?: string | null;
}): string {
  const configured = input.configured?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // fall through to the request host
    }
  }
  const host = input.host?.split(",")[0]?.trim() ?? "";
  if (!HOST.test(host)) return "http://localhost:3000";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);
  const proto = input.proto?.split(",")[0]?.trim() === "http" || local ? "http" : "https";
  return `${proto}://${host}`;
}

export async function siteOrigin(): Promise<string> {
  const h = await headers();
  return resolveOrigin({
    configured: process.env.NEXT_PUBLIC_SITE_URL,
    host: h.get("x-forwarded-host") ?? h.get("host"),
    proto: h.get("x-forwarded-proto"),
  });
}

export const planPath = (planId: string) => `/p/${planId}`;
export const ogImagePath = (planId: string) => `/api/og?plan=${encodeURIComponent(planId)}`;
