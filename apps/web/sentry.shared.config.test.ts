import { describe, expect, it } from "vitest";
import {
  parseRate,
  resolveEnvironment,
  resolveSentryOptions,
  scrubBreadcrumb,
  scrubSentryEvent,
} from "./sentry.shared.config";

const DSN = "https://public@o0.ingest.sentry.test/1";

describe("resolveSentryOptions", () => {
  it.each([undefined, "", "   "])("returns null (Sentry disabled) for the DSN %j", (dsn) => {
    expect(resolveSentryOptions({ dsn })).toBeNull();
  });

  it("builds options with safe defaults when only a DSN is given", () => {
    const options = resolveSentryOptions({ dsn: ` ${DSN} ` });
    expect(options).toMatchObject({
      dsn: DSN,
      environment: "development",
      sampleRate: 1,
      sendDefaultPii: false,
    });
    expect(options).not.toHaveProperty("release");
    // Tracing stays off (no option at all) unless a rate above 0 is configured.
    expect(options).not.toHaveProperty("tracesSampleRate");
  });

  it("uses the release (git SHA) and environment it is given", () => {
    const options = resolveSentryOptions({ dsn: DSN, release: "0123abc", environment: "staging" });
    expect(options).toMatchObject({ release: "0123abc", environment: "staging" });
  });

  it("reads sample rates from the environment values", () => {
    const options = resolveSentryOptions({ dsn: DSN, sampleRate: "0.5", tracesSampleRate: "0.1" });
    expect(options).toMatchObject({ sampleRate: 0.5, tracesSampleRate: 0.1 });
  });

  it("treats a traces rate of 0 or garbage as tracing off", () => {
    expect(resolveSentryOptions({ dsn: DSN, tracesSampleRate: "0" })).not.toHaveProperty(
      "tracesSampleRate",
    );
    expect(resolveSentryOptions({ dsn: DSN, tracesSampleRate: "abc" })).not.toHaveProperty(
      "tracesSampleRate",
    );
  });
});

describe("resolveEnvironment", () => {
  it("accepts staging and production in any case", () => {
    expect(resolveEnvironment("staging")).toBe("staging");
    expect(resolveEnvironment(" Production ")).toBe("production");
  });

  it("maps everything else to development, so a mislabelled build never alerts as production", () => {
    for (const value of [undefined, "", "prod", "preview", "test", "PRODUCTION1"]) {
      expect(resolveEnvironment(value)).toBe("development");
    }
  });
});

describe("parseRate", () => {
  it("clamps to [0, 1] and falls back for missing or invalid values", () => {
    expect(parseRate("0.25", 1)).toBe(0.25);
    expect(parseRate("5", 1)).toBe(1);
    expect(parseRate("-1", 1)).toBe(0);
    expect(parseRate("abc", 0.3)).toBe(0.3);
    expect(parseRate("", 0.3)).toBe(0.3);
    expect(parseRate(undefined, 0.3)).toBe(0.3);
    expect(parseRate("Infinity", 0.3)).toBe(0.3);
  });
});

describe("scrubSentryEvent (no phone numbers or emails reach Sentry)", () => {
  const dirty = {
    event_id: "abc",
    release: "0123abc",
    message: "failed for ali@example.com",
    transaction: "/u/03001234567",
    user: { id: "user-uuid-1", email: "ali@example.com", ip_address: "1.2.3.4", username: "ali" },
    exception: {
      values: [
        {
          type: "Error",
          value: "OTP to +923001234567 failed",
          stacktrace: { frames: [{ lineno: 3 }] },
        },
      ],
    },
    request: {
      url: "https://mahol.test/sign-in?phone=%2B923001234567&next=/p/abc",
      query_string: "phone=%2B923001234567&next=/p/abc",
      cookies: { session: "secret" },
      env: { REMOTE_ADDR: "1.2.3.4" },
      headers: {
        Cookie: "sb=secret",
        Authorization: "Bearer secret",
        "X-Forwarded-For": "1.2.3.4",
        "User-Agent": "Mozilla/5.0",
      },
      data: { phone: "+923001234567", city: "lahore" },
    },
    breadcrumbs: [
      {
        category: "fetch",
        message: "POST 03001234567",
        data: { url: "/api/otp?phone=0300", method: "POST" },
      },
      { category: "navigation", data: { from: "/a?email=x@y.co", to: "/b" } },
    ],
    extra: { phone: "+923001234567", note: "mail ali@example.com" },
    contexts: { trace: { trace_id: "4bf92f3577b34da6a3ce929d0e0e4736" } },
    tags: { request_id: "req-12345678", email: "ali@example.com" },
  };

  const clean = scrubSentryEvent(dirty as never) as unknown as typeof dirty;
  const serialised = JSON.stringify(clean);

  it("leaves no phone number or email anywhere in the event", () => {
    expect(serialised).not.toMatch(/923001234567|03001234567|ali@example|x@y\.co/);
    expect(serialised).not.toMatch(/Bearer secret|sb=secret|1\.2\.3\.4/);
  });

  it("keeps only the opaque user id", () => {
    expect(clean.user).toEqual({ id: "user-uuid-1" });
    expect(scrubSentryEvent({ user: { email: "a@b.co" } } as never)).not.toHaveProperty("user");
  });

  it("removes cookies and the request environment and redacts sensitive headers", () => {
    expect(clean.request).not.toHaveProperty("cookies");
    expect(clean.request).not.toHaveProperty("env");
    expect(clean.request.headers).toMatchObject({
      Cookie: "[redacted]",
      Authorization: "[redacted]",
      "X-Forwarded-For": "[redacted]",
      "User-Agent": "Mozilla/5.0",
    });
    expect(clean.request.data).toEqual({ phone: "[redacted]", city: "lahore" });
  });

  it("scrubs URLs and query strings but keeps the useful parts", () => {
    expect(clean.request.url).toContain("next=/p/abc");
    expect(clean.request.query_string).toContain("next=/p/abc");
    expect(clean.breadcrumbs[0]!.data).toMatchObject({ method: "POST" });
  });

  it("keeps what is needed to debug: release, stack frames, trace id, request id tag", () => {
    expect(clean.release).toBe("0123abc");
    expect(clean.exception.values[0]!.stacktrace).toEqual({ frames: [{ lineno: 3 }] });
    expect(clean.contexts.trace.trace_id).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(clean.tags.request_id).toBe("req-12345678");
  });

  it("does not mutate the original event", () => {
    expect(dirty.message).toBe("failed for ali@example.com");
    expect(dirty.user.email).toBe("ali@example.com");
  });

  it("survives events with no optional sections", () => {
    expect(scrubSentryEvent({ event_id: "x" } as never)).toEqual({ event_id: "x" });
  });

  it("scrubs a lone breadcrumb", () => {
    expect(
      scrubBreadcrumb({ message: "sent to 03001234567", data: { url: "/x?otp=1" } } as never),
    ).toEqual({ message: "sent to [phone]", data: { url: "/x?otp=%5Bredacted%5D" } });
  });

  it("the options wire the scrubbers into beforeSend, beforeSendTransaction and beforeBreadcrumb", () => {
    const options = resolveSentryOptions({ dsn: DSN })!;
    expect(JSON.stringify(options.beforeSend({ message: "a@b.co" } as never))).not.toContain(
      "a@b.co",
    );
    expect(
      JSON.stringify(options.beforeSendTransaction({ transaction: "/u/a@b.co" } as never)),
    ).not.toContain("a@b.co");
    const token = "AbC-123_xyzAbC-123_xyzAbC-123_xyzAbC-123_x";
    const shared = options.beforeSendTransaction({
      transaction: `/share/${token}`,
      request: { url: `https://mahol.app/share/${token}` },
    } as never);
    expect(JSON.stringify(shared)).not.toContain(token);
    expect((shared as { transaction?: string }).transaction).toBe("/share/[token]");
    expect(JSON.stringify(options.beforeBreadcrumb({ message: "a@b.co" } as never))).not.toContain(
      "a@b.co",
    );
  });
});
