import { describe, expect, it } from "vitest";
import { toBlockedListItems } from "./blocked";

describe("toBlockedListItems", () => {
  const since = (d: Date) => `Blocked on ${d.toISOString().slice(0, 10)}`;

  it("keeps the database order and the first name + initial", () => {
    expect(
      toBlockedListItems(
        [
          {
            userId: "u1",
            displayName: "Ayesha R.",
            avatarPath: "a/1.webp",
            blockedAt: "2026-12-20T10:00:00Z",
          },
          {
            userId: "u2",
            displayName: "Bilal T.",
            avatarPath: null,
            blockedAt: "2026-12-18T10:00:00Z",
          },
        ],
        since,
      ),
    ).toEqual([
      { userId: "u1", name: "Ayesha R.", since: "Blocked on 2026-12-20" },
      { userId: "u2", name: "Bilal T.", since: "Blocked on 2026-12-18" },
    ]);
  });

  it("treats a hidden (null) or blank name as no name", () => {
    expect(
      toBlockedListItems(
        [
          { userId: "u3", displayName: null, avatarPath: null, blockedAt: "2026-12-20T10:00:00Z" },
          { userId: "u4", displayName: "  ", avatarPath: null, blockedAt: "2026-12-20T10:00:00Z" },
        ],
        since,
      ).map((item) => item.name),
    ).toEqual([null, null]);
  });
});
