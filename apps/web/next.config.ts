import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { supabaseCoverPatterns } from "./lib/covers/remote-patterns";
import {
  cspHeaders,
  ENFORCED_SECURITY_HEADERS,
  PERMISSIONS_POLICY_VERIFY,
  siteUrlProblem,
} from "./lib/security/headers";
import { withSentry } from "./sentry.build.config";

// Locale comes from a cookie / Accept-Language (no /en or /ur URL prefix), see i18n/request.ts.
const withNextIntl = createNextIntlPlugin({
  requestConfig: "./i18n/request.ts",
  experimental: {
    messages: {
      path: "../../packages/i18n/messages",
      format: "json",
      locales: "infer",
      precompile: true,
    },
  },
});

// L6 (W2.8): staging and production builds fail here, clearly, without their public origin.
const siteUrlError = siteUrlProblem();
if (siteUrlError) throw new Error(`[mahol] ${siteUrlError}`);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Next 16.5 `next dev` writes a managed block into apps/web/AGENTS.md (and, with the upgrade reminders
  // on, a second one). Agents here read CLAUDE.md and docs/, so both are off (docs: next-config-js/agentRules).
  agentRules: false,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@mahol/ui", "@mahol/i18n"],
  images: {
    remotePatterns: supabaseCoverPatterns(),
    formats: ["image/webp"],
    // Library covers are immutable static files; keep optimised variants for 31 days.
    minimumCacheTTL: 2_678_400,
  },
  experimental: {
    agentUpgrade: false,
    // Import only the icons/components that are used from these barrels.
    optimizePackageImports: ["lucide-react", "@mahol/ui"],
  },
  async headers() {
    return [
      {
        // W2.8 M1 + Phase 2.5 G2: enforced on every route (lib/security/headers.ts). The CSP is one
        // static string (no nonce), so prerendered and CDN-cached pages carry it too. Build with
        // CSP_MODE=report-only to fall back to report-only (docs/runbooks/rollback.md). Later rules
        // override a key for their path.
        source: "/:path*",
        headers: [
          ...ENFORCED_SECURITY_HEADERS,
          ...cspHeaders({ dev: process.env.NODE_ENV === "development" }),
        ],
      },
      {
        // S16 host verification takes photos: camera allowed for our own origin on this page only.
        source: "/verify/:path*",
        headers: [{ key: "Permissions-Policy", value: PERMISSIONS_POLICY_VERIFY }],
      },
      {
        // The service worker must always be re-fetched so updates roll out, and may control the whole origin.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
          { key: "Content-Type", value: "text/javascript; charset=utf-8" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          { key: "Content-Type", value: "application/manifest+json; charset=utf-8" },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
      {
        // S15 family pages carry a secret token in the path (W2.5): never send it on as a Referer,
        // never index, never store in a shared or browser cache (a revoked link must stop working).
        source: "/share/:token*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      {
        // Icons and brand images are content-addressed by file name when they change; a day is safe.
        source: "/(icons|brand|covers)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
      },
    ];
  },
};

export default withSentry(withNextIntl(nextConfig));
