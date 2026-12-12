// Sentry must be a complete no-op without a DSN, in all three runtimes and in the instrumentation hook.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  loaded: vi.fn(),
  init: vi.fn(),
  captureException: vi.fn(),
  captureRequestError: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => {
  sentry.loaded();
  return sentry;
});

const DSN = "https://public@o0.ingest.sentry.test/1";

async function load(path: string) {
  vi.resetModules();
  return import(path);
}

type Listener = (event: unknown) => void;

/** A browser `window` that records listeners so tests can fire events at it. */
function stubWindow() {
  const listeners = new Map<string, Set<Listener>>();
  const fake = {
    addEventListener: vi.fn((type: string, listener: Listener) => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    }),
    removeEventListener: vi.fn((type: string, listener: Listener) => {
      listeners.get(type)?.delete(listener);
    }),
    emit(type: string, event: unknown) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
    count: (type: string) => listeners.get(type)?.size ?? 0,
  };
  vi.stubGlobal("window", fake);
  return fake;
}

beforeEach(() => {
  for (const name of [
    "NEXT_PUBLIC_SENTRY_DSN",
    "NEXT_PUBLIC_APP_ENV",
    "APP_ENV",
    "SENTRY_RELEASE",
    "VERCEL_GIT_COMMIT_SHA",
    "GIT_COMMIT_SHA",
    "NEXT_PUBLIC_SENTRY_RELEASE",
    "NEXT_PUBLIC_SENTRY_SAMPLE_RATE",
    "NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE",
    "NEXT_RUNTIME",
  ]) {
    vi.stubEnv(name, "");
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  ["server", "./sentry.server.config"],
  ["edge", "./sentry.edge.config"],
])("Sentry %s init", (_runtime, path) => {
  it("does not initialise without a DSN", async () => {
    await load(path);
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it("does not initialise for a blank DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "   ");
    await load(path);
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it("initialises once with the DSN, environment, sample rates and no PII", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_SAMPLE_RATE", "0.5");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE", "0.1");
    await load(path);
    expect(sentry.init).toHaveBeenCalledTimes(1);
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: DSN,
        environment: "staging",
        sampleRate: 0.5,
        tracesSampleRate: 0.1,
        sendDefaultPii: false,
        beforeSend: expect.any(Function),
        beforeBreadcrumb: expect.any(Function),
      }),
    );
  });

  it("leaves tracing off unless a rate above 0 is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    await load(path);
    expect(sentry.init.mock.calls[0]![0]).not.toHaveProperty("tracesSampleRate");
  });
});

describe("release", () => {
  it("is the git SHA on the server, in the same order as /api/health", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "vercelsha");
    vi.stubEnv("GIT_COMMIT_SHA", "gitsha");
    await load("./sentry.server.config");
    expect(sentry.init.mock.calls[0]![0].release).toBe("vercelsha");
  });

  it("falls back to GIT_COMMIT_SHA, which the deploy workflows set", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.stubEnv("GIT_COMMIT_SHA", "gitsha");
    await load("./sentry.server.config");
    expect(sentry.init.mock.calls[0]![0].release).toBe("gitsha");
  });
});

describe("Sentry client init (instrumentation-client.ts)", () => {
  it("loads nothing and listens to nothing without a DSN", async () => {
    const fake = stubWindow();
    const client = await load("./instrumentation-client");
    client.onRouterTransitionStart("/p/1", "push");
    expect(sentry.loaded).not.toHaveBeenCalled();
    expect(sentry.init).not.toHaveBeenCalled();
    expect(fake.addEventListener).not.toHaveBeenCalled();
    expect(sentry.captureRouterTransitionStart).not.toHaveBeenCalled();
  });

  it("loads Sentry lazily, initialises once with replay off and the build-time release", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.stubEnv("NEXT_PUBLIC_APP_ENV", "staging");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_RELEASE", "buildsha");
    stubWindow();
    await load("./instrumentation-client");
    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
    const options = sentry.init.mock.calls[0]![0];
    expect(options).toMatchObject({
      dsn: DSN,
      environment: "staging",
      release: "buildsha",
      sendDefaultPii: false,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
    });
    expect(options).not.toHaveProperty("integrations");
  });

  it("buffers errors raised before the SDK has loaded and replays them, then stops listening", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    const fake = stubWindow();
    await load("./instrumentation-client");
    expect(fake.count("error")).toBe(1);
    expect(fake.count("unhandledrejection")).toBe(1);

    const early = new Error("hydration failed");
    const rejected = new Error("promise rejected");
    fake.emit("error", { error: early, message: "hydration failed" });
    fake.emit("error", { error: undefined, message: "Script error." });
    fake.emit("unhandledrejection", { reason: rejected });

    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
    expect(sentry.captureException.mock.calls.map(([error]) => error)).toEqual([
      early,
      "Script error.",
      rejected,
    ]);
    expect(fake.count("error")).toBe(0);
    expect(fake.count("unhandledrejection")).toBe(0);
  });

  it("buffers at most 20 early errors", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    const fake = stubWindow();
    await load("./instrumentation-client");
    for (let index = 0; index < 50; index += 1)
      fake.emit("error", { error: new Error(`e${index}`) });
    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
    expect(sentry.captureException).toHaveBeenCalledTimes(20);
  });

  it("forwards router transitions once Sentry is loaded", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    stubWindow();
    const client = await load("./instrumentation-client");
    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
    client.onRouterTransitionStart("/p/1", "push");
    await vi.waitFor(() =>
      expect(sentry.captureRouterTransitionStart).toHaveBeenCalledWith("/p/1", "push"),
    );
  });

  it("never throws or rejects when the SDK fails to load (ad blocker, offline)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    stubWindow();
    vi.resetModules();
    vi.doMock("@sentry/nextjs", () => {
      throw new Error("blocked");
    });
    try {
      const client = await import("./instrumentation-client");
      expect(() => client.onRouterTransitionStart("/p/1", "push")).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      // Put the shared mock back for the tests that follow.
      vi.doMock("@sentry/nextjs", () => {
        sentry.loaded();
        return sentry;
      });
    }
  });
});

describe("instrumentation.ts", () => {
  it("loads the server config on the Node runtime only", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    const { register } = await load("./instrumentation");
    await register();
    expect(sentry.init).toHaveBeenCalledTimes(1);
  });

  it("loads the edge config on the Edge runtime only", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    const { register } = await load("./instrumentation");
    await register();
    expect(sentry.init).toHaveBeenCalledTimes(1);
  });

  it("does nothing for another runtime, and nothing without a DSN", async () => {
    vi.stubEnv("NEXT_RUNTIME", "other");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    const other = await load("./instrumentation");
    await other.register();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const withoutDsn = await load("./instrumentation");
    await withoutDsn.register();
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it("reports request errors through Sentry", async () => {
    const instrumentation = await load("./instrumentation");
    expect(instrumentation.onRequestError).toBe(sentry.captureRequestError);
  });
});
