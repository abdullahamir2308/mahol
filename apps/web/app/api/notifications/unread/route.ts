import { withRequestContext } from "@/lib/log";
import { getSessionUser } from "@/lib/auth";
import { passesAccountGate } from "@/lib/auth-profile-enforce";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { unreadBadgeCount } from "@mahol/core";
import { countUnread } from "@/app/(shell)/notifications/_lib/load";

/**
 * GET /api/notifications/unread: how many notifications the signed-in person hasn't opened, for the
 * nav badge. Polled by the shell after a navigation or when the tab comes back. Never cached, and
 * 0 (not an error) for a logged-out visitor so the badge just disappears.
 */
export const GET = withRequestContext("/api/notifications/unread", async () => {
  const user = await getSessionUser();
  const count =
    user && (await passesAccountGate())
      ? unreadBadgeCount(await countUnread(await createSupabaseServerClient(), user.id))
      : 0;
  return Response.json({ count }, { headers: { "Cache-Control": "no-store" } });
});
