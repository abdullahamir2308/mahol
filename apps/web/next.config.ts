import type { NextConfig } from "next";
import { withSentry } from "./sentry.build.config";

const nextConfig: NextConfig = {
  reactStrictMode: true,
};

export default withSentry(nextConfig);
