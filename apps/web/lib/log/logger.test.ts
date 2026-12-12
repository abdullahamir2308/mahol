import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashUserId, runWithRequestContext, bindUser } from "./context";
import {
  buildLogLine,
  createLogger,
  resolveLogThreshold,
  setLogSink,
  type LogLevel,
} from "./logger";

type Captured = { level: LogLevel; line: Record<string, unknown> };

let captured: Captured[];
let restore: () => void;

beforeEach(() => {
  captured = [];
  restore = setLogSink((level, line) =>
    captured.push({ level, line: JSON.parse(line) as Record<string, unknown> }),
  );
});
afterEach(() => {
  restore();
  vi.unstubAllEnvs();
});

describe("log line shape (docs/ops.md §9.2)", () => {
  it("is one JSON object with ts, level and msg", () => {
    createLogger().info("hello");
    expect(captured).toHaveLength(1);
    const { level, line } = captured[0]!;
    expect(level).toBe("info");
    expect(Object.keys(line).sort()).toEqual(["level", "msg", "ts"]);
    expect(line.level).toBe("info");
    expect(line.msg).toBe("hello");
    expect(new Date(String(line.ts)).toISOString()).toBe(line.ts);
  });

  it("carries request_id, route, user_id_hash and duration_ms inside a request context", async () => {
    await runWithRequestContext({ requestId: "req-12345678", route: "/api/x" }, async () => {
      await bindUser("user-1");
      createLogger().info("done", { duration_ms: 42, plan_id: "p1" });
    });
    expect(captured[0]!.line).toMatchObject({
      msg: "done",
      request_id: "req-12345678",
      route: "/api/x",
      user_id_hash: await hashUserId("user-1"),
      duration_ms: 42,
      plan_id: "p1",
    });
  });

  it("has no request_id outside a context", () => {
    createLogger().info("background");
    expect(captured[0]!.line).not.toHaveProperty("request_id");
  });

  it("adds base fields to every line and lets call fields win", () => {
    const log = createLogger({ component: "joins", plan_id: "base" });
    log.warn("one");
    log.error("two", { plan_id: "call" });
    expect(captured.map((entry) => entry.level)).toEqual(["warn", "error"]);
    expect(captured[0]!.line).toMatchObject({ component: "joins", plan_id: "base" });
    expect(captured[1]!.line).toMatchObject({ component: "joins", plan_id: "call" });
  });

  it("serialises errors with a name, message and stack", () => {
    createLogger().error("boom", { error: new TypeError("bad input") });
    const error = captured[0]!.line.error as Record<string, unknown>;
    expect(error.name).toBe("TypeError");
    expect(error.message).toBe("bad input");
    expect(typeof error.stack).toBe("string");
  });
});

describe("PII in logs", () => {
  it("redacts sensitive fields and scrubs phone numbers and emails in text", () => {
    createLogger().info("sent code to 03001234567", {
      phone: "+923001234567",
      email: "ali@example.com",
      note: "contact ali@example.com",
    });
    const line = captured[0]!.line;
    expect(line.msg).toBe("sent code to [phone]");
    expect(line.phone).toBe("[redacted]");
    expect(line.email).toBe("[redacted]");
    expect(line.note).toBe("contact [email]");
    expect(JSON.stringify(line)).not.toMatch(/03001234567|923001234567|ali@example/);
  });
});

describe("levels", () => {
  it("defaults to info: debug is dropped", () => {
    const log = createLogger();
    log.debug("hidden");
    log.info("shown");
    expect(captured.map((entry) => entry.line.msg)).toEqual(["shown"]);
  });

  it("LOG_LEVEL=debug shows debug, LOG_LEVEL=error hides warn, silent hides all", () => {
    const log = createLogger();
    vi.stubEnv("LOG_LEVEL", "debug");
    log.debug("d");
    vi.stubEnv("LOG_LEVEL", "error");
    log.warn("w");
    log.error("e");
    vi.stubEnv("LOG_LEVEL", "silent");
    log.error("never");
    expect(captured.map((entry) => entry.line.msg)).toEqual(["d", "e"]);
  });

  it("resolveLogThreshold falls back to info for unknown values", () => {
    expect(resolveLogThreshold(undefined)).toBe(resolveLogThreshold("info"));
    expect(resolveLogThreshold("nonsense")).toBe(resolveLogThreshold("info"));
    expect(resolveLogThreshold(" WARN ")).toBeGreaterThan(resolveLogThreshold("info"));
  });
});

describe("robustness", () => {
  it("never throws when the sink throws", () => {
    restore();
    restore = setLogSink(() => {
      throw new Error("sink down");
    });
    expect(() => createLogger().error("x")).not.toThrow();
  });

  it("buildLogLine uses the given clock", () => {
    const line = buildLogLine("info", "m", {}, new Date("2026-12-11T10:00:00.000Z"));
    expect(line.ts).toBe("2026-12-11T10:00:00.000Z");
  });
});

describe("default sink", () => {
  it("writes errors to stderr, warnings to warn and the rest to stdout", () => {
    restore();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const logger = createLogger();
    logger.error("e");
    logger.warn("w");
    logger.info("i");
    expect(error).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    restore = setLogSink(() => undefined);
  });
});
