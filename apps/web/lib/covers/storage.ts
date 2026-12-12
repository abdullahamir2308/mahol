import { COVER_BUCKET, coverObjectName } from "@mahol/core";
import type { MaholClient } from "@mahol/db";

/**
 * Server-side cover object housekeeping, always as the signed-in host (RLS on storage.objects:
 * the host can list and remove their own plan's folder; never the service role).
 */

const PAGE = 100;
/** A folder never legitimately holds more than a few objects; stop paging well past that. */
const MAX_PAGES = 50;

/** Names (without folder) of every object in a plan's cover folder (paged, 100 at a time). */
export async function listCoverObjects(client: MaholClient, planId: string): Promise<string[]> {
  const names: string[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await client.storage
      .from(COVER_BUCKET)
      .list(planId, { limit: PAGE, offset: page * PAGE, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    const rows = data ?? [];
    names.push(...rows.map((o) => o.name).filter((name) => !name.startsWith(".")));
    if (rows.length < PAGE) break;
  }
  return names;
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
  for (let i = 0; i < stale.length; i += PAGE) {
    const { error } = await client.storage.from(COVER_BUCKET).remove(stale.slice(i, i + PAGE));
    if (error) throw error;
  }
  return stale.length;
}
