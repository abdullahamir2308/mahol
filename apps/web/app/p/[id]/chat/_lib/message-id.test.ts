import { describe, expect, it } from "vitest";
import { newMessageId } from "./message-id";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("newMessageId", () => {
  it("uses crypto.randomUUID where it exists", () => {
    expect(newMessageId({ randomUUID: () => "fixed", getRandomValues: (a) => a })).toBe("fixed");
    expect(newMessageId()).toMatch(UUID_V4);
  });

  it("falls back to getRandomValues on insecure origins (no randomUUID)", () => {
    const source = {
      getRandomValues: <T extends ArrayBufferView>(array: T): T => {
        (array as unknown as Uint8Array).fill(0xff);
        return array;
      },
    };
    const value = newMessageId(source);
    expect(value).toMatch(UUID_V4);
    expect(value).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("gives different ids", () => {
    expect(new Set(Array.from({ length: 50 }, () => newMessageId())).size).toBe(50);
  });
});
