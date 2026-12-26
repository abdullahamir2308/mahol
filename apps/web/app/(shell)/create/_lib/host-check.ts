import { logger } from "@/lib/log";
import { getMyHostingStatus, type MaholClient } from "@mahol/db";

/**
 * What stands between this host and a live plan: their ID still has to be sent in ("needed") or is being checked
 * ("pending"). Null: nothing. Only a notice: the database decides when a plan goes live, so when this can't be
 * read the form just opens.
 */
export type HostCheck = "needed" | "pending" | null;

export async function loadHostCheck(client: MaholClient, userId: string): Promise<HostCheck> {
  try {
    const status = await getMyHostingStatus(client);
    if (!status.needs_checked_id || status.checked) return null;
    const { data, error } = await client
      .from("host_verifications")
      .select("status")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data?.status === "pending" ? "pending" : "needed";
  } catch (error) {
    logger.error("create: reading the hosting status failed", { error });
    return null;
  }
}
