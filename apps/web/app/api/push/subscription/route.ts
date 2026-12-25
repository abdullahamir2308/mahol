import { passesAccountGate } from "@/lib/auth-profile-enforce";
import { withRequestContext } from "@/lib/log";
import { PUSH_DEVICE_COOKIE, pushDeviceCookieOptions } from "@/lib/push/device-cookie";
import { deletePushSubscription, readJsonBody, savePushSubscription } from "@/lib/push/server";
import { pushSubscriptionSchema, pushUnsubscribeSchema } from "@/lib/push/subscription";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

// Cookie-authenticated, per user, never cacheable.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const reply = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: NO_STORE });

async function signedIn() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { user: data.user, db: supabase };
}

/** Saves this browser's push subscription for the signed-in user (claim_push_subscription; no service role). */
export const POST = withRequestContext("/api/push/subscription", async (request: Request) => {
  const body = await readJsonBody(request);
  if (!body.ok) return reply(body.status, { error: body.error });
  const parsed = pushSubscriptionSchema.safeParse(body.body);
  if (!parsed.success) return reply(400, { error: "invalid_subscription" });
  const session = await signedIn();
  if (!session) return reply(401, { error: "not_authenticated" });
  if (!(await passesAccountGate())) return reply(403, { error: "account_gate" });

  const status = await savePushSubscription(
    session.db,
    session.user.id,
    parsed.data,
    request.headers.get("user-agent"),
  );
  // 409: this browser's endpoint belongs to another account; the client creates a new subscription.
  if (status === "conflict") return reply(409, { status });
  const response = reply(200, { status });
  // Lets sign-out delete this device's row server-side, even without JavaScript (W2.8).
  response.cookies.set(PUSH_DEVICE_COOKIE, parsed.data.endpoint, pushDeviceCookieOptions());
  return response;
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
  const response = reply(200, { status: "deleted" });
  response.cookies.delete(PUSH_DEVICE_COOKIE);
  return response;
});
