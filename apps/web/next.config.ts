import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { supabaseCoverPatterns } from "./lib/covers/remote-patterns";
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
