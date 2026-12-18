import { withRequestContext } from "@/lib/log";
import {
  deletePushSubscription,
  readJsonBody,
  savePushSubscription,
  type PushDb,
} from "@/lib/push/server";
import { pushSubscriptionSchema, pushUnsubscribeSchema } from "@/lib/push/subscription";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Cookie-authenticated, per user, never cacheable.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const reply = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: NO_STORE });

async function signedIn() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { user: data.user, db: supabase as unknown as PushDb };
}

/** Saves this browser's push subscription for the signed-in user (RLS applies; no service role). */
export const POST = withRequestContext("/api/push/subscription", async (request: Request) => {
  const body = await readJsonBody(request);
  if (!body.ok) return reply(body.status, { error: body.error });
  const parsed = pushSubscriptionSchema.safeParse(body.body);
  if (!parsed.success) return reply(400, { error: "invalid_subscription" });
  const session = await signedIn();
  if (!session) return reply(401, { error: "not_authenticated" });

  const status = await savePushSubscription(
    session.db,
    session.user.id,
    parsed.data,
    request.headers.get("user-agent"),
  );
  // 409: this browser's endpoint belongs to another account; the client creates a new subscription.
  return reply(status === "conflict" ? 409 : 200, { status });
});

/** Removes this browser's subscription (turning notifications off, or signing out). */
export const DELETE = withRequestContext("/api/push/subscription", async (request: Request) => {
  const body = await readJsonBody(request);
  if (!body.ok) return reply(body.status, { error: body.error });
  const parsed = pushUnsubscribeSchema.safeParse(body.body);
  if (!parsed.success) return reply(400, { error: "invalid_request" });
  const session = await signedIn();
  if (!session) return reply(401, { error: "not_authenticated" });

  await deletePushSubscription(session.db, session.user.id, parsed.data.endpoint);
  return reply(200, { status: "deleted" });
});
