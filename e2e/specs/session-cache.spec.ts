import { expect, test } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { seededUserId } from "./after.support";
import {
  clearSessionMemory,
  SESSION_CACHE_FILE,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  supabaseConfig,
  USERS,
} from "./_w15/supabase";

test.skip(!SUPABASE_ENABLED, SKIP_REASON);

/** A token that is well formed and not expired but was never issued by this stack (what a reset leaves behind). */
function staleToken(userId: string): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3000;
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: userId, role: "authenticated", exp })}.c3RhbGU`;
}

test("a cached session from before a database reset is replaced, not trusted", async () => {
  const key = `${supabaseConfig().url}#${USERS.femaleHost}`;
  const realId = await seededUserId(4);
  const ghostId = "00000000-0000-4000-8000-0000000000aa";

  // The cache holds a session for a user that does not exist (as after `supabase db reset`).
  const cache = JSON.parse(readFileSync(SESSION_CACHE_FILE, "utf8").trim() || "{}") as Record<
    string,
    unknown
  >;
  cache[key] = {
    cookies: [],
    accessToken: staleToken(ghostId),
    refreshToken: "stale",
    userId: ghostId,
    expiresAt: Math.floor(Date.now() / 1000) + 3000,
  };
  writeFileSync(SESSION_CACHE_FILE, JSON.stringify(cache));
  clearSessionMemory();

  const session = await signIn("femaleHost");
  expect(session.userId).toBe(realId);
  // And it works: an RLS-bound read as that user.
  const { data, error } = await session.client.from("profiles").select("id").eq("id", realId);
  expect(error).toBeNull();
  expect(data).toEqual([{ id: realId }]);
});
