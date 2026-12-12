import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { withSentry } from "./sentry.build.config";

// Locale comes from a cookie / Accept-Language (no /en or /ur URL prefix), see i18n/request.ts.
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@mahol/ui", "@mahol/i18n"],
  experimental: {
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
        // Icons and brand images are content-addressed by file name when they change; a day is safe.
        source: "/(icons|brand)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
      },
    ];
  },
};

export default withSentry(withNextIntl(nextConfig));
