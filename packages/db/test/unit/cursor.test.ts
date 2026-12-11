import { describe, expect, it } from "vitest";
import { afterCursorFilter, decodeCursor, encodeCursor, isTimestamp } from "../../src/cursor";

const ID = "3f2b8c4e-1d2a-4b6c-9e8f-0a1b2c3d4e5f";
const TS = "2027-01-15T10:00:00.123456+00:00";

describe("cursor", () => {
  it("round-trips and keeps microsecond precision", () => {
    const encoded = encodeCursor({ startsAt: TS, id: ID });
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(encoded)).toEqual({ startsAt: TS, id: ID });
  });

  it("accepts Z timestamps", () => {
    const c = { startsAt: "2027-01-15T10:00:00Z", id: ID };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
  });

  it("rejects malformed or tampered input", () => {
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor("")).toBeNull();
    expect(decodeCursor("not base64!")).toBeNull();
    expect(decodeCursor("x".repeat(500))).toBeNull();
    const injected = btoa(JSON.stringify(["2027-01-15T10:00:00Z),or(id.neq.0", ID])).replace(
      /=+$/,
      "",
    );
    expect(decodeCursor(injected)).toBeNull();
    const badId = btoa(JSON.stringify([TS, "abc"])).replace(/=+$/, "");
    expect(decodeCursor(badId)).toBeNull();
    const notArray = btoa(JSON.stringify({ startsAt: TS, id: ID })).replace(/=+$/, "");
    expect(decodeCursor(notArray)).toBeNull();
  });

  it("refuses to encode invalid values", () => {
    expect(() => encodeCursor({ startsAt: "yesterday", id: ID })).toThrow(TypeError);
    expect(() => encodeCursor({ startsAt: TS, id: "nope" })).toThrow(TypeError);
  });

  it("builds a quoted keyset filter", () => {
    expect(afterCursorFilter({ startsAt: TS, id: ID })).toBe(
      `starts_at.gt."${TS}",and(starts_at.eq."${TS}",id.gt.${ID})`,
    );
  });

  it("validates timestamps", () => {
    expect(isTimestamp(TS)).toBe(true);
    expect(isTimestamp("2027-13-45T99:00:00Z")).toBe(false);
    expect(isTimestamp("2027-01-15")).toBe(false);
    expect(isTimestamp(42)).toBe(false);
  });
});
