import type { BlockedPerson as BlockRow } from "@mahol/db";

export interface BlockedListItem {
  userId: string;
  /** "Ayesha R." from list_my_blocks; null when privacy rules hide the name from you. */
  name: string | null;
  /** Already formatted ("Blocked on 20 Dec 2026"). */
  since: string;
}

/**
 * Rows from `listMyBlocks` (newest first, names and photos already filtered by the database) to
 * list items. Blank names count as hidden. Photos aren't shown yet: there is no avatar bucket to
 * resolve `avatarPath` against, so the list uses the initial.
 */
export function toBlockedListItems(
  rows: readonly BlockRow[],
  since: (blockedAt: Date) => string,
): BlockedListItem[] {
  return rows.map((row) => ({
    userId: row.userId,
    name: row.displayName?.trim() ? row.displayName.trim() : null,
    since: since(new Date(row.blockedAt)),
  }));
}
