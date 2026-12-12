import { COVER_BUCKET, coverObjectName } from "@mahol/core";
import type { MaholClient } from "@mahol/db";

/**
 * Server-side cover object housekeeping, always as the signed-in host (RLS on storage.objects:
 * the host can list and remove their own plan's folder; never the service role).
 */

/** Names (without folder) of the objects in a plan's cover folder. */
export async function listCoverObjects(client: MaholClient, planId: string): Promise<string[]> {
  const { data, error } = await client.storage
    .from(COVER_BUCKET)
    .list(planId, { limit: 100, sortBy: { column: "name", order: "asc" } });
  if (error) throw error;
  return (data ?? []).map((o) => o.name).filter((name) => !name.startsWith("."));
}

/** True when both variants of an upload exist (the browser uploaded them before saving). */
export async function coverVariantsExist(
  client: MaholClient,
  planId: string,
  base: string,
): Promise<boolean> {
  const names = new Set((await listCoverObjects(client, planId)).map((n) => `${planId}/${n}`));
  return names.has(coverObjectName(base, 800)) && names.has(coverObjectName(base, 1600));
}

/**
 * Removes every object in the plan's folder except the variants of `keepBase` (null = remove all).
 * Returns how many objects were removed. Failures are reported to the caller to log; a stale
 * object is harmless (unguessable path, small), so callers don't fail the save over it.
 */
export async function removeStaleCovers(
  client: MaholClient,
  planId: string,
  keepBase: string | null,
): Promise<number> {
  const keep = keepBase
    ? new Set([coverObjectName(keepBase, 800), coverObjectName(keepBase, 1600)])
    : new Set<string>();
  const stale = (await listCoverObjects(client, planId))
    .map((name) => `${planId}/${name}`)
    .filter((name) => !keep.has(name));
  if (stale.length === 0) return 0;
  const { error } = await client.storage.from(COVER_BUCKET).remove(stale);
  if (error) throw error;
  return stale.length;
}
