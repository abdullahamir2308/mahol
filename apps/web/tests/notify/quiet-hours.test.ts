import { describe, expect, it } from "vitest";
import {
  checkQuietHours,
  DEFAULT_TIMEZONE,
  isQuietHours,
  nextQuietEnd,
  resolveTimezone,
} from "../../../../supabase/functions/notify/quiet-hours.ts";

const at = (iso: string) => new Date(iso);
const iso = (date: Date) => date.toISOString();

describe("quiet hours in Asia/Karachi (UTC+5, no DST)", () => {
  const zone = "Asia/Karachi";

  it("is quiet from 23:00 up to 08:00 local and loud otherwise", () => {
    expect(isQuietHours(at("2027-03-10T17:59:59Z"), zone)).toBe(false); // 22:59:59
    expect(isQuietHours(at("2027-03-10T18:00:00Z"), zone)).toBe(true); // 23:00
    expect(isQuietHours(at("2027-03-10T19:00:00Z"), zone)).toBe(true); // 00:00
    expect(isQuietHours(at("2027-03-10T02:59:59Z"), zone)).toBe(true); // 07:59:59
    expect(isQuietHours(at("2027-03-10T03:00:00Z"), zone)).toBe(false); // 08:00
    expect(isQuietHours(at("2027-03-10T07:00:00Z"), zone)).toBe(false); // noon
  });

  it("defers to the next 08:00 local (03:00 UTC)", () => {
    // 23:30 on the 10th -> 08:00 on the 11th
    expect(iso(nextQuietEnd(at("2027-03-10T18:30:00Z"), zone))).toBe("2027-03-11T03:00:00.000Z");
    // 02:00 on the 11th -> 08:00 the same day
    expect(iso(nextQuietEnd(at("2027-03-10T21:00:00Z"), zone))).toBe("2027-03-11T03:00:00.000Z");
  });

  it("rolls over month and year ends", () => {
    expect(iso(nextQuietEnd(at("2027-01-31T18:30:00Z"), zone))).toBe("2027-02-01T03:00:00.000Z");
    expect(iso(nextQuietEnd(at("2026-12-31T18:30:00Z"), zone))).toBe("2027-01-01T03:00:00.000Z");
    expect(iso(nextQuietEnd(at("2028-02-28T18:30:00Z"), zone))).toBe("2028-02-29T03:00:00.000Z"); // leap year
  });

  it("falls back to Karachi for a missing or invalid timezone", () => {
    expect(resolveTimezone(null)).toBe(DEFAULT_TIMEZONE);
    expect(resolveTimezone(undefined)).toBe(DEFAULT_TIMEZONE);
    expect(resolveTimezone("Mars/Olympus_Mons")).toBe(DEFAULT_TIMEZONE);
    expect(resolveTimezone("Europe/London")).toBe("Europe/London");
    expect(isQuietHours(at("2027-03-10T18:00:00Z"), "Mars/Olympus_Mons")).toBe(true);
    expect(iso(nextQuietEnd(at("2027-03-10T18:30:00Z"), null))).toBe("2027-03-11T03:00:00.000Z");
  });
});

describe("quiet hours in zones with DST and half-hour offsets", () => {
  it("America/New_York: spring forward (08:00 EDT is 12:00 UTC, not 13:00)", () => {
    const now = at("2027-03-14T04:30:00Z"); // 23:30 EST on Sat 13 March, the DST jump is at 02:00
    expect(isQuietHours(now, "America/New_York")).toBe(true);
    expect(iso(nextQuietEnd(now, "America/New_York"))).toBe("2027-03-14T12:00:00.000Z");
  });

  it("America/New_York: fall back (08:00 EST is 13:00 UTC, not 12:00)", () => {
    const now = at("2027-11-07T05:30:00Z"); // 01:30 EDT, the clocks go back at 02:00
    expect(isQuietHours(now, "America/New_York")).toBe(true);
    expect(iso(nextQuietEnd(now, "America/New_York"))).toBe("2027-11-07T13:00:00.000Z");
  });

  it("Europe/London: summer time is UTC+1", () => {
    expect(isQuietHours(at("2027-07-01T21:59:00Z"), "Europe/London")).toBe(false); // 22:59 BST
    expect(isQuietHours(at("2027-07-01T22:00:00Z"), "Europe/London")).toBe(true); // 23:00 BST
    expect(iso(nextQuietEnd(at("2027-07-01T22:30:00Z"), "Europe/London"))).toBe(
      "2027-07-02T07:00:00.000Z",
    );
  });

  it("Asia/Kolkata: a +05:30 offset", () => {
    expect(isQuietHours(at("2027-03-10T17:29:00Z"), "Asia/Kolkata")).toBe(false); // 22:59 IST
    expect(isQuietHours(at("2027-03-10T17:30:00Z"), "Asia/Kolkata")).toBe(true); // 23:00 IST
    expect(iso(nextQuietEnd(at("2027-03-10T18:00:00Z"), "Asia/Kolkata"))).toBe(
      "2027-03-11T02:30:00.000Z",
    );
  });
});

describe("checkQuietHours", () => {
  const night = at("2027-03-10T20:00:00Z"); // 01:00 in Karachi
  const day = at("2027-03-10T07:00:00Z"); // 12:00 in Karachi

  it("never defers during the day", () => {
    expect(checkQuietHours("chat_message", day, "Asia/Karachi")).toEqual({ defer: false });
  });

  it("defers ordinary types at night until 08:00 local", () => {
    for (const type of [
      "chat_message",
      "request_received",
      "reminder_24h",
      "plan_cancelled",
      "rate_plan",
      "new_follower",
    ] as const) {
      const decision = checkQuietHours(type, night, "Asia/Karachi");
      expect(decision.defer, type).toBe(true);
      if (decision.defer) expect(iso(decision.until)).toBe("2027-03-11T03:00:00.000Z");
    }
  });

  it("lets the plan-day messages through at night: reminder_2h and confirm_request", () => {
    expect(checkQuietHours("reminder_2h", night, "Asia/Karachi")).toEqual({ defer: false });
    expect(checkQuietHours("confirm_request", night, "Asia/Karachi")).toEqual({ defer: false });
  });
});
