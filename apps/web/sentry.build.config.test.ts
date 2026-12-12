import { beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  withSentryConfig: vi.fn((config: object) => config),
}));
vi.mock("@sentry/nextjs/config", () => sentry);

import { resolveBuildSettings, withSentry } from "./sentry.build.config";

beforeEach(() => sentry.withSentryConfig.mockClear());

describe("source map upload (CI uploads only when SENTRY_AUTH_TOKEN exists)", () => {
  it("is skipped with no environment at all", () => {
    expect(resolveBuildSettings({}).uploadsSourceMaps).toBe(false);
  });

  it("is skipped when the token is an empty string (an unset GitHub secret)", () => {
    const settings = resolveBuildSettings({
      SENTRY_AUTH_TOKEN: "",
      SENTRY_ORG: "mahol",
      SENTRY_PROJECT: "web",
    });
    expect(settings.uploadsSourceMaps).toBe(false);
    expect(settings.authToken).toBeUndefined();
  });

  it("is skipped when the organisation or project is missing", () => {
    expect(
      resolveBuildSettings({ SENTRY_AUTH_TOKEN: "t", SENTRY_PROJECT: "web" }).uploadsSourceMaps,
    ).toBe(false);
    expect(
      resolveBuildSettings({ SENTRY_AUTH_TOKEN: "t", SENTRY_ORG: "mahol" }).uploadsSourceMaps,
    ).toBe(false);
  });

  it("runs when token, organisation and project are all set", () => {
    const settings = resolveBuildSettings({
      SENTRY_AUTH_TOKEN: "t",
      SENTRY_ORG: "mahol",
      SENTRY_PROJECT: "web",
    });
    expect(settings).toMatchObject({ uploadsSourceMaps: true, org: "mahol", project: "web" });
  });
});

describe("release and deploy environment", () => {
  it("release is the git SHA, with SENTRY_RELEASE taking priority", () => {
    expect(resolveBuildSettings({ GIT_COMMIT_SHA: "g" }).release).toBe("g");
    expect(resolveBuildSettings({ GIT_COMMIT_SHA: "g", VERCEL_GIT_COMMIT_SHA: "v" }).release).toBe(
      "v",
    );
    expect(resolveBuildSettings({ GIT_COMMIT_SHA: "g", SENTRY_RELEASE: "r" }).release).toBe("r");
    expect(resolveBuildSettings({}).release).toBeUndefined();
  });

  it("records staging and production deploys only", () => {
    expect(resolveBuildSettings({ APP_ENV: "staging" }).deployEnv).toBe("staging");
    expect(resolveBuildSettings({ APP_ENV: "production" }).deployEnv).toBe("production");
    expect(resolveBuildSettings({ APP_ENV: "development" }).deployEnv).toBeUndefined();
    expect(resolveBuildSettings({}).deployEnv).toBeUndefined();
  });
});

describe("bundle size (initial JS budget 170 KB gz, docs/ops.md §8.6)", () => {
  type Optimizations = Record<string, boolean>;
  const optimizationsFor = (env: Record<string, string>) => {
    sentry.withSentryConfig.mockClear();
    withSentry({}, env);
    const [, options] = sentry.withSentryConfig.mock.calls[0] as unknown as [
      unknown,
      { bundleSizeOptimizations: Optimizations },
    ];
    return options.bundleSizeOptimizations;
  };

  it("leaves tracing, replay and debug code out of the bundles by default", () => {
    expect(resolveBuildSettings({}).includesTracing).toBe(false);
    expect(optimizationsFor({})).toEqual({
      excludeDebugStatements: true,
      excludeTracing: true,
      excludeReplayIframe: true,
      excludeReplayShadowDom: true,
      excludeReplayWorker: true,
    });
  });

  it("ships tracing code only when a traces sample rate above 0 is set at build time", () => {
    expect(
      resolveBuildSettings({ NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: "0.1" }).includesTracing,
    ).toBe(true);
    expect(optimizationsFor({ NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: "0.1" })).toMatchObject({
      excludeTracing: false,
      excludeReplayWorker: true,
    });
    expect(optimizationsFor({ NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: "0" })).toMatchObject({
      excludeTracing: true,
    });
  });
});

describe("withSentry", () => {
  it("makes no telemetry or upload request by default and keeps the Next.js config intact", () => {
    const result = withSentry({ reactStrictMode: true, env: { OTHER: "kept" } }, {});
    expect(sentry.withSentryConfig).toHaveBeenCalledTimes(1);
    const [config, options] = sentry.withSentryConfig.mock.calls[0] as unknown as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(config).toMatchObject({ reactStrictMode: true, env: { OTHER: "kept" } });
    expect(options).toMatchObject({
      telemetry: false,
      sourcemaps: { upload: false, delete: true },
      release: { setCommits: false, deploy: false },
    });
    expect(options.authToken).toBeUndefined();
    expect(result).toMatchObject({ reactStrictMode: true });
  });

  it("uploads, deletes the maps afterwards and exposes the release to the browser when configured", () => {
    withSentry(
      {},
      {
        SENTRY_AUTH_TOKEN: "t",
        SENTRY_ORG: "mahol",
        SENTRY_PROJECT: "web",
        GIT_COMMIT_SHA: "0123abc",
        APP_ENV: "staging",
        CI: "true",
      },
    );
    const [config, options] = sentry.withSentryConfig.mock.calls[0] as unknown as [
      { env: Record<string, string> },
      Record<string, unknown>,
    ];
    expect(config.env.NEXT_PUBLIC_SENTRY_RELEASE).toBe("0123abc");
    expect(options).toMatchObject({
      org: "mahol",
      project: "web",
      authToken: "t",
      silent: false,
      telemetry: false,
      sourcemaps: { upload: true, delete: true },
      release: { name: "0123abc", deploy: { env: "staging" } },
    });
  });

  it("warns instead of failing the build when a Sentry step errors", () => {
    withSentry({}, {});
    const [, options] = sentry.withSentryConfig.mock.calls[0] as unknown as [
      unknown,
      { errorHandler: (error: Error) => void },
    ];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(() => options.errorHandler(new Error("upload failed"))).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("upload failed"));
  });
});
