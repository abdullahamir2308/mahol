/**
 * Account deletion (S18, W2.8 M5). Server only.
 *
 *  1. `delete_my_account()` with the USER's own session: leaves and cancels plans, revokes family links,
 *     removes push subscriptions, anonymises their chat messages, soft-deletes the profile. Idempotent.
 *  2. Only after that succeeded, with the service role: remove the person's files (ID documents in
 *     `host-verifications/<uid>/`) and `auth.admin.deleteUser(uid)`, which cascades the profile rows.
 *
 * Every step is retry-safe: a second run after a failure at any point finishes the job. The caller
 * signs the browser out afterwards. The service-role key never leaves this module's server context.
 */
import "server-only";
import { deleteMyAccount, MaholDbError, type MaholClient } from "@mahol/db";
import { logger } from "../log";
import { serviceRoleClient, type ServiceRoleClient } from "../supabase/service-role";

/** Buckets whose objects are named `<user id>/...` and belong to that person. */
export const USER_FILE_BUCKETS = ["host-verifications"] as const;

export type DeleteAccountResult =
  | { ok: true; alreadyDeleted: boolean }
  /** `unavailable`: the server has no service-role key (nothing was changed). */
  | { ok: false; code: "not_authenticated" | "unavailable" | "failed" };

/** Removes every object under `<userId>/` in the person's buckets. Throws on a storage error. */
export async function removeUserFiles(admin: ServiceRoleClient, userId: string): Promise<number> {
  let removed = 0;
  for (const bucket of USER_FILE_BUCKETS) {
    for (;;) {
      const { data, error } = await admin.storage.from(bucket).list(userId, { limit: 100 });
      if (error) throw error;
      const names = (data ?? []).filter((o) => o.name).map((o) => `${userId}/${o.name}`);
      if (names.length === 0) break;
      const res = await admin.storage.from(bucket).remove(names);
      if (res.error) throw res.error;
      removed += names.length;
      if (names.length < 100) break;
    }
  }
  return removed;
}

/** True when GoTrue says the user is already gone (a retry after a successful delete). */
function isUserGone(error: { status?: number; code?: string; message?: string }): boolean {
  return (
    error.status === 404 ||
    error.code === "user_not_found" ||
    /not.?found/i.test(error.message ?? "")
  );
}

export async function deleteAccount(
  userClient: MaholClient,
  userId: string,
  admin: ServiceRoleClient | null = serviceRoleClient("account-deletion"),
): Promise<DeleteAccountResult> {
  // Refuse before touching anything: without the key the auth user could not be removed.
  if (!admin) {
    logger.error("account.delete.unavailable", { reason: "no service-role key configured" });
    return { ok: false, code: "unavailable" };
  }

  let alreadyDeleted = false;
  try {
    alreadyDeleted = (await deleteMyAccount(userClient)).alreadyDeleted;
  } catch (error) {
    const code = error instanceof MaholDbError ? error.code : "unknown";
    if (code === "not_authenticated") return { ok: false, code: "not_authenticated" };
    logger.error("account.delete.rpc_failed", { code });
    return { ok: false, code: "failed" };
  }

  try {
    await removeUserFiles(admin, userId);
  } catch {
    // The auth delete below still runs; the purge job removes leftover verification files.
    logger.warn("account.delete.files_failed", { bucket: USER_FILE_BUCKETS.join(",") });
  }

  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error && !isUserGone(error)) {
    logger.error("account.delete.auth_failed", { status: error.status ?? null });
    return { ok: false, code: "failed" };
  }
  return { ok: true, alreadyDeleted };
}
