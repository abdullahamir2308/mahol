import type { MaholClient } from "@mahol/db";
import { describe, expect, it, vi } from "vitest";
import { coverVariantsExist, listCoverObjects, removeStaleCovers } from "./storage";

const PLAN = "99999999-9999-4999-8999-999999999999";

function fakeStorage(names: string[], removeError: unknown = null) {
  const list = vi.fn(async (_folder: string, opts?: { limit?: number; offset?: number }) => {
    const offset = opts?.offset ?? 0;
    const page = names.slice(offset, offset + (opts?.limit ?? 100));
    return { data: page.map((name) => ({ name })), error: null };
  });
  const remove = vi.fn(async () => ({ data: [], error: removeError }));
  const from = vi.fn(() => ({ list, remove }));
  return { client: { storage: { from } } as unknown as MaholClient, from, list, remove };
}

describe("cover storage helpers", () => {
  it("lists the plan's folder in the plan-covers bucket, ignoring placeholders", async () => {
    const s = fakeStorage(["a-800.webp", ".emptyFolderPlaceholder"]);
    expect(await listCoverObjects(s.client, PLAN)).toEqual(["a-800.webp"]);
    expect(s.from).toHaveBeenCalledWith("plan-covers");
    expect(s.list).toHaveBeenCalledWith(PLAN, expect.objectContaining({ limit: 100 }));
  });

  it("coverVariantsExist needs both variants", async () => {
    const both = fakeStorage(["k1234567-800.webp", "k1234567-1600.webp"]);
    expect(await coverVariantsExist(both.client, PLAN, `${PLAN}/k1234567`)).toBe(true);
    const one = fakeStorage(["k1234567-800.webp"]);
    expect(await coverVariantsExist(one.client, PLAN, `${PLAN}/k1234567`)).toBe(false);
  });

  it("removeStaleCovers keeps only the current base's variants", async () => {
    const s = fakeStorage([
      "new12345-800.webp",
      "new12345-1600.webp",
      "old12345-800.webp",
      "old12345-1600.webp",
    ]);
    expect(await removeStaleCovers(s.client, PLAN, `${PLAN}/new12345`)).toBe(2);
    expect(s.remove).toHaveBeenCalledWith([
      `${PLAN}/old12345-800.webp`,
      `${PLAN}/old12345-1600.webp`,
    ]);
  });

  it("removeStaleCovers(null) removes everything; nothing to do means no call", async () => {
    const s = fakeStorage(["a1234567-800.webp"]);
    expect(await removeStaleCovers(s.client, PLAN, null)).toBe(1);
    const empty = fakeStorage([]);
    expect(await removeStaleCovers(empty.client, PLAN, null)).toBe(0);
    expect(empty.remove).not.toHaveBeenCalled();
  });

  it("throws a storage error to the caller", async () => {
    const s = fakeStorage(["a1234567-800.webp"], { message: "denied" });
    await expect(removeStaleCovers(s.client, PLAN, null)).rejects.toEqual({ message: "denied" });
  });

  it("pages through folders with more than 100 objects (check and cleanup still work)", async () => {
    const junk = Array.from(
      { length: 230 },
      (_, n) => `junk${String(n).padStart(4, "0")}-800.webp`,
    );
    const s = fakeStorage([...junk, "zkeep123-1600.webp", "zkeep123-800.webp"]);
    expect(await coverVariantsExist(s.client, PLAN, `${PLAN}/zkeep123`)).toBe(true);
    expect(await removeStaleCovers(s.client, PLAN, `${PLAN}/zkeep123`)).toBe(230);
    expect(s.remove).toHaveBeenCalledTimes(3);
    expect(s.remove.mock.calls.flatMap((c) => c as unknown as string[][]).flat()).toHaveLength(230);
  });

  it("checks JPEG variants for a .jpg base", async () => {
    const s = fakeStorage(["k1234567-1600.jpg", "k1234567-800.jpg"]);
    expect(await coverVariantsExist(s.client, PLAN, `${PLAN}/k1234567.jpg`)).toBe(true);
    expect(await coverVariantsExist(s.client, PLAN, `${PLAN}/k1234567`)).toBe(false);
  });
});
