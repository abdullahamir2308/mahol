import { describe, expect, it } from "vitest";
import {
  CHAT_BODY_MAX,
  CHAT_REPORT_REASONS,
  backoffDelay,
  chatAccess,
  chatBodySchema,
  chatClosesAt,
  chatDate,
  chatLength,
  chatReportSchema,
  classifyChatError,
  compareChatMessages,
  compareChatTimestamps,
  parseChatTimestamp,
  retriesAutomatically,
  toChatMessage,
  type ChatAccessInput,
} from "./chat";

const PLAN = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";

describe("chatBodySchema", () => {
  it("trims and accepts 1..2000 characters", () => {
    expect(chatBodySchema.parse("  hello  ")).toBe("hello");
    expect(chatBodySchema.safeParse("a".repeat(CHAT_BODY_MAX)).success).toBe(true);
  });

  it("rejects empty, whitespace-only and too long messages", () => {
    expect(chatBodySchema.safeParse("").success).toBe(false);
    expect(chatBodySchema.safeParse("   \n ").success).toBe(false);
    expect(chatBodySchema.safeParse("a".repeat(CHAT_BODY_MAX + 1)).success).toBe(false);
  });

  it("counts code points like Postgres: 2000 emoji fit, 2001 don't", () => {
    expect(chatLength("😀😀")).toBe(2);
    expect(chatBodySchema.safeParse("😀".repeat(CHAT_BODY_MAX)).success).toBe(true);
    expect(chatBodySchema.safeParse("😀".repeat(CHAT_BODY_MAX + 1)).success).toBe(false);
  });
});

describe("chatReportSchema", () => {
  it("accepts a reason from the list, with optional details", () => {
    for (const reason of CHAT_REPORT_REASONS) {
      expect(chatReportSchema.safeParse({ messageId: MSG, reason }).success).toBe(true);
    }
    const parsed = chatReportSchema.parse({ messageId: MSG, reason: "spam", details: "  ads  " });
    expect(parsed.details).toBe("ads");
  });

  it("rejects unknown reasons, bad ids and long details", () => {
    expect(chatReportSchema.safeParse({ messageId: MSG, reason: "fake_profile" }).success).toBe(
      false,
    );
    expect(chatReportSchema.safeParse({ messageId: "nope", reason: "spam" }).success).toBe(false);
    expect(
      chatReportSchema.safeParse({ messageId: MSG, reason: "spam", details: "x".repeat(1001) })
        .success,
    ).toBe(false);
  });
});

describe("toChatMessage", () => {
  const row = {
    id: MSG,
    plan_id: PLAN,
    sender_id: USER,
    kind: "user",
    body: "salam",
    metadata: {},
    hidden_at: null,
    created_at: "2026-12-20T10:00:00.123456+00:00",
    flagged_at: null,
  };

  it("maps a user message and ignores extra columns", () => {
    expect(toChatMessage(row)).toEqual({
      id: MSG,
      planId: PLAN,
      senderId: USER,
      kind: "user",
      body: "salam",
      event: null,
      subjectId: null,
      createdAt: "2026-12-20T10:00:00.123456+00:00",
      hidden: false,
      anonymised: false,
    });
  });

  it("marks a deleted sender's anonymised message (W2.8), only for user messages", () => {
    const meta = { anonymised: true };
    expect(toChatMessage({ ...row, body: "[deleted]", metadata: meta })?.anonymised).toBe(true);
    expect(toChatMessage({ ...row, metadata: { anonymised: "yes" } })?.anonymised).toBe(false);
    expect(
      toChatMessage({ ...row, kind: "system", body: "member_left", metadata: meta })?.anonymised,
    ).toBe(false);
  });

  it("reads the event and the subject of a system message", () => {
    const m = toChatMessage({
      ...row,
      sender_id: null,
      kind: "system",
      body: "member_joined",
      metadata: { event: "member_joined", user_id: USER },
    });
    expect(m).toMatchObject({
      kind: "system",
      event: "member_joined",
      subjectId: USER,
      senderId: null,
    });
  });

  it("falls back to the body as the event and ignores a malformed subject", () => {
    const m = toChatMessage({
      ...row,
      sender_id: null,
      kind: "system",
      body: "plan_starting_soon",
      metadata: { user_id: "not-a-uuid" },
    });
    expect(m).toMatchObject({ event: "plan_starting_soon", subjectId: null });
  });

  it("marks hidden rows and rejects things that are not rows", () => {
    expect(toChatMessage({ ...row, hidden_at: "2026-12-20T11:00:00Z" })?.hidden).toBe(true);
    expect(toChatMessage(null)).toBeNull();
    expect(toChatMessage({ ...row, id: "x" })).toBeNull();
    expect(toChatMessage({ ...row, kind: "other" })).toBeNull();
    expect(toChatMessage({ ...row, metadata: [1] })).toMatchObject({ subjectId: null });
  });
});

describe("timestamps", () => {
  it("parses Postgres and JavaScript formats", () => {
    expect(parseChatTimestamp("2026-12-20T10:00:00+00:00")).toEqual({
      seconds: Date.parse("2026-12-20T10:00:00Z") / 1000,
      fraction: "000000000",
    });
    expect(parseChatTimestamp("2026-12-20 10:00:00.5+00")?.fraction).toBe("500000000");
    expect(parseChatTimestamp("2026-12-20T15:00:00.123Z")?.seconds).toBe(
      Date.parse("2026-12-20T15:00:00Z") / 1000,
    );
    expect(parseChatTimestamp("2026-12-20T15:00:00+0500")?.seconds).toBe(
      Date.parse("2026-12-20T10:00:00Z") / 1000,
    );
    expect(parseChatTimestamp("garbage")).toBeNull();
  });

  it("turns a timestamp into a Date, keeping the milliseconds", () => {
    expect(chatDate("2026-12-20T10:00:00.123456+00:00")?.toISOString()).toBe(
      "2026-12-20T10:00:00.123Z",
    );
    expect(chatDate("2026-12-20T15:00:00+05:00")?.toISOString()).toBe("2026-12-20T10:00:00.000Z");
    expect(chatDate("nonsense")).toBeNull();
  });

  it("orders by microseconds, which Date would lose", () => {
    const a = "2026-12-20T10:00:00.123456+00:00";
    const b = "2026-12-20T10:00:00.123457+00:00";
    expect(compareChatTimestamps(a, b)).toBeLessThan(0);
    expect(compareChatTimestamps(b, a)).toBeGreaterThan(0);
    expect(compareChatTimestamps(a, a)).toBe(0);
  });

  it("treats a shorter fraction as the same instant, whatever the offset notation", () => {
    expect(
      compareChatTimestamps("2026-12-20T10:00:00.5+00:00", "2026-12-20T15:00:00.500000+05:00"),
    ).toBe(0);
    expect(
      compareChatTimestamps("2026-12-20T10:00:00+00:00", "2026-12-20T10:00:00.1+00:00"),
    ).toBeLessThan(0);
  });

  it("sorts unparseable values first and breaks ties by id", () => {
    expect(compareChatTimestamps("x", "2026-12-20T10:00:00Z")).toBeLessThan(0);
    expect(compareChatTimestamps("2026-12-20T10:00:00Z", "x")).toBeGreaterThan(0);
    expect(compareChatTimestamps("x", "y")).toBe(0);
    const t = "2026-12-20T10:00:00Z";
    expect(compareChatMessages({ createdAt: t, id: "a" }, { createdAt: t, id: "b" })).toBeLessThan(
      0,
    );
    expect(
      compareChatMessages({ createdAt: t, id: "b" }, { createdAt: t, id: "a" }),
    ).toBeGreaterThan(0);
    expect(compareChatMessages({ createdAt: t, id: "a" }, { createdAt: t, id: "a" })).toBe(0);
  });
});

describe("chatAccess", () => {
  const NOW = Date.parse("2026-12-20T10:00:00Z");
  const base: ChatAccessInput = {
    status: "published",
    startsAt: "2026-12-22T14:00:00Z",
    endsAt: "2026-12-22T17:00:00Z",
    isHost: false,
    membership: "approved",
    now: NOW,
  };

  it("opens for approved members and the host", () => {
    expect(chatAccess(base)).toEqual({ kind: "open" });
    expect(chatAccess({ ...base, isHost: true, membership: null })).toEqual({ kind: "open" });
    expect(chatAccess({ ...base, status: "full" })).toEqual({ kind: "open" });
    expect(chatAccess({ ...base, status: "completed" })).toEqual({ kind: "open" });
  });

  it("explains why everyone else is outside", () => {
    expect(chatAccess({ ...base, membership: null })).toEqual({
      kind: "blocked",
      reason: "not_joined",
    });
    expect(chatAccess({ ...base, membership: "requested" })).toEqual({
      kind: "blocked",
      reason: "pending",
    });
    expect(chatAccess({ ...base, membership: "waitlisted" })).toEqual({
      kind: "blocked",
      reason: "waitlisted",
    });
    expect(chatAccess({ ...base, membership: "declined" })).toEqual({
      kind: "blocked",
      reason: "not_joined",
    });
    expect(chatAccess({ ...base, membership: "cancelled" })).toEqual({
      kind: "blocked",
      reason: "not_joined",
    });
  });

  it("has no chat for drafts, even for the host", () => {
    expect(chatAccess({ ...base, status: "draft", isHost: true })).toEqual({ kind: "unavailable" });
  });

  it("is read-only when the plan is cancelled", () => {
    expect(chatAccess({ ...base, status: "cancelled" })).toEqual({
      kind: "read_only",
      reason: "cancelled",
    });
  });

  it("closes 14 days after the end (the start when there is no end), to the second", () => {
    const closes = Date.parse("2027-01-05T17:00:00Z");
    expect(chatClosesAt(base).getTime()).toBe(closes);
    expect(chatClosesAt({ startsAt: "2026-12-22T14:00:00Z", endsAt: null }).getTime()).toBe(
      Date.parse("2027-01-05T14:00:00Z"),
    );
    expect(chatAccess({ ...base, now: closes })).toEqual({ kind: "open" });
    expect(chatAccess({ ...base, now: closes + 1 })).toEqual({
      kind: "closed",
      closedAt: "2027-01-05T17:00:00.000Z",
    });
    // A Date works as well as a number.
    expect(chatAccess({ ...base, now: new Date(closes + 1000) }).kind).toBe("closed");
  });

  it("checks membership before the window: outsiders are never told a chat existed", () => {
    expect(
      chatAccess({ ...base, membership: null, now: Date.parse("2028-01-01T00:00:00Z") }),
    ).toEqual({
      kind: "blocked",
      reason: "not_joined",
    });
  });
});

describe("classifyChatError", () => {
  it("recognises the database limit by message, SQLSTATE or HTTP status", () => {
    expect(classifyChatError({ message: "rate_limited", code: "PT429" })).toBe("rate_limited");
    expect(classifyChatError({ message: "whatever", status: 429 })).toBe("rate_limited");
    expect(classifyChatError({ code: "PT429" })).toBe("rate_limited");
  });

  it("treats a duplicate id as already sent", () => {
    expect(classifyChatError({ code: "23505", message: "duplicate key value" })).toBe("duplicate");
  });

  it("separates row-level security and session errors", () => {
    expect(
      classifyChatError({
        code: "42501",
        status: 403,
        message: "new row violates row-level security policy",
      }),
    ).toBe("forbidden");
    expect(classifyChatError({ message: "permission denied for table messages" })).toBe(
      "forbidden",
    );
    expect(classifyChatError({ status: 401, code: "PGRST303", message: "JWT expired" })).toBe(
      "session",
    );
    expect(classifyChatError({ message: "not_authenticated" })).toBe("session");
  });

  it("flags bad input", () => {
    expect(
      classifyChatError({ code: "23514", status: 400, message: "violates check constraint" }),
    ).toBe("invalid");
    expect(classifyChatError({ code: "22023" })).toBe("invalid");
  });

  it("calls a lost connection a network failure, and retries only those on its own", () => {
    expect(classifyChatError({ status: 0, message: "TypeError: Failed to fetch" })).toBe("network");
    expect(classifyChatError({ message: "NetworkError when attempting to fetch resource." })).toBe(
      "network",
    );
    expect(classifyChatError({ status: 503, message: "Service Unavailable" })).toBe("network");
    expect(retriesAutomatically("network")).toBe(true);
    for (const f of ["rate_limited", "forbidden", "session", "invalid", "unknown"] as const) {
      expect(retriesAutomatically(f)).toBe(false);
    }
  });

  it("does not guess: an answer with no status and no known shape is unknown", () => {
    expect(classifyChatError({ message: "something odd" })).toBe("unknown");
    expect(classifyChatError(null)).toBe("unknown");
    expect(classifyChatError(undefined)).toBe("unknown");
  });
});

describe("backoffDelay", () => {
  const exact = { jitter: 0 };

  it("doubles from one second and stops at 30 seconds", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map((n) => backoffDelay(n, exact))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });

  it("spreads the delay with jitter but never beyond the exponential value or below half of it", () => {
    expect(backoffDelay(3, { random: () => 0 })).toBe(4000);
    expect(backoffDelay(3, { random: () => 1 })).toBe(8000);
    expect(backoffDelay(3, { random: () => 0.5 })).toBe(6000);
    for (let i = 0; i < 50; i++) {
      const d = backoffDelay(4);
      expect(d).toBeGreaterThanOrEqual(8000);
      expect(d).toBeLessThanOrEqual(16000);
    }
  });

  it("honours custom bounds and clamps odd input", () => {
    expect(backoffDelay(2, { baseMs: 500, maxMs: 1500, jitter: 0 })).toBe(1500);
    expect(backoffDelay(-3, exact)).toBe(1000);
    expect(backoffDelay(1.9, exact)).toBe(2000);
    expect(backoffDelay(1, { jitter: 7, random: () => 0 })).toBe(0);
  });
});
