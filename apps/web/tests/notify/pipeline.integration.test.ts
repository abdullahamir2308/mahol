import { claimPushSubscription, joinPlan, type Database } from "@mahol/db";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  categoryIds,
  createTestCity,
  daysFromNow,
  INTEGRATION,
  insertPlan,
  signInUser,
  type TestUser,
} from "@/app/p/[id]/_lib/integration-support";
import { base64UrlDecode, type Bytes } from "../../../../supabase/functions/_shared/encoding.ts";
import { sendWebPush, type VapidKeys } from "../../../../supabase/functions/_shared/webpush.ts";
import { generateVapidKeys } from "../../../../supabase/functions/_scripts/vapid-generate.mjs";
import { createNotifyHandler } from "../../../../supabase/functions/notify/handler.ts";
import { createSupabaseStore, type DbClient } from "../../../../supabase/functions/notify/store.ts";
import { decryptAsBrowser, newSubscriber } from "./browser";
import { captureLogs } from "./fixtures";

/**
 * Insert to push, end to end, against the LOCAL Supabase stack (E2E_SUPABASE=1, plus the stack's own
 * admin key in E2E_SUPABASE_ADMIN_KEY, both set by the CI e2e job; locally `pnpm db:start` and
 * docs/runbooks/notifications.md, "Run it end to end").
 *
 * Real: the database triggers and RLS (a plan request enqueues a notification for the host), the
 * claim_push_subscription RPC and its endpoint CHECK, PostgREST, the notify function's handler and
 * store, the RFC 8291 encryption and the RFC 8292 VAPID signature.
 * Fake: the push service itself. It decrypts the body with the subscriber's private key (as a browser
 * would) and answers with whatever status the scenario asks for.
 *
 * The handler runs in this process, not in the Edge runtime: the runtime would send to real push
 * services. The gateway check at the end covers the runtime (verify_jwt = false in config.jsonc).
 */
const ADMIN_KEY = process.env.E2E_SUPABASE_ADMIN_KEY;
const SECRET = "pipeline-test-secret-value-0123456789";
const RUN = Date.now().toString(36);

interface Received {
  endpoint: string;
  headers: Headers;
  body: Bytes;
}

function fakePushService() {
  const requests: Received[] = [];
  let status = 201;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({
      endpoint: String(input),
      headers: new Headers(init?.headers),
      body: init?.body as Bytes,
    });
    return new Response(null, { status });
  }) as typeof fetch;
  return {
    requests,
    fetch: fetchImpl,
    answer: (next: number) => {
      status = next;
    },
    reset: () => {
      requests.length = 0;
      status = 201;
    },
  };
}

/** Verifies the VAPID `Authorization` header the way a push service does (RFC 8292). */
async function verifyVapid(authorization: string, endpoint: string, vapid: VapidKeys) {
  const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(authorization);
  expect(match, "Authorization is `vapid t=<jwt>, k=<key>`").not.toBeNull();
  const [, header, claims, signature, key] = match as unknown as string[];
  expect(key).toBe(vapid.publicKey);
  const publicKey = await crypto.subtle.importKey(
    "raw",
    base64UrlDecode(key!) as Bytes,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    base64UrlDecode(signature!) as Bytes,
    new TextEncoder().encode(`${header}.${claims}`),
  );
  expect(valid, "signature verifies with the public key").toBe(true);
  const body = JSON.parse(new TextDecoder().decode(base64UrlDecode(claims!))) as {
    aud: string;
    exp: number;
    sub: string;
  };
  expect(body.aud).toBe(new URL(endpoint).origin);
  expect(body.sub).toBe(vapid.subject);
  expect(body.exp).toBeGreaterThan(Date.now() / 1000);
  expect(body.exp).toBeLessThanOrEqual(Date.now() / 1000 + 86_400);
}

/**
 * The next 12:00 or 23:30 in Pakistan after now. The scenarios run on this clock, not the real one,
 * so the result does not depend on the hour the suite runs at (quiet hours are 23:00 to 08:00 local).
 */
function nextPakistanTime(hour: number, minute: number): Date {
  const target = new Date();
  target.setUTCHours(hour - 5, minute, 0, 0);
  if (target.getTime() <= Date.now()) target.setUTCDate(target.getUTCDate() + 1);
  return target;
}

describe.skipIf(!INTEGRATION || !ADMIN_KEY)("insert to push pipeline (local Supabase)", () => {
  const push = fakePushService();
  const logs = captureLogs();
  let vapid: VapidKeys;
  let service: SupabaseClient<Database>;
  let admin: TestUser;
  let host: TestUser;
  let joiner: TestUser;
  let city: { id: string; slug: string };
  let categoryId: string;
  let subscriber: Awaited<ReturnType<typeof newSubscriber>>;
  let endpoint: string;
  const planIds: string[] = [];
  let now: Date;

  const handler = () =>
    createNotifyHandler({
      store: createSupabaseStore(service as unknown as DbClient),
      secret: SECRET,
      vapid,
      send: (target, payload, keys, options) =>
        sendWebPush(target, payload, keys, options, { fetch: push.fetch }),
      now: () => now,
      log: logs.log,
    });

  const deliver = async (notificationId: string, secret = SECRET) => {
    const response = await handler()(
      new Request("http://notify.test/", {
        method: "POST",
        headers: { "x-notify-secret": secret },
        body: JSON.stringify({ notification_id: notificationId }),
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  const subscribe = async () => {
    endpoint = `https://fcm.googleapis.com/fcm/send/pipeline-${RUN}-${Math.random().toString(36).slice(2, 8)}`;
    await claimPushSubscription(host.client, {
      endpoint,
      p256dh: subscriber.p256dh,
      auth: subscriber.auth,
      userAgent: "pipeline-test",
    });
  };

  /** A new plan request: the joiner asks for a spot, the trigger enqueues a notification for the host. */
  const requestSpot = async (label: string) => {
    const planId = await insertPlan(host, {
      cityId: city.id,
      categoryId,
      title: `Pipeline ${label} ${RUN}`,
      startsAt: daysFromNow(5),
      joinMode: "approval",
    });
    planIds.push(planId);
    const member = await joinPlan(joiner.client, planId);
    expect(member.status).toBe("requested");
    const { data, error } = await host.client
      .from("notifications")
      .select("id, delivery_status, attempts, type, payload")
      .eq("type", "request_received")
      .eq("payload->>plan_id", planId)
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ delivery_status: "pending", attempts: 0 });
    // The row was inserted just now, on the real clock; make it due a minute before the scenario's clock.
    const due = await service
      .from("notifications")
      .update({ deliver_after: new Date(now.getTime() - 60_000).toISOString() })
      .eq("id", data!.id);
    expect(due.error).toBeNull();
    return { planId, notificationId: data!.id };
  };

  const row = async (id: string) => {
    const { data, error } = await service
      .from("notifications")
      .select("delivery_status, attempts, last_error, sent_at, deliver_after")
      .eq("id", id)
      .single();
    expect(error).toBeNull();
    return data!;
  };

  const subscriptions = async () => {
    const { data, error } = await service
      .from("push_subscriptions")
      .select("endpoint, failed_count")
      .eq("user_id", host.id)
      .eq("kind", "webpush");
    expect(error).toBeNull();
    return data!;
  };

  const resetHost = async () => {
    await service.from("push_subscriptions").delete().eq("user_id", host.id);
    await service.from("profiles").update({ notification_prefs: {} }).eq("id", host.id);
    push.reset();
    logs.lines.length = 0;
    now = nextPakistanTime(12, 0);
  };

  beforeAll(async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    service = createClient<Database>(url, ADMIN_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    vapid = { ...(await generateVapidKeys()), subject: "mailto:pipeline@example.test" };
    admin = await signInUser("admin");
    host = await signInUser("maleHost");
    joiner = await signInUser("female");
    city = await createTestCity(admin);
    categoryId = (await categoryIds(host.client))[0]!.id;
    subscriber = await newSubscriber();
  }, 120_000);

  afterAll(async () => {
    if (!service) return;
    await resetHost();
    for (const planId of planIds) {
      await service.from("notifications").delete().eq("payload->>plan_id", planId);
    }
    if (planIds.length) await service.from("plans").delete().in("id", planIds);
    if (city) await service.from("cities").delete().eq("id", city.id);
  });

  it("a plan request becomes an encrypted, VAPID-signed push the device can read, and the row is sent", async () => {
    await resetHost();
    await subscribe();
    const { planId, notificationId } = await requestSpot("deliver");

    const result = await deliver(notificationId);
    expect(result).toEqual({ status: 200, body: { status: "sent", devices: 1 } });

    expect(push.requests).toHaveLength(1);
    const received = push.requests[0]!;
    expect(received.endpoint).toBe(endpoint);
    expect(received.headers.get("content-encoding")).toBe("aes128gcm");
    expect(received.headers.get("urgency")).toBe("normal");
    expect(received.headers.get("ttl")).toBe("86400");
    await verifyVapid(received.headers.get("authorization")!, endpoint, vapid);

    const message = JSON.parse(
      await decryptAsBrowser(received.body, subscriber.private, subscriber.p256dh, subscriber.auth),
    ) as Record<string, string | number>;
    expect(message).toMatchObject({
      v: 1,
      id: notificationId,
      type: "request_received",
      url: `/plans/${planId}/requests`,
      lang: "en",
    });
    expect(String(message.title).length).toBeGreaterThan(0);
    expect(String(message.body)).toContain(`Pipeline deliver ${RUN}`);

    const after = await row(notificationId);
    expect(after).toMatchObject({ delivery_status: "sent", attempts: 1, last_error: null });
    expect(after.sent_at).not.toBeNull();
    expect(logs.lines.find((line) => line.msg === "notify.sent")).toMatchObject({
      notification_id: notificationId,
      devices_ok: 1,
    });

    // Delivery is idempotent: the sweep or a second trigger must not push it again.
    expect(await deliver(notificationId)).toEqual({
      status: 200,
      body: { status: "noop", reason: "sent" },
    });
    expect(push.requests).toHaveLength(1);
  });

  it("refuses a wrong secret and an unknown id", async () => {
    const wrong = await deliver("11111111-1111-4111-8111-111111111111", "not-the-secret");
    expect(wrong).toEqual({ status: 401, body: { error: "unauthorized" } });
    const unknown = await deliver("11111111-1111-4111-8111-111111111111");
    expect(unknown).toEqual({ status: 404, body: { status: "not_found" } });
  });

  it("a 410 from the push service deletes that subscription and ends the notification as skipped", async () => {
    await resetHost();
    await subscribe();
    push.answer(410);
    const { notificationId } = await requestSpot("gone");

    expect((await deliver(notificationId)).body).toEqual({
      status: "skipped",
      reason: "subscriptions_expired",
    });
    expect(await subscriptions()).toEqual([]);
    expect(await row(notificationId)).toMatchObject({
      delivery_status: "skipped",
      last_error: "skipped: all push subscriptions expired",
    });
  });

  it("a 403 (VAPID refused) is retried, keeps the subscription and logs notify.config_error", async () => {
    await resetHost();
    await subscribe();
    push.answer(403);
    const { notificationId } = await requestSpot("config");

    const result = await deliver(notificationId);
    expect(result.body).toMatchObject({ status: "failed" });
    expect(await subscriptions()).toHaveLength(1);
    const after = await row(notificationId);
    expect(after).toMatchObject({ delivery_status: "failed", attempts: 1 });
    expect(after.last_error).toContain("VAPID credentials refused");
    expect(Date.parse(after.deliver_after)).toBe(now.getTime() + 60_000); // first backoff step: 1 minute
    expect(logs.lines.find((line) => line.msg === "notify.config_error")).toMatchObject({
      level: "error",
      status: 403,
    });
  });

  it("a 503 is retried with backoff and succeeds once the push service recovers", async () => {
    await resetHost();
    await subscribe();
    push.answer(503);
    const { notificationId } = await requestSpot("retry");
    expect((await deliver(notificationId)).body).toMatchObject({ status: "failed" });
    expect(await row(notificationId)).toMatchObject({ delivery_status: "failed", attempts: 1 });

    push.answer(201);
    // The retry is due after the backoff; the sweep (or this clock) re-drives it then.
    now = new Date(now.getTime() + 2 * 60_000);
    expect((await deliver(notificationId)).body).toEqual({ status: "sent", devices: 1 });
    expect(await row(notificationId)).toMatchObject({ delivery_status: "sent", attempts: 2 });
  });

  it("a person who switched request notifications off gets nothing and the row is skipped", async () => {
    await resetHost();
    await subscribe();
    await service
      .from("profiles")
      .update({ notification_prefs: { requests: false } })
      .eq("id", host.id);
    const { notificationId } = await requestSpot("prefs");

    expect((await deliver(notificationId)).body).toEqual({ status: "skipped", reason: "pref_off" });
    expect(push.requests).toEqual([]);
    expect(await row(notificationId)).toMatchObject({ delivery_status: "skipped" });
  });

  it("quiet hours hold the push until 08:00 local time, then it goes out", async () => {
    await resetHost();
    await subscribe();
    now = nextPakistanTime(23, 30);
    const { notificationId } = await requestSpot("quiet");

    const held = (await deliver(notificationId)).body;
    expect(held).toMatchObject({ status: "deferred", reason: "quiet_hours" });
    expect(push.requests).toEqual([]);
    const pending = await row(notificationId);
    expect(pending.delivery_status).toBe("pending");
    expect(new Date(pending.deliver_after).getTime()).toBeGreaterThan(now.getTime());

    now = new Date(Date.parse(pending.deliver_after) + 60_000);
    expect((await deliver(notificationId)).body).toEqual({ status: "sent", devices: 1 });
    expect(push.requests).toHaveLength(1);
  });

  it("a person with no subscription is skipped without an attempt", async () => {
    await resetHost();
    const { notificationId } = await requestSpot("nosub");
    expect((await deliver(notificationId)).body).toEqual({
      status: "skipped",
      reason: "no_subscription",
    });
    expect(await row(notificationId)).toMatchObject({ attempts: 0, delivery_status: "skipped" });
  });

  it("the Edge runtime serves notify and purge-verifications without a JWT (verify_jwt = false)", async () => {
    const base = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1`;
    // With verify_jwt on, the gateway itself answers 401 with a JWT error before the function runs.
    // The functions answer in their own words: unauthorized (wrong secret) or not_configured (none set).
    for (const [name, header] of [
      ["notify", "x-notify-secret"],
      ["purge-verifications", "x-purge-secret"],
    ] as const) {
      const response = await fetch(`${base}/${name}`, {
        method: "POST",
        headers: { [header]: "definitely-not-the-secret" },
        body: "{}",
        signal: AbortSignal.timeout(60_000),
      });
      const body = (await response.json()) as { error?: string };
      expect([401, 503], `${name}: ${response.status}`).toContain(response.status);
      expect(["unauthorized", "not_configured"], `${name}: ${JSON.stringify(body)}`).toContain(
        body.error,
      );
    }
  }, 120_000);
});
